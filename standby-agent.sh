#!/usr/bin/env bash
#
# VigaBSS standby agent — the privileged half of "Make this the main server".
#
# Runs on the HOST of a standby server as root, outside Docker, on a systemd
# timer (installed by the standby installer and by `sudo redeploy`). When the
# install operator has asked for the switch-over on the standby's page, it:
#
#   1. releases the database: stop following, turn read-only off
#      (mysql/promote-standby.sh);
#   2. sets STANDBY_MODE=0 in .env.prod and turns the web update button on;
#   3. runs redeploy.sh, which migrates, starts the application and the local
#      replica, and installs the deploy agent's timer.
#
# While the server is a standby it has a second, smaller job: when the standby
# program finds the main server on another version it asks to be updated, and
# the agent runs redeploy.sh (src/standby/update.js).
#
# Afterwards it stays on for one more job: the server still answers to its own
# name, with a certificate for that name only. Once the installation's DNS
# name points at this server, the agent gets a certificate for that name and
# makes it the server's name (DOMAIN and APP_URL), then turns itself off.
#
# ── Why the request is a file and nothing more ───────────────────────────────
#
# The standby's database is read-only, so the request cannot be a row as it is
# for the deploy agent. It is a file inside the application container, written
# after the operator's password (and second factor) checked out. Like the
# deploy agent, THIS SCRIPT READS NOTHING FROM THE CONTAINER BUT WHETHER THAT
# FILE EXISTS. With the standby program fully compromised, the worst an
# attacker can ask for is this one fixed switch-over.
#
# Every step can be repeated. If a run stops halfway, the marker file beside
# .env.prod makes the next run carry on rather than leave a database that is
# open for changes with no application in front of it.
#
set -euo pipefail

main() {
  local script_path script_dir app_dir compose_file env_file marker adopt_marker lock_file host_nginx=0
  local -a compose_args
  script_path="${BASH_SOURCE[0]}"
  script_dir="${script_path%/*}"
  [[ "$script_dir" == "$script_path" ]] && script_dir="."
  script_dir="$(cd -- "$script_dir" && pwd)"
  if [[ -n "${VIGABSS_DIR:-}" ]]; then
    app_dir="$VIGABSS_DIR"
  elif [[ -f /opt/vigabss/docker-compose.prod.yml ]]; then
    app_dir="/opt/vigabss"
  else
    app_dir="$script_dir"
  fi
  export VIGABSS_DIR="$app_dir"
  compose_file="$app_dir/docker-compose.prod.yml"
  env_file="$app_dir/.env.prod"
  marker="$app_dir/.standby-switch-over"
  adopt_marker="$app_dir/.standby-adopt-name"
  lock_file="${VIGABSS_STANDBY_LOCK_FILE:-/run/vigabss-standby-agent.lock}"

  [[ -f "$compose_file" ]] || { echo "standby-agent: $compose_file not found" >&2; exit 1; }
  [[ -f "$env_file" ]]     || { echo "standby-agent: $env_file not found" >&2; exit 1; }

  # The same files redeploy uses: an install behind the host's own nginx adds
  # an override.
  compose_args=(-f "$compose_file")
  if [[ -f /etc/nginx/conf.d/vigabss.conf && -f "$app_dir/docker-compose.host-nginx.yml" ]]; then
    host_nginx=1
    compose_args+=(-f "$app_dir/docker-compose.host-nginx.yml")
  fi
  dc() { docker compose "${compose_args[@]}" --env-file "$env_file" "$@"; }
  is_standby() { grep -qE '^[[:space:]]*(export[[:space:]]+)?STANDBY_MODE[[:space:]]*=[[:space:]]*"?1"?[[:space:]]*$' "$env_file"; }

  # Replace one setting. Both values written here are fixed words, never
  # anything read from the container.
  set_env() {
    local key="$1" value="$2" temp
    temp="$(mktemp "${env_file}.tmp-XXXXXX")"
    chmod 600 "$temp"
    { grep -vE "^[[:space:]]*(export[[:space:]]+)?${key}[[:space:]]*=" "$env_file" || true; } > "$temp"
    printf '%s=%s\n' "$key" "$value" >> "$temp"
    chown --reference="$env_file" "$temp"
    chmod --reference="$env_file" "$temp"
    mv -f -- "$temp" "$env_file"
  }

  command -v flock >/dev/null 2>&1 || { echo "standby-agent: flock is required" >&2; exit 1; }
  exec 9>"$lock_file" || { echo "standby-agent: cannot open $lock_file" >&2; exit 1; }
  flock -n 9 || exit 0

  # One setting from .env.prod, for the two names and the certificate contact.
  env_value() {
    { grep -E "^[[:space:]]*(export[[:space:]]+)?$1[[:space:]]*=" "$env_file" || true; } | tail -n1 | cut -d= -f2- | tr -d '\r"'"'"' \t'
  }
  finished() {
    rm -f -- "$adopt_marker" "$adopt_marker.probed"
    systemctl disable --now vigabss-standby-agent.timer >/dev/null 2>&1 || true
  }

  # ── After the switch-over: take the installation's name ────────────────────
  adopt_name() {
    local main_host own_host email probe token answer live
    main_host="$(env_value STANDBY_MAIN_URL)"
    main_host="${main_host#https://}"
    main_host="${main_host%%/*}"
    own_host="$(env_value DOMAIN)"
    email="$(env_value CERTBOT_EMAIL)"
    # A name is letters, digits, dots and hyphens. Anything else in .env.prod
    # is not something to hand to certbot.
    if [[ ! "$main_host" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$ || -z "$email" || "$main_host" == "$own_host" ]]; then
      finished
      return 0
    fi
    # Two weeks is long enough to change a DNS record. After that, stop asking.
    if (( $(date +%s) - $(stat -c %Y "$adopt_marker") > 14 * 86400 )); then
      echo "standby-agent: the installation's name never pointed at this server; keeping the name $own_host"
      finished
      return 0
    fi
    # Look every five minutes, not every run.
    probe="$adopt_marker.probed"
    if [[ -e "$probe" ]] && (( $(date +%s) - $(stat -c %Y "$probe") < 300 )); then return 0; fi
    : > "$probe"

    # Does the name reach THIS server? Put a random word where the web server
    # serves certificate challenges and ask for it by that name. Asking the
    # certificate authority first would spend its failure allowance on a DNS
    # record nobody has changed yet.
    token="$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')"
    printf '%s' "$token" | dc run --rm --no-deps -T --entrypoint sh certbot -c \
      'mkdir -p /var/www/certbot/.well-known/acme-challenge && cat > /var/www/certbot/.well-known/acme-challenge/vigabss-name-check' >/dev/null 2>&1 || return 0
    answer="$(curl -fsS --max-time 10 "http://${main_host}/.well-known/acme-challenge/vigabss-name-check" 2>/dev/null || true)"
    [[ "$answer" == "$token" ]] || return 0

    echo "standby-agent: $main_host now points at this server; getting its certificate"
    if ! dc run --rm --no-deps -T --entrypoint certbot certbot certonly --webroot --webroot-path /var/www/certbot \
         -d "$main_host" --email "$email" --agree-tos --non-interactive; then
      echo "standby-agent: no certificate for $main_host yet; trying again later" >&2
      # An hour, not five minutes: the certificate authority counts failures.
      touch -d '+55 minutes' "$probe" 2>/dev/null || true
      return 1
    fi
    live="$app_dir/nginx/letsencrypt/live/$main_host"
    if [[ ! -f "$live/fullchain.pem" || ! -f "$live/privkey.pem" ]]; then
      echo "standby-agent: certbot reported success but $live holds no certificate" >&2
      return 1
    fi
    install -m 0644 "$live/fullchain.pem" "$app_dir/nginx/certs/fullchain.pem"
    install -m 0640 "$live/privkey.pem" "$app_dir/nginx/certs/privkey.pem"
    if (( host_nginx )); then
      systemctl reload nginx || true
    else
      dc exec -T nginx nginx -s reload >/dev/null 2>&1 || true
    fi
    # The old name's certificate would otherwise be renewed in three months and
    # copied over this one.
    if [[ -n "$own_host" ]]; then
      dc run --rm --no-deps -T --entrypoint certbot certbot delete --cert-name "$own_host" --non-interactive >/dev/null 2>&1 || true
    fi
    set_env DOMAIN "$main_host"
    set_env APP_URL "https://$main_host"
    dc up -d || echo "standby-agent: the application did not restart with the new name; run: sudo redeploy" >&2
    echo "standby-agent: this server now answers as $main_host"
    finished
  }

  if [[ ! -e "$marker" ]] && ! is_standby; then
    # Not a standby (any more). The one job left is taking the name.
    if [[ -e "$adopt_marker" ]]; then adopt_name; fi
    exit 0
  fi

  if [[ ! -e "$marker" ]]; then
    # The questions asked of the container are whether two files exist. A
    # stopped stack is not a request.
    if ! dc exec -T app test -f /tmp/vigabss-standby-promote >/dev/null 2>&1; then
      # ── Stay on the main server's version ──────────────────────────────────
      dc exec -T app test -f /tmp/vigabss-standby-update >/dev/null 2>&1 || exit 0
      # Removed first: a redeploy that fails is asked for again by the standby
      # program some hours later, not by this timer every thirty seconds.
      dc exec -T app rm -f /tmp/vigabss-standby-update >/dev/null 2>&1 || exit 0
      echo "standby-agent: the main server runs another version; updating this standby (redeploy)"
      if "$app_dir/redeploy.sh"; then
        echo "standby-agent: this standby is up to date"
        exit 0
      fi
      echo "standby-agent: the update failed; this standby keeps running the version it had" >&2
      exit 1
    fi
    echo "standby-agent: the install operator asked to make this server the main server"
    : > "$marker"
  else
    echo "standby-agent: carrying on with a switch-over that did not finish"
  fi

  # ── 1. Release the database ────────────────────────────────────────────────
  if ! dc exec -T db-primary bash -s < "$app_dir/mysql/promote-standby.sh"; then
    echo "standby-agent: the database could not be released; nothing else was changed" >&2
    if is_standby; then
      # Nothing has changed yet, so this is a refusal the page can show, not a
      # half-finished switch-over.
      printf '%s' 'The database could not be opened for changes. Nothing was changed; this server is still a standby.' \
        | dc exec -T app sh -c 'cat > /tmp/vigabss-standby-promote-error; rm -f /tmp/vigabss-standby-promote' >/dev/null 2>&1 || true
      rm -f -- "$marker"
    fi
    exit 1
  fi

  # ── 2. This server is no longer a standby ──────────────────────────────────
  # Left for later runs: take the installation's name once DNS points here.
  [[ -e "$adopt_marker" ]] || : > "$adopt_marker"
  set_env STANDBY_MODE 0
  set_env VIGABSS_DEPLOY_AGENT 1

  # ── 3. Start the application ───────────────────────────────────────────────
  # redeploy brings the newest release, which the copied database may already
  # need (the main server may have been updated after this standby was), runs
  # the migrations and swaps this agent's timer for the deploy agent's.
  echo "standby-agent: starting the application (redeploy)"
  if "$app_dir/redeploy.sh"; then
    rm -f -- "$marker"
    echo "standby-agent: this server is now the main server"
    exit 0
  fi

  # No release could be fetched, or it failed to start. The version already on
  # this server is better than none: start it, and leave updating to the
  # operator, who now has the application's own update button.
  echo "standby-agent: redeploy failed; starting the version already installed" >&2
  if dc up -d; then
    (
      set +u
      export VIGABSS_LIB_ONLY=1
      # shellcheck source=/dev/null
      source "$app_dir/redeploy.sh"
      install_deploy_agent
      install_standby_agent
    ) || echo "standby-agent: could not switch the timers; run: sudo redeploy" >&2
    rm -f -- "$marker"
    echo "standby-agent: this server is now the main server, on the version it already had"
    exit 0
  fi
  echo "standby-agent: the application could not be started; trying again on the next run" >&2
  exit 1
}

# The whole script is read before any of it runs: redeploy replaces this file
# while it is executing.
main "$@"; exit

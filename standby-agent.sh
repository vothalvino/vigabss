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
# The opposite direction is here too: "make this server a standby of another"
# (src/services/standbyDemotion.js), asked for on a main server's Standby
# servers page with a pairing code from the other server. The deploy agent
# finds that request and starts this script with `become-standby`. It:
#
#   a. takes a backup of the database here (it is about to be replaced);
#   b. pairs with the other server, the code going straight from the request
#      file into the pairing program, never through a variable here;
#   c. refuses unless the other server uses the same database name, account
#      and password — that is, unless it is the same installation;
#   d. writes the link settings and STANDBY_MODE=1, swaps the timers, and
#      replaces the database with a copy that follows the other server
#      (mysql/init-standby.sh).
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
# `become-standby` is the one exception, and a narrow one: the pairing code is
# piped from the container into the pairing program, and what that program
# prints is accepted only as the eight settings pairing is known to return,
# each made of characters that cannot break out of a line of .env.prod.
#
# Every step can be repeated. If a run stops halfway, the marker file beside
# .env.prod makes the next run carry on rather than leave a database that is
# open for changes with no application in front of it.
#
set -euo pipefail

main() {
  local script_path script_dir app_dir compose_file env_file marker adopt_marker become_marker lock_file follow host_nginx=0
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
  become_marker="$app_dir/.standby-become"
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

  # Does a name reach THIS server? Put a random word where the web server
  # serves certificate challenges and ask for it by that name. Asking the
  # certificate authority first would spend its failure allowance on a DNS
  # record nobody has changed yet.
  name_reaches_here() {
    local token answer
    token="$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')"
    printf '%s' "$token" | dc run --rm --no-deps -T --entrypoint sh certbot -c \
      'mkdir -p /var/www/certbot/.well-known/acme-challenge && cat > /var/www/certbot/.well-known/acme-challenge/vigabss-name-check' >/dev/null 2>&1 || return 1
    answer="$(curl -fsS --max-time 10 "http://$1/.well-known/acme-challenge/vigabss-name-check" 2>/dev/null || true)"
    [[ "$answer" == "$token" ]]
  }
  # The certificate the web server presents, from the one certbot holds for a name.
  use_certificate_of() {
    local live="$app_dir/nginx/letsencrypt/live/$1"
    [[ -f "$live/fullchain.pem" && -f "$live/privkey.pem" ]] || return 1
    install -m 0644 "$live/fullchain.pem" "$app_dir/nginx/certs/fullchain.pem"
    install -m 0640 "$live/privkey.pem" "$app_dir/nginx/certs/privkey.pem"
    if (( host_nginx )); then
      systemctl reload nginx || true
    else
      dc exec -T nginx nginx -s reload >/dev/null 2>&1 || true
    fi
  }

  # ── After the switch-over: take the installation's name ────────────────────
  adopt_name() {
    local main_host own_host email probe
    main_host="$(env_value STANDBY_MAIN_URL)"
    main_host="${main_host#https://}"
    main_host="${main_host%%/*}"
    own_host="$(env_value DOMAIN)"
    email="$(env_value CERTBOT_EMAIL)"
    # A name is letters, digits, dots and hyphens. Anything else in .env.prod
    # is not something to hand to certbot.
    if [[ ! "$main_host" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$ || -z "$email" ]]; then
      finished
      return 0
    fi
    # A server that used to be the main one and kept the installation's name
    # while it was a standby has nothing to rename. But the certificate could
    # not be renewed while the name led elsewhere, so it may have run out:
    # with a month or more left there is nothing to do.
    if [[ "$main_host" == "$own_host" ]] \
       && openssl x509 -checkend 2592000 -noout -in "$app_dir/nginx/certs/fullchain.pem" >/dev/null 2>&1; then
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

    name_reaches_here "$main_host" || return 0

    echo "standby-agent: $main_host now points at this server; getting its certificate"
    if ! dc run --rm --no-deps -T --entrypoint certbot certbot certonly --webroot --webroot-path /var/www/certbot \
         -d "$main_host" --email "$email" --agree-tos --non-interactive; then
      echo "standby-agent: no certificate for $main_host yet; trying again later" >&2
      # An hour, not five minutes: the certificate authority counts failures.
      touch -d '+55 minutes' "$probe" 2>/dev/null || true
      return 1
    fi
    if ! use_certificate_of "$main_host"; then
      echo "standby-agent: certbot reported success but holds no certificate for $main_host" >&2
      return 1
    fi
    if [[ "$main_host" == "$own_host" ]]; then
      echo "standby-agent: the certificate of $main_host is current again"
      finished
      return 0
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

  # ── A main server becomes a standby of another ─────────────────────────────
  # Several settings at once, from KEY=value lines on standard input, in one
  # replacement of the file: a run that stops halfway leaves all or none.
  set_env_lines() {
    local temp key value
    local -a keys=() lines=()
    while IFS='=' read -r key value; do
      [[ -n "$key" ]] || continue
      keys+=("$key")
      lines+=("$key=$value")
    done
    temp="$(mktemp "${env_file}.tmp-XXXXXX")"
    chmod 600 "$temp"
    cp -- "$env_file" "$temp"
    for key in "${keys[@]}"; do
      { grep -vE "^[[:space:]]*(export[[:space:]]+)?${key}[[:space:]]*=" "$temp" || true; } > "$temp.next"
      mv -f -- "$temp.next" "$temp"
    done
    printf '%s\n' "${lines[@]}" >> "$temp"
    chown --reference="$env_file" "$temp"
    chmod --reference="$env_file" "$temp"
    mv -f -- "$temp" "$env_file"
  }
  swap_timers() {
    (
      set +u
      export VIGABSS_LIB_ONLY=1
      # shellcheck source=/dev/null
      source "$app_dir/redeploy.sh"
      install_deploy_agent
      install_standby_agent
    )
  }
  become_standby() {
    local pair_out key value settings="" own_name="" old_name="" email="" new_cert=""
    # Shown on the page that asked. Removes the request, so it is not retried.
    refuse() {
      echo "standby-agent: $1" >&2
      # A certificate fetched for a name this server will not take after all
      # would be renewed later and copied over the one in use.
      if [[ -n "$new_cert" ]]; then
        dc run --rm --no-deps -T --entrypoint certbot certbot delete --cert-name "$new_cert" --non-interactive >/dev/null 2>&1 || true
        new_cert=""
      fi
      printf '%s' "$1" | dc exec -T app sh -c 'cat > /tmp/vigabss-become-standby-error; rm -f /tmp/vigabss-become-standby /tmp/vigabss-become-standby-name' >/dev/null 2>&1 || true
    }
    if [[ ! -e "$become_marker" ]]; then
      dc exec -T app test -f /tmp/vigabss-become-standby >/dev/null 2>&1 || return 0
      echo "standby-agent: the install operator asked to make this server a standby of another"

      # a. The database here is about to be replaced: keep a copy of it first,
      #    and before the pairing code is spent.
      if ! dc exec -T app node src/scripts/backup.js >/dev/null 2>&1; then
        refuse 'A backup of this server could not be taken, so nothing was changed. Check Administration → Backups and try again.'
        return 1
      fi

      # a2. A name of its own, when the operator gave one. This server holds
      #     the installation's name, which now leads to the other server: its
      #     certificate for that name can no longer be renewed here. With a
      #     name of its own it is a standby like a freshly installed one, and
      #     takes the installation's name back the ordinary way if it is ever
      #     made the main server again. The certificate is fetched now, while
      #     nothing has changed and a failure can still be refused.
      own_name="$(dc exec -T app cat /tmp/vigabss-become-standby-name 2>/dev/null | head -n1 | tr -d '\r\n \t' || true)"
      old_name="$(env_value DOMAIN)"
      if [[ -n "$own_name" && "$own_name" != "$old_name" ]]; then
        email="$(env_value CERTBOT_EMAIL)"
        if [[ ! "$own_name" =~ ^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$ || -z "$email" ]]; then
          refuse 'The name for this server cannot be used: it is not a host name, or this server has no certificate contact. Nothing was changed.'
          return 1
        fi
        if ! name_reaches_here "$own_name"; then
          refuse "The name $own_name does not lead to this server. Point it at this server's IP address and try again. Nothing was changed."
          return 1
        fi
        if ! dc run --rm --no-deps -T --entrypoint certbot certbot certonly --webroot --webroot-path /var/www/certbot \
             -d "$own_name" --email "$email" --agree-tos --non-interactive >/dev/null 2>&1 \
           || [[ ! -f "$app_dir/nginx/letsencrypt/live/$own_name/fullchain.pem" ]]; then
          refuse "No certificate could be obtained for $own_name. Nothing was changed."
          return 1
        fi
        new_cert="$own_name"
      else
        own_name=""
      fi

      # b. Pair. The code goes from the request file into the pairing program.
      if ! pair_out="$(dc exec -T app cat /tmp/vigabss-become-standby 2>/dev/null \
            | dc run --rm -T --no-deps -e STANDBY_CODE_STDIN=1 app node src/scripts/standby-pair.js 2>/dev/null)"; then
        refuse 'The other server did not accept the pairing code, or could not be reached. Nothing was changed. Make a new code there and try again.'
        return 1
      fi
      while IFS='=' read -r key value; do
        [[ "$value" =~ ^[A-Za-z0-9_.,:/+=@-]*$ ]] || { refuse 'The other server sent a setting that cannot be stored. Nothing was changed.'; return 1; }
        case "$key" in
          # c. The same installation: its database account is already here.
          DB_NAME|DB_USER|DB_PASSWORD)
            if [[ "$value" != "$(env_value "$key")" ]]; then
              refuse 'The other server belongs to a different installation (its database account is not this one). Nothing was changed. Revoke this standby there.'
              return 1
            fi ;;
          ENCRYPTION_KEY|ENCRYPTION_KEYS_PREVIOUS|JWT_SECRET|STANDBY_MAIN_URL|STANDBY_LINK_TOKEN)
            settings+="$key=$value"$'\n' ;;
        esac
      done <<< "$pair_out"
      pair_out=""
      if [[ "$settings" != *STANDBY_LINK_TOKEN=* || "$settings" != *STANDBY_MAIN_URL=* ]]; then
        refuse 'The other server sent an incomplete answer. Nothing was changed. Revoke this standby there and try again.'
        return 1
      fi

      # d. From here on the steps can be repeated, and are until they succeed.
      : > "$become_marker"
      if [[ -n "$own_name" ]]; then
        # The certificate is already here: present it, and stop renewing the
        # one for the installation's name, which would be copied over it.
        use_certificate_of "$own_name" || echo "standby-agent: the certificate of $own_name could not be put in place; run: sudo redeploy" >&2
        if [[ -n "$old_name" ]]; then
          dc run --rm --no-deps -T --entrypoint certbot certbot delete --cert-name "$old_name" --non-interactive >/dev/null 2>&1 || true
        fi
        settings+="DOMAIN=$own_name"$'\n'"APP_URL=https://$own_name"$'\n'
        new_cert=""
      fi
      # The web update button lives in the application, which a standby does
      # not run.
      printf '%sSTANDBY_MODE=1\nVIGABSS_DEPLOY_AGENT=0\n' "$settings" | set_env_lines
      settings=""
    elif ! is_standby; then
      # Stopped between the marker and the settings: the pairing answer is gone.
      rm -f -- "$become_marker"
      refuse 'Making this server a standby was interrupted before anything was changed. Revoke this standby on the other server, make a new code and try again.'
      return 1
    else
      echo "standby-agent: carrying on with making this server a standby"
    fi

    # This agent's own timer takes over from the deploy agent's, so that a run
    # that stops below is picked up again.
    swap_timers || echo "standby-agent: could not switch the timers; run: sudo redeploy" >&2

    # A database that already follows is left alone by init-standby.sh; one
    # that does not is marked as being set up, which is what lets that script
    # replace it.
    dc stop app >/dev/null 2>&1 || true
    if ! dc exec -T db-primary sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -u root --protocol=SOCKET -N -B -e "SHOW REPLICA STATUS" | grep -q . || touch /var/lib/mysql/.standby-seeding'; then
      echo "standby-agent: the database did not answer; trying again on the next run" >&2
      return 1
    fi
    if ! dc up -d --no-deps app; then
      echo "standby-agent: the standby program did not start; trying again on the next run" >&2
      return 1
    fi
    if ! dc exec -T db-primary bash -s < "$app_dir/mysql/init-standby.sh"; then
      echo "standby-agent: the copy from the other server did not complete; trying again on the next run" >&2
      return 1
    fi
    # The standby is itself the copy; it runs no replica of its own.
    dc up -d --scale db-replica=0 --scale genieacs=0 --scale genieacs-db=0 || { echo "standby-agent: the remaining services did not start; trying again on the next run" >&2; return 1; }
    rm -f -- "$become_marker"
    echo "standby-agent: this server is now a standby of $(env_value STANDBY_MAIN_URL)"
  }
  if [[ -e "$become_marker" ]] || { [[ "${1:-}" == "become-standby" && ! -e "$marker" ]] && ! is_standby; }; then
    become_standby
    exit
  fi

  if [[ ! -e "$marker" ]] && ! is_standby; then
    # Not a standby (any more). The one job left is taking the name.
    if [[ -e "$adopt_marker" ]]; then adopt_name; fi
    exit 0
  fi

  if [[ ! -e "$marker" ]]; then
    # The questions asked of the container are whether two files exist. A
    # stopped stack is not a request.
    if ! dc exec -T app test -f /tmp/vigabss-standby-promote >/dev/null 2>&1; then
      # ── Keep following ─────────────────────────────────────────────────────
      # MySQL does not start following by itself on a standby (see the
      # script); a failure here is tried again on the next run.
      dc exec -T db-primary bash -s < "$app_dir/mysql/keep-following.sh" || true

      # ── Stay on the main server's version ──────────────────────────────────
      dc exec -T app test -f /tmp/vigabss-standby-update >/dev/null 2>&1 || exit 0
      # Removed first: a redeploy that fails is asked for again by the standby
      # program some hours later, not by this timer every thirty seconds.
      # A standby follows the channel its main server follows. Which one is
      # asked by which of four files exists; the words written are fixed.
      follow=""
      for name in stable beta alpha main; do
        if dc exec -T app test -f "/tmp/vigabss-standby-update-channel-${name}" >/dev/null 2>&1; then
          follow="$name"
          break
        fi
      done
      dc exec -T app rm -f /tmp/vigabss-standby-update /tmp/vigabss-standby-update-channel-stable \
        /tmp/vigabss-standby-update-channel-beta /tmp/vigabss-standby-update-channel-alpha \
        /tmp/vigabss-standby-update-channel-main /tmp/vigabss-standby-update-channel-release \
        >/dev/null 2>&1 || exit 0
      if [[ -n "$follow" ]]; then
        echo "standby-agent: the main server follows the '$follow' channel; this standby follows it too"
        set_env VIGABSS_CHANNEL "$follow"
      fi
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
    swap_timers || echo "standby-agent: could not switch the timers; run: sudo redeploy" >&2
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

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
#      replica, and replaces this agent's timer with the deploy agent's.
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
  local script_path script_dir app_dir compose_file env_file marker lock_file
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
  lock_file="${VIGABSS_STANDBY_LOCK_FILE:-/run/vigabss-standby-agent.lock}"

  [[ -f "$compose_file" ]] || { echo "standby-agent: $compose_file not found" >&2; exit 1; }
  [[ -f "$env_file" ]]     || { echo "standby-agent: $env_file not found" >&2; exit 1; }

  dc() { docker compose -f "$compose_file" --env-file "$env_file" "$@"; }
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

  if [[ ! -e "$marker" ]]; then
    is_standby || exit 0   # not a standby (any more): nothing for this agent to do
    # The one question asked of the container. A stopped stack is not a request.
    dc exec -T app test -f /tmp/vigabss-standby-promote >/dev/null 2>&1 || exit 0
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

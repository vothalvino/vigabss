#!/usr/bin/env bash
#
# VigaBSS 0.1.0-alpha.96 deploy agent — the privileged half of the "Update" button.
#
# Runs on the HOST as root, outside Docker, on a systemd timer. Claims a pending
# row from deploy_requests and runs redeploy.sh. That is the whole job.
#
# Install or refresh the path-rendered systemd units:
#     sudo redeploy
#
# The unit runs this file from the checkout, so `redeploy` keeps the agent up to
# date on its own — there is no copy in /usr/local/bin to fall out of step.
#
# ── Why this exists at all ───────────────────────────────────────────────────
#
# A GUI button that restarts the stack needs authority the application must not
# have. Mounting the Docker socket into the app container is root on the host:
# any RCE or path traversal in VigaBSS would own the machine, not just the app.
# That architecture was refused for the TLS renew button and is refused here.
#
# So the privilege lives here instead, and the container's only power is to
# INSERT A ROW.
#
# ── The invariant that makes that safe ───────────────────────────────────────
#
# THIS SCRIPT NEVER READS AN ARGUMENT OUT OF THE DATABASE. It runs redeploy.sh
# with no arguments, always. The request row's ONLY meaning is "somebody asked".
# There is deliberately no target column: a request that could name a commit or
# an image would hand a compromised app an arbitrary-image-deploy primitive,
# which is most of what the Docker socket would have given away.
#
# Worst case, with the app fully compromised: an attacker can trigger a redeploy
# of the signed image CI already published for current main — the thing that was
# going to be deployed anyway. Nothing is parameterised, so nothing is injectable.
#
set -euo pipefail

SCRIPT_PATH="${BASH_SOURCE[0]}"
SCRIPT_DIR="${SCRIPT_PATH%/*}"
[[ "$SCRIPT_DIR" == "$SCRIPT_PATH" ]] && SCRIPT_DIR="."
SCRIPT_DIR="$(cd -- "$SCRIPT_DIR" && pwd)"
if [[ -n "${VIGABSS_DIR:-}" ]]; then
  APP_DIR="$VIGABSS_DIR"
elif [[ -f /opt/vigabss/docker-compose.prod.yml ]]; then
  APP_DIR="/opt/vigabss"
elif [[ -f "$SCRIPT_DIR/docker-compose.prod.yml" ]]; then
  APP_DIR="$SCRIPT_DIR"
else
  APP_DIR="/opt/vigabss"
fi
export VIGABSS_DIR="$APP_DIR"
COMPOSE_FILE="$APP_DIR/docker-compose.prod.yml"
ENV_FILE="$APP_DIR/.env.prod"
AGENT_VERSION="1"
# How much redeploy output to keep for the UI. Enough to see what failed, not so
# much that a root process dumps a whole log into a table the GUI renders.
OUTPUT_TAIL_BYTES="${VIGABSS_DEPLOY_TAIL_BYTES:-4000}"

[[ -f "$COMPOSE_FILE" ]] || { echo "deploy-agent: $COMPOSE_FILE not found" >&2; exit 1; }
[[ -f "$ENV_FILE" ]]     || { echo "deploy-agent: $ENV_FILE not found" >&2; exit 1; }

# The opt-out, honoured here as well as by redeploy (which disables the timer).
# Two layers because they cover different windows: an operator who sets the flag
# and does NOT redeploy has still expressed a decision, and the timer would go on
# polling until the next deploy. Exiting before the heartbeat is what makes that
# visible — no heartbeat means the GUI reports no agent and hides the button,
# which is exactly what "GUI deploys are off" should look like.
FLAG_KEY="VIGABSS_DEPLOY_AGENT"
if [[ -n "${VIGABSS_DEPLOY_AGENT+x}" ]]; then
  FLAG_RAW="$VIGABSS_DEPLOY_AGENT"
else
  FLAG_LINE="$( { grep -E '^[[:space:]]*(export[[:space:]]+)?VIGABSS_DEPLOY_AGENT[[:space:]]*=' "$ENV_FILE" || true; } 2>/dev/null | tail -n1 )"
  FLAG_RAW="${FLAG_LINE#*=}"
fi
FLAG="$(printf '%s\n' "$FLAG_RAW" | sed -E 's/[[:space:]]*#.*$//' | tr -d '\r"'"'"' \t' | tr '[:upper:]' '[:lower:]')" || FLAG=""
case "$FLAG" in
  0|false|no|off) echo "deploy-agent: ${FLAG_KEY}=${FLAG} — GUI deploys are disabled; exiting"; exit 0 ;;
esac

# Type=oneshot stops the unit overlapping itself, but not a second copy started
# by hand or by another unit. Hold one host-wide advisory lock for the entire
# poll/claim/deploy/writeback lifecycle: the first agent owns the cycle and any
# other exits without touching a request.
DEPLOY_LOCK_FILE="${VIGABSS_DEPLOY_LOCK_FILE:-/run/vigabss-deploy-agent.lock}"
command -v flock >/dev/null 2>&1 || {
  echo "deploy-agent: flock is required to prevent overlapping agents" >&2
  exit 1
}
if ! exec 9>"$DEPLOY_LOCK_FILE"; then
  echo "deploy-agent: cannot open overlap lock $DEPLOY_LOCK_FILE" >&2
  exit 1
fi
if ! flock -n 9; then
  echo "deploy-agent: another deploy-agent instance is active; leaving requests to its owner"
  exit 0
fi

# One request is not a row: "make this server a standby of another"
# (src/services/standbyDemotion.js). It replaces the database, so it cannot
# report through it. Like the standby agent's switch-over it is a file in the
# application container; standby-agent.sh carries it out and takes over from
# here, since this agent is turned off on a standby.
if docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" exec -T app test -f /tmp/vigabss-become-standby >/dev/null 2>&1 \
   && [[ -x "$APP_DIR/standby-agent.sh" ]]; then
  exec "$APP_DIR/standby-agent.sh" become-standby
fi

# Another request that is a file: a DNS name of its own for the customer portal
# (src/services/portalDomain.js). portal-agent.sh adds it to the certificate.
# It reports through files in the container, not through the database, and
# this agent carries on with its own work whatever comes of it.
if docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" exec -T app test -f /tmp/vigabss-portal-name >/dev/null 2>&1 \
   && [[ -x "$APP_DIR/portal-agent.sh" ]]; then
  "$APP_DIR/portal-agent.sh" || echo "deploy-agent: the portal name was not set up; see the lines above" >&2
fi

# The agent deliberately has NO API token and no network listener: it talks to
# MySQL through the existing compose stack, so there is no new credential to
# leak and no new port to reach.
#
# It does NOT re-parse .env.prod for credentials. An earlier version did
# (grep | cut), and any file format compose's dotenv parser accepts but a naive
# grep does not — quoted values, an `export` prefix, CRLF endings, a repeated
# key where the later definition wins — made every run fail "Access denied" on
# a box where the app itself was connecting fine. Instead the query runs with
# the MYSQL_USER / MYSQL_PASSWORD / MYSQL_DATABASE that compose already
# injected into the MySQL container: the same parse, of the same file, that the
# running stack authenticates with. If the app can log in, so can the agent —
# by construction. (.env.prod stays required above: compose itself needs it to
# interpolate the stack; this script just never re-reads its values.)

# The compose service that runs MySQL. `db-primary`, NOT `db` — this script
# originally guessed `db` and every run died with "no such service: db", so the
# heartbeat was never written and the Update button never appeared. Overridable
# for a non-standard compose file; tests cross-check the default against
# docker-compose.prod.yml so it cannot silently drift again.
DB_SERVICE="${VIGABSS_DB_SERVICE:-db-primary}"

dc() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }

# ── Release channel picked on Settings -> Version ────────────────────────────
# The app cannot write .env.prod. It leaves an empty file named after one of
# three channels; the word written here is one of those three, never anything
# read from the container. The answer is a second file, so the page shows the
# new channel without the app being started again.
for CHANNEL_NAME in stable beta alpha; do
  if dc exec -T app test -f "/tmp/vigabss-channel-want-${CHANNEL_NAME}" >/dev/null 2>&1; then
    CHANNEL_TEMP="$(mktemp "${ENV_FILE}.tmp-XXXXXX")"
    chmod 600 "$CHANNEL_TEMP"
    { grep -vE '^[[:space:]]*(export[[:space:]]+)?VIGABSS_CHANNEL[[:space:]]*=' "$ENV_FILE" || true; } > "$CHANNEL_TEMP"
    printf 'VIGABSS_CHANNEL=%s\n' "$CHANNEL_NAME" >> "$CHANNEL_TEMP"
    chown --reference="$ENV_FILE" "$CHANNEL_TEMP"
    chmod --reference="$ENV_FILE" "$CHANNEL_TEMP"
    mv -f -- "$CHANNEL_TEMP" "$ENV_FILE"
    dc exec -T app sh -c "rm -f /tmp/vigabss-channel-want-stable /tmp/vigabss-channel-want-beta /tmp/vigabss-channel-want-alpha /tmp/vigabss-channel-now-stable /tmp/vigabss-channel-now-beta /tmp/vigabss-channel-now-alpha && : > /tmp/vigabss-channel-now-${CHANNEL_NAME}" >/dev/null 2>&1 \
      || echo "deploy-agent: the channel is set to '${CHANNEL_NAME}' but the app could not be told" >&2
    echo "deploy-agent: this server now follows the '${CHANNEL_NAME}' channel"
    break
  fi
done

# Each query's stderr lands here so a failure can be REPORTED, not guessed at —
# every call site below classifies it via err_report. The first version
# discarded it (2>/dev/null) and printed "is the stack up?" while the stack was
# up and mysql was answering "Access denied", which sent a live diagnosis in
# exactly the wrong direction.
ERR_FILE="$(mktemp)"
REQUEST_ID=""
WROTE_RESULT=0

# A claimed request must not stay 'running' because this process was stopped
# (systemd's TimeoutStartSec sends TERM, as does a shutdown): record it failed
# on the way out. Best effort — if the database is gone the sweep above
# catches the row on a later poll (SUP-06).
on_exit() {
  local code=$?
  if [[ "$REQUEST_ID" =~ ^[0-9]+$ ]] && (( ! WROTE_RESULT )); then
    sql "UPDATE deploy_requests
            SET status = 'failed', finished_at = NOW(), exit_code = -1,
                output_tail = 'The deploy agent stopped before the deploy reported a result (timeout, shutdown or a killed process). Check the host and redeploy from the CLI.'
          WHERE id = ${REQUEST_ID} AND status = 'running';" >/dev/null 2>&1 || true
  fi
  rm -f "$ERR_FILE"
  return "$code"
}
trap on_exit EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

# THE STATEMENT GOES IN ON STDIN, and the credentials are expanded by the shell
# INSIDE the container (hence the single quotes). Nothing sensitive is in the
# argv of a HOST process: /proc/<pid>/cmdline is mode 0444, so every local user
# can read the argv of a root process for as long as it runs.
#
# An `exec -e SQL_STMT=...` form was tried first and is NOT equivalent: bash
# expands it into argv of the host `docker compose` process, which put the whole
# statement — including output_tail, i.e. registry URLs, image digests and
# migration output captured from a root process — where any local account could
# poll for it. MYSQL_PWD rather than `-p` is the same rule applied to the
# password.
sql() {
  printf '%s' "$1" | dc exec -T "$DB_SERVICE" sh -c \
    'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --batch --skip-column-names --default-character-set=utf8mb4 -u "$MYSQL_USER" "$MYSQL_DATABASE"' \
    2>"$ERR_FILE"
}

# Classify the last sql() failure for the journal.
#
# THE RAW STDERR IS NEVER ECHOED. It is the stderr of a command invoked with
# `--env-file <the secrets file>`, and compose's dotenv parser quotes the
# offending source line back on a parse error — so a mis-edited .env.prod would
# print a line of DB_PASSWORD/ENCRYPTION_KEY into the journal every 30s, where
# `adm`/`systemd-journal` members and any log shipper would collect it. Only
# the recognised shape is reported; anything else gets a pointer to the logs
# that can safely hold it.
err_report() {
  local what="$1" err
  err="$(head -c 400 "$ERR_FILE" 2>/dev/null | tr '\n' ' ')" || err=""
  case "$err" in
    *"Access denied"*)
      echo "deploy-agent: ${what}: MySQL rejected the credentials the stack itself runs with — the '${DB_SERVICE}' container's MYSQL_USER/MYSQL_PASSWORD no longer match the database (changed after first init?)" >&2 ;;
    *"doesn't exist"*|*"Unknown database"*)
      echo "deploy-agent: ${what}: schema missing — migration 439 has not been applied; run a deploy, or the migrations" >&2 ;;
    *"no such service"*|*"is not running"*|*"No such container"*|*"Cannot connect to the Docker daemon"*|*"Can't connect"*|*"Lost connection"*|*"server has gone away"*|"")
      echo "deploy-agent: ${what}: could not reach the database via compose service '${DB_SERVICE}' — is the stack up?" >&2 ;;
    *)
      echo "deploy-agent: ${what}: the database command failed. Its output is not reproduced here because it can quote lines of .env.prod — see: docker compose -f ${COMPOSE_FILE} logs ${DB_SERVICE}" >&2 ;;
  esac
}

# Escape a value for single-quoted SQL. Only ever applied to strings this script
# produced (its own output, hostname) — never to anything from the database.
sql_escape() { printf '%s' "$1" | sed "s/\\\\/\\\\\\\\/g; s/'/\\\\'/g"; }

# ── Heartbeat ────────────────────────────────────────────────────────────────
# Stamped EVERY run, before any work. This is what lets the GUI distinguish
# "no agent installed" from "deploy still running" — without it the button
# would be a stub whose UI fakes success, queueing requests nobody services.
HOST_ESC="$(sql_escape "$(hostname)")"
sql "INSERT INTO deploy_agent_status (id, last_seen_at, agent_version, hostname)
     VALUES (1, NOW(), '${AGENT_VERSION}', '${HOST_ESC}')
     ON DUPLICATE KEY UPDATE last_seen_at = NOW(),
                             agent_version = VALUES(agent_version),
                             hostname = VALUES(hostname);" || {
  err_report "heartbeat"
  exit 0   # exit 0: a stopped stack is not an agent failure worth alerting on
}

# genieacs and wireguard-helper live in the app's network. Docker gives up on
# such a container when the app happens to be down at the moment it restarts
# (a reboot, a crash), and nothing else would start it again.
STOPPED="$(dc ps --status exited --services 2>/dev/null | grep -x -e genieacs -e wireguard-helper || true)"
if [[ -n "$STOPPED" ]]; then
  # shellcheck disable=SC2086
  dc start $STOPPED >/dev/null 2>&1 && echo "deploy-agent: started $(tr '\n' ' ' <<<"$STOPPED")" || true
fi

# ── Sweep stale requests ─────────────────────────────────────────────────────
# A row left 'running' by a run that was killed (TimeoutStartSec, a reboot, an
# OOM kill) or could not write its result is declared failed rather than
# retried: a redeploy that has not finished in an hour is not going to. This
# used to run only AFTER a successful claim, but POST /system/deploy refuses a
# new request while the newest row is 'running', so a stuck row meant no
# claim, no sweep, and an Update button blocked for good (SUP-06). It runs on
# every poll now. 65 minutes = the unit's TimeoutStartSec=3600 plus a margin,
# so a deploy still inside its timeout is never failed under it.
sql "UPDATE deploy_requests
        SET status = 'failed', finished_at = NOW(), exit_code = -1,
            output_tail = 'Deploy did not report a result within one hour; marked failed by the agent. Check the host and redeploy from the CLI.'
      WHERE status = 'running' AND started_at < NOW() - INTERVAL 65 MINUTE;" \
  || { err_report "sweeping stale deploys"; exit 1; }

# ── Claim one request ────────────────────────────────────────────────────────
# Claim and identify the row in ONE MySQL session. LAST_INSERT_ID(id) records
# the exact row changed in connection-local state, while ROW_COUNT() proves this
# invocation actually changed one pending row. A separate "oldest running"
# SELECT could adopt work claimed by another timer during the unit rename.
#
# Every step below reports before exiting. Bare `set -e` exits looked tidy but
# left `systemctl status` showing a failed unit and `journalctl -u
# vigabss-deploy-agent` — the command the UI tells the operator to run —
# completely empty.
REQUEST_ID="$(sql "UPDATE deploy_requests
        SET id = LAST_INSERT_ID(id), status = 'running', started_at = NOW()
      WHERE status = 'pending'
      ORDER BY id ASC
      LIMIT 1;
      SELECT LAST_INSERT_ID() WHERE ROW_COUNT() = 1;")" \
  || { err_report "claiming a request"; exit 1; }
REQUEST_ID="$(printf '%s' "$REQUEST_ID" | head -1)"
[[ -n "${REQUEST_ID:-}" ]] || exit 0    # nothing to do — the common case

# Re-check: the sweep above may have just failed the row we thought we had.
STILL_MINE="$(sql "SELECT id FROM deploy_requests WHERE id = ${REQUEST_ID} AND status = 'running';")" \
  || { err_report "re-checking the claim"; exit 1; }
STILL_MINE="$(printf '%s' "$STILL_MINE" | head -1)"
[[ -n "${STILL_MINE:-}" ]] || exit 0

echo "deploy-agent: running redeploy for request ${REQUEST_ID}"

# ── The one fixed command ────────────────────────────────────────────────────
# No arguments. Nothing from the database reaches this line — that is the whole
# security argument, and it is why it is written literally rather than built up
# in a variable.
set +e
OUTPUT="$("$APP_DIR/redeploy.sh" 2>&1)"
EXIT_CODE=$?
set -e

TAIL="$(printf '%s' "$OUTPUT" | tail -c "$OUTPUT_TAIL_BYTES")"
TAIL_ESC="$(sql_escape "$TAIL")"
STATUS=$([[ $EXIT_CODE -eq 0 ]] && echo 'succeeded' || echo 'failed')

# Retried: a successful deploy recreates the app container, and the compose
# stack can be briefly unavailable right as we write the result. Losing the
# result of a deploy that WORKED would leave the UI showing "running" forever.
for attempt in 1 2 3 4 5; do
  if sql "UPDATE deploy_requests
             SET status = '${STATUS}', finished_at = NOW(),
                 exit_code = ${EXIT_CODE}, output_tail = '${TAIL_ESC}'
           WHERE id = ${REQUEST_ID};"; then
    WROTE_RESULT=1
    break
  fi
  err_report "writing the result of request ${REQUEST_ID} (attempt ${attempt}/5)"
  sleep 5
done

# Report what actually happened. Announcing "succeeded" after five failed writes
# would describe a row the GUI never received — the UI would sit on "running"
# forever while the journal claimed the deploy was finished, which is precisely
# the stub-that-fakes-success failure this feature is built to avoid.
if (( WROTE_RESULT )); then
  echo "deploy-agent: request ${REQUEST_ID} ${STATUS} (exit ${EXIT_CODE})"
  exit 0
fi
echo "deploy-agent: request ${REQUEST_ID} ${STATUS} (exit ${EXIT_CODE}) but the result could NOT be written back after 5 attempts — the GUI will show it as running until the agent's sweep marks it failed (about an hour after it started)." >&2
exit 1

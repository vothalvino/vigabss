#!/usr/bin/env bash
#
# VigaBSS 0.1.0-alpha.86 production redeploy: update to the newest release (or
# main), pull the matching image, migrate, verify — as one command, from any
# directory.
#
# Install once as a global command:
#     sudo install -m 0755 /opt/vigabss/redeploy.sh /usr/local/bin/redeploy
# then redeploy any time with:
#     sudo redeploy
#
# Roll back to an earlier build (see "ROLLBACK" below):
#     sudo redeploy <commit-sha>
#
# NOTHING IS COMPILED HERE. CI builds, scans and publishes the image
# (.github/workflows/ci.yml → container-scan); this pulls it. That is the whole
# point: the in-image frontend build peaks around 1.43 GB RSS, and running it on
# the host while the stack was live evicted MySQL's buffer pools into swap. The
# evicted pages never came back, so swap ratcheted up with every deploy until
# the box thrashed hard enough to lock out SSH and need a reboot.
#
# The image is pinned to the EXACT commit being deployed, so `docker ps` and
# `git rev-parse HEAD` can never disagree.
#
# ROLLBACK — pass the target commit as an ARGUMENT, not an environment variable:
#
#     sudo redeploy 1a2b3c4
#
# `sudo` resets the environment by default (`Defaults env_reset` in sudoers), so
# a `VAR=x sudo redeploy` prefix is SILENTLY DISCARDED — the script would then
# fall through to HEAD and redeploy the newest build, i.e. the exact thing you
# were rolling back from, while exiting 0. The argument form cannot be stripped.
# VIGABSS_IMAGE_TAG still works when the
# environment genuinely survives (running as root without sudo, or `sudo -E`
# with a SETENV sudoers tag).
#
# NOTE ON SCHEMA: rolling the image back does NOT roll the database back.
# Migrations already applied stay applied. Migration 459 is an explicit
# compatibility boundary: older code can re-persist SNMP communities, expose
# legacy audit data, and use an AES-GCM webhook envelope as the HMAC key. This
# script therefore refuses a target that predates migration 459. Roll forward
# with a corrected image instead. Other rollback targets still require checking
# their migrations for DROP/RENAME/narrowed-ENUM compatibility.
#
# Non-standard install path? Set it in the environment of a ROOT shell (not as a
# sudo prefix, for the reason above):
#     sudo -i; VIGABSS_DIR=/srv/vigabss redeploy
#
# `set -e` halts on the FIRST failed step, so a rejected pull or a missing image
# never goes on to migrate against a stale container.
#
set -euo pipefail
# MySQL ignores a world-writable config file; keep files this run checks out
# from being created that way under a permissive umask.
umask 022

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
COMPOSE_FILE="$APP_DIR/docker-compose.prod.yml"
HOST_NGINX_COMPOSE_FILE="$APP_DIR/docker-compose.host-nginx.yml"
ENV_FILE="$APP_DIR/.env.prod"
REGISTRY_IMAGE="${VIGABSS_REGISTRY_IMAGE:-ghcr.io/vothalvino/vigabss}"
# How many superseded images to keep on disk for rollback. Everything older is
# removed after a successful deploy — see "Reclaiming" at the end.
KEEP_IMAGES="${VIGABSS_IMAGE_KEEP:-3}"
# Seconds to wait for the image to appear before giving up. The dominant
# "failure" is redeploying in the few minutes between merging and CI finishing
# the publish, which is not a failure at all — it is a race worth waiting out.
# 0 disables the wait and fails immediately.
IMAGE_WAIT="${VIGABSS_IMAGE_WAIT:-600}"
# Install/refresh the systemd units for the GUI deploy agent as part of every
# deploy. 0 disables it entirely for an operator who would rather not have a
# timer on the box.
#
DEPLOY_AGENT="${VIGABSS_DEPLOY_AGENT:-1}"
SYSTEMD_UNIT_DIR="${VIGABSS_SYSTEMD_UNIT_DIR:-/etc/systemd/system}"
DEPLOY_AGENT_SERVICE="vigabss-deploy-agent.service"
DEPLOY_AGENT_TIMER="vigabss-deploy-agent.timer"

# The opt-out is read from .env.prod because that is the only place that
# survives `sudo`: sudoers' env_reset strips a `VIGABSS_DEPLOY_AGENT=0 sudo
# redeploy` prefix silently — the same trap the rollback argument exists for —
# so the docs point operators at the file. A value in the real environment
# still wins when one genuinely survives (root shell, `sudo -E` with SETENV).
#
# Called from install_deploy_agent, NOT at source time: this shells out to five
# externals, and the test that proves a host without systemd is skipped runs
# with PATH=/nonexistent, which would otherwise fail here — on the deploy target
# itself, where the selected install's .env.prod is exactly the file that exists.
#
# Quotes, CRLF, an `export` prefix and a trailing comment are all tolerated
# because this file is hand-edited. Unlike VIGABSS_UPDATE_CHECK — where reading
# a typo as the default is right, because the default is an inert banner — an
# unrecognised value here is WARNED about rather than silently ignored: the
# default grants a root timer the power to service GUI-initiated deploys, so
# "off" must never be mistaken for "on".
resolve_deploy_agent_flag() {
  local raw line key="VIGABSS_DEPLOY_AGENT"
  [[ -z "${VIGABSS_DEPLOY_AGENT:-}" ]] || return 0
  [[ -f "$ENV_FILE" ]] || return 0

  line="$( { grep -E '^[[:space:]]*(export[[:space:]]+)?VIGABSS_DEPLOY_AGENT[[:space:]]*=' "$ENV_FILE" || true; } 2>/dev/null | tail -n1 )"
  raw="$(printf '%s\n' "$line" | cut -d= -f2- | sed -E 's/[[:space:]]*#.*$//' | tr -d '\r"'"'"' \t' | tr '[:upper:]' '[:lower:]')" || return 0

  case "$raw" in
    '')            ;;                      # no such line — leave the default
    0|false|no|off) DEPLOY_AGENT=0 ;;
    1|true|yes|on)  DEPLOY_AGENT=1 ;;
    *)
      echo "    warning: ${key}=${raw} in $(basename "$ENV_FILE") is not a recognised value — the deploy agent stays ENABLED. Use 0 to turn it off." >&2 ;;
  esac
}

# Resolve the topology selected by install.sh. An install without the persisted
# VIGABSS_HOST_NGINX marker is recognised by the generated host-nginx config:
# install.sh creates it only for that topology.
resolve_host_nginx_mode() {
  local line raw="" explicit=0 key="VIGABSS_HOST_NGINX"
  HOST_NGINX_MODE=0

  if [[ -f "$ENV_FILE" ]]; then
    line="$( { grep -E '^[[:space:]]*(export[[:space:]]+)?VIGABSS_HOST_NGINX[[:space:]]*=' "$ENV_FILE" || true; } 2>/dev/null | tail -n1 )"
    if [[ -n "$line" ]]; then
      explicit=1
      raw="$(printf '%s\n' "$line" | cut -d= -f2- | sed -E 's/[[:space:]]*#.*$//' | tr -d '\r"'"'"' \t' | tr '[:upper:]' '[:lower:]')"
      case "$raw" in
        1|true|yes|on)  HOST_NGINX_MODE=1 ;;
        0|false|no|off) HOST_NGINX_MODE=0 ;;
        *)
          echo "error: ${key}=$raw in $ENV_FILE is not a recognised boolean." >&2
          echo "       Use 1 for host nginx or 0 for the bundled Docker nginx." >&2
          exit 1
          ;;
      esac
    fi
  fi

  if (( ! explicit )) && [[ -f /etc/nginx/conf.d/vigabss.conf ]]; then
    HOST_NGINX_MODE=1
    echo "    host-nginx install detected from /etc/nginx/conf.d/vigabss.conf"
  fi

  COMPOSE_ARGS=(-f "$COMPOSE_FILE")
  if (( HOST_NGINX_MODE )); then
    if [[ ! -f "$HOST_NGINX_COMPOSE_FILE" ]]; then
      echo "error: host-nginx mode is enabled but $HOST_NGINX_COMPOSE_FILE is missing" >&2
      exit 1
    fi
    COMPOSE_ARGS+=(-f "$HOST_NGINX_COMPOSE_FILE")
    echo "    using host-nginx Compose topology"
  fi

  # Converge detected installs on the explicit marker. The
  # existing managed-env writer appends only when absent and takes a backup, so
  # an operator's explicit 0/1 is never overwritten.
  MANAGED_ENV_KEYS+=(
    "VIGABSS_HOST_NGINX=${HOST_NGINX_MODE}|Persist the installer-selected nginx topology so every redeploy uses the same Compose files."
  )
}

# -----------------------------------------------------------------------------
# Settings this script may INTRODUCE into an existing .env.prod
# -----------------------------------------------------------------------------
# An upgrade that needs the operator to hand-edit a secrets file is an upgrade
# most operators will not perform. New options therefore arrive in .env.prod on
# the next deploy, already carrying their default and their explanation, so
# turning one on is editing a line that is in front of you rather than knowing
# a variable name exists.
#
# AN EXPLICIT ALLOWLIST, NEVER "every key in .env.prod.example". That file
# carries PLACEHOLDER SECRETS — DB_PASSWORD=CHANGE_ME_strong_db_password,
# ENCRYPTION_KEY=CHANGE_ME_64_char_random_hex_string. Introducing one of those
# into a working install would lock out the database, or make every stored CSD
# and payment credential undecryptable. Only inert, non-secret settings with a
# default that preserves current behaviour belong here.
#
# Format: KEY=default|one-line explanation written into the file as a comment.
MANAGED_ENV_KEYS=(
  # (none currently)
)

# Settings this script may REMOVE from an existing .env.prod.
#
# The counterpart to the list above: when a setting's default flips, installs
# that received the OLD default explicitly are pinned to it, and would need the
# hand-edit the sync exists to avoid.
#
# ONLY a line that still exactly equals the default WE wrote is removed. If the
# operator changed the value, that is a decision and it stands — this can never
# overwrite a choice, only withdraw a suggestion nobody acted on. Removing the
# line rather than rewriting it leaves the file identical to a fresh install's.
#
# A value match alone is NOT enough to prove we wrote the line: an operator who
# typed the same `KEY=value` by hand produces a byte-identical line, and
# withdrawing that would re-enable something they deliberately switched off.
# So the comment block we wrote alongside it must also be there. An operator's
# own line has no such comment and is left completely alone.
#
# Format: KEY=old-default|marker in our comment|why it is being withdrawn.
MANAGED_ENV_RETIRE=(
  # (none currently)
)

# Secrets this script may GENERATE into an existing .env.prod.
#
# A release that adds a service with its own password has to reach servers
# installed before it. Each key here gets a random value ONCE, when the file
# has no value for it; a value already there is never read or changed.
#
# Format: KEY|one-line explanation written into the file as a comment.
GENERATED_SECRET_KEYS=(
  "GENIEACS_DB_PASSWORD|Password of the GenieACS (router management) database. Generated once; do not change it."
)

generate_managed_secrets() {
  local env_file="$1" entry key comment value backed_up=0
  [[ -f "$env_file" ]] || return 0
  for entry in "${GENERATED_SECRET_KEYS[@]}"; do
    key="${entry%%|*}"; comment="${entry#*|}"
    if grep -qE "^[[:space:]]*(export[[:space:]]+)?${key}[[:space:]]*=[[:space:]]*[^[:space:]#]" "$env_file"; then
      continue
    fi
    if [[ ! -w "$env_file" ]]; then
      echo "error: cannot write $env_file to add ${key}" >&2
      return 1
    fi
    value="$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')"
    [[ "${#value}" -eq 48 ]] || { echo "error: could not generate ${key}" >&2; return 1; }
    if (( ! backed_up )); then
      cp -p "$env_file" "${env_file}.bak-$(date +%Y%m%d-%H%M%S)"
      backed_up=1
    fi
    [[ -z "$(tail -c1 "$env_file")" ]] || printf '\n' >>"$env_file"
    printf '\n# %s\n%s=%s\n' "$comment" "$key" "$value" >>"$env_file"
    echo "    + generated ${key}"
  done
}

# Append any managed setting the operator's .env.prod does not already mention.
#
# Rules that make this safe to run against a live secrets file:
#   * APPEND ONLY. No existing line is ever rewritten, reordered or removed, so
#     a chosen value cannot be reverted by a later deploy.
#   * A key counts as present whether it is SET or COMMENTED OUT. Someone who
#     deliberately commented a setting out has expressed an intent, and a deploy
#     that silently re-added it would be overriding them.
#   * A backup is taken before the first write of each run.
#   * Unwritable or missing file: skip with a note. Never fail the deploy over a
#     cosmetic setting.
sync_managed_env() {
  local env_file="$1"
  local added=0 backed_up=0 entry key default comment

  [[ -f "$env_file" ]] || { echo "    (no $env_file — skipping settings sync)"; return 0; }

  for entry in "${MANAGED_ENV_KEYS[@]}"; do
    key="${entry%%=*}"
    default="${entry#*=}"; default="${default%%|*}"
    comment="${entry#*|}"

    # Present in any form — set, commented out on purpose, `export`-prefixed,
    # or spaced around the `=`. compose-go's dotenv parser accepts all of these
    # (it has an explicit export-prefix rule and trims whitespace before `=`),
    # and so does `set -a; source .env.prod`. Missing one of them is not
    # cosmetic: the key looks absent, a second definition gets appended, and
    # because the parser builds its map sequentially THE LATER ONE WINS —
    # silently reverting the value the operator chose, and leaving the file
    # holding two contradictory definitions.
    if grep -qE "^[[:space:]]*#?[[:space:]]*(export[[:space:]]+)?${key}[[:space:]]*=" "$env_file"; then
      continue
    fi

    if [[ ! -w "$env_file" ]]; then
      echo "    (cannot write $env_file — add ${key}=${default} by hand to use it)" >&2
      return 0
    fi

    if (( ! backed_up )); then
      cp -p "$env_file" "${env_file}.bak-$(date +%Y%m%d-%H%M%S)"
      backed_up=1
    fi

    # A file not ending in a newline would otherwise have the new key glued to
    # the end of the last line — which for a secrets file means corrupting the
    # value above it.
    #
    # Belt and braces: the block below already opens with a newline, so today
    # this line changes nothing and mutating it away is an EQUIVALENT mutant
    # (confirmed — the test suite cannot distinguish it, correctly). It stays
    # because it is the only thing protecting that invariant if the separator
    # is ever dropped from the printf below.
    [[ -n "$(tail -c1 "$env_file")" ]] && printf '\n' >>"$env_file"

    {
      printf '\n# %s\n' "$comment"
      printf '%s=%s\n' "$key" "$default"
    } >>"$env_file"
    echo "    + added ${key}=${default}"
    added=$(( added + 1 ))
  done

  if (( added )); then
    echo "    ${added} new setting(s) written to $env_file (backup alongside it)"
  fi
}

# Withdraw a managed setting whose default has changed, when the operator never
# touched the value we suggested.
#
# This is the ONE place this script removes a line from .env.prod, so the
# constraints are tighter than for appending:
#   * The line must match `KEY=old-default` EXACTLY (grep -qxF). Any edit by the
#     operator — including whitespace — makes it theirs, and it is left alone.
#   * The contiguous comment block above it goes too, since that is what we
#     wrote alongside it; an orphaned comment explaining an absent key is worse
#     than either.
#   * The file is rewritten by TRUNCATING THE ORIGINAL (`> "$env_file"`), never
#     by mv-ing a temp file over it. mv would replace the inode and hand the
#     file the temp's permissions — turning a 0600 secrets file into whatever
#     the umask says, which is a silent credential exposure.
#   * A non-empty result is required before writing. An awk failure must not be
#     able to blank a file containing DB_PASSWORD and ENCRYPTION_KEY.
retire_managed_env() {
  local env_file="$1"
  local entry key rest oldval marker cleaned backed_up=0

  [[ -f "$env_file" ]] || return 0

  for entry in "${MANAGED_ENV_RETIRE[@]}"; do
    key="${entry%%=*}"
    rest="${entry#*=}"
    oldval="${rest%%|*}"
    marker="${rest#*|}"; marker="${marker%%|*}"

    grep -qxF "${key}=${oldval}" "$env_file" || continue
    # Proof we wrote it. Without this the operator's own opt-out is undone.
    grep -qF "$marker" "$env_file" || {
      echo "    (leaving ${key}=${oldval} alone — set by hand, not by this script)"
      continue
    }

    if [[ ! -w "$env_file" ]]; then
      echo "    (cannot write $env_file — remove the line ${key}=${oldval} by hand)" >&2
      continue
    fi

    cleaned="$(awk -v target="${key}=${oldval}" '
      { lines[NR] = $0 }
      END {
        t = 0
        for (i = 1; i <= NR; i++) if (lines[i] == target) { t = i; break }
        if (t == 0) { for (i = 1; i <= NR; i++) print lines[i]; exit }
        s = t
        while (s > 1 && lines[s-1] ~ /^[[:space:]]*#/) s--
        if (s > 1 && lines[s-1] ~ /^[[:space:]]*$/) s--
        for (i = 1; i <= NR; i++) if (i < s || i > t) print lines[i]
      }
    ' "$env_file")" || continue

    [[ -n "$cleaned" ]] || {
      echo "    (skipped retiring ${key} — refusing to write an empty $env_file)" >&2
      continue
    }

    if (( ! backed_up )); then
      cp -p "$env_file" "${env_file}.bak-$(date +%Y%m%d-%H%M%S)"
      backed_up=1
    fi

    printf '%s\n' "$cleaned" > "$env_file"
    echo "    - withdrew ${key}=${oldval} (default changed; backup alongside)"
  done
}

# -----------------------------------------------------------------------------
# Keep the GUI deploy agent installed and current
# -----------------------------------------------------------------------------
# The units used to be a four-command manual step in the docs, which meant the
# Update button only worked for someone who had read them — and, worse, that a
# FIX to the agent never reached anyone who had installed it, because the
# install copied the script somewhere redeploy does not touch. Both of those
# were real: the agent shipped naming a compose service that does not exist, and
# the copy would have kept failing the same way after the fix landed.
#
# So the deploy installs its own units, the same way it applies its own
# migrations. This script already runs as root and already restarts the whole
# stack; writing two unit files that run a script from this same checkout is
# well inside that envelope, and adds no authority the deploy did not have.
#
# Idempotent and quiet: the files are compared before writing, and systemd is
# only reloaded when something actually changed. A host without systemd, or
# without root, is skipped with a note rather than failing the deploy.
install_deploy_agent() {
  local unit src dst rendered content changed=0 found=0 failed=0 restart_failed=0

  resolve_deploy_agent_flag

  # Opting out has to STOP an agent that is already running, not merely decline
  # to install one. The units are installed by the first deploy that carries
  # them (nothing surfaces the setting beforehand), so by the time an operator
  # reads the docs and sets the flag, the timer is already enabled — and
  # "skipping" would have left a root poller servicing GUI deploy requests on a
  # box whose operator had just been told GUI deploys were off.
  if [[ "$DEPLOY_AGENT" == "0" ]]; then
    if ! command -v systemctl >/dev/null 2>&1; then
      echo "    (VIGABSS_DEPLOY_AGENT=0 — no systemd here anyway; GUI deploys are off)"
      return 0
    fi
    # Deliberately NOT preconditioned on /etc/systemd/system being writable: the
    # question is whether a timer is RUNNING, and answering "GUI deploys are
    # off" because a directory was read-only would be a claim this function had
    # not checked. If the disable then fails, that is said out loud.
    if systemctl is-enabled "$DEPLOY_AGENT_TIMER" >/dev/null 2>&1 \
       || systemctl is-active "$DEPLOY_AGENT_TIMER" >/dev/null 2>&1; then
      found=1
      if systemctl disable --now "$DEPLOY_AGENT_TIMER" >/dev/null 2>&1; then
        echo "    - stopped and disabled ${DEPLOY_AGENT_TIMER}"
      else
        echo "    WARNING: VIGABSS_DEPLOY_AGENT=0 but ${DEPLOY_AGENT_TIMER} could NOT be disabled. Run: systemctl disable --now ${DEPLOY_AGENT_TIMER}" >&2
        failed=1
      fi
    fi
    if (( failed )); then
      echo "    WARNING: the deploy timer may still be active — GUI deploys may still be enabled." >&2
    elif (( found )); then
      echo "    VIGABSS_DEPLOY_AGENT=0 — deploy timer stopped; GUI deploys are off"
    else
      echo "    (VIGABSS_DEPLOY_AGENT=0 — no timer installed; GUI deploys are off)"
    fi
    return 0
  fi

  command -v systemctl >/dev/null 2>&1 || { echo "    (no systemctl on this host — GUI deploys unavailable, CLI unaffected)"; return 0; }
  [[ -w "$SYSTEMD_UNIT_DIR" ]] || { echo "    (need root to install units in $SYSTEMD_UNIT_DIR — run via sudo to enable GUI deploys)" >&2; return 0; }

  # Validate both templates before touching systemd. A partial install (new
  # service with no timer, or vice versa) would leave GUI deploys half
  # installed.
  for unit in "$DEPLOY_AGENT_SERVICE" "$DEPLOY_AGENT_TIMER"; do
    src="$APP_DIR/deploy/$unit"
    if [[ ! -f "$src" ]]; then
      echo "    (missing $src — keeping any existing deploy timer unchanged)" >&2
      return 0
    fi
  done

  for unit in "$DEPLOY_AGENT_SERVICE" "$DEPLOY_AGENT_TIMER"; do
    src="$APP_DIR/deploy/$unit"
    dst="$SYSTEMD_UNIT_DIR/$unit"
    if ! rendered="$(mktemp)"; then
      echo "    (could not create a temporary file for $unit — keeping existing units)" >&2
      return 0
    fi
    content="$(<"$src")"
    if [[ "$unit" == "$DEPLOY_AGENT_SERVICE" && "$content" != *"__VIGABSS_INSTALL_DIR__"* ]]; then
      rm -f -- "$rendered"
      echo "    (service template has no install-path placeholder — keeping existing units)" >&2
      return 0
    fi
    content="${content//__VIGABSS_INSTALL_DIR__/$APP_DIR}"
    if ! printf '%s\n' "$content" > "$rendered"; then
      rm -f -- "$rendered"
      echo "    (could not render $unit — keeping existing units)" >&2
      return 0
    fi

    # Compare the RENDERED unit so custom install paths are idempotent too.
    if ! cmp -s "$rendered" "$dst"; then
      if ! install -m 0644 "$rendered" "$dst"; then
        rm -f -- "$rendered"
        echo "    (could not install $dst — keeping the current deploy timer)" >&2
        return 0
      fi
      echo "    + ${unit}"
      changed=1
    fi
    rm -f -- "$rendered" || true
  done

  if (( changed )); then
    if ! systemctl daemon-reload; then
      echo "    (systemd could not reload the updated units — keeping the current deploy timer)" >&2
      return 0
    fi
  fi
  if ! systemctl enable --now "$DEPLOY_AGENT_TIMER" >/dev/null 2>&1; then
    # `enable --now` can create the boot symlink before the start operation
    # fails. Remove that partial activation.
    systemctl disable --now "$DEPLOY_AGENT_TIMER" >/dev/null 2>&1 || true
    echo "    (could not enable the timer — see: systemctl status $DEPLOY_AGENT_TIMER)" >&2
    return 0
  fi

  if (( changed )); then
    systemctl restart "$DEPLOY_AGENT_TIMER" >/dev/null 2>&1 || restart_failed=1
  fi

  # Do not claim success from `enable --now` alone: a changed timer can fail its
  # restart and remain inactive. Verify both persistence and current activity.
  if ! systemctl is-enabled "$DEPLOY_AGENT_TIMER" >/dev/null 2>&1 \
     || ! systemctl is-active "$DEPLOY_AGENT_TIMER" >/dev/null 2>&1; then
    systemctl disable --now "$DEPLOY_AGENT_TIMER" >/dev/null 2>&1 || true
    echo "    WARNING: ${DEPLOY_AGENT_TIMER} did not remain active; inspect: systemctl status ${DEPLOY_AGENT_TIMER}" >&2
    return 0
  fi

  if (( restart_failed )); then
    echo "    units updated; timer remained active despite an explicit restart warning"
  elif (( changed )); then
    echo "    units updated and timer restarted"
  else
    echo "    already current"
  fi
}

# A standby server has no deploy agent (its database is read-only, and the
# agent's requests are rows). It has the standby agent instead, which carries
# out "Make this the main server" from the standby's page (standby-agent.sh).
# Installed while .env.prod says STANDBY_MODE=1, removed otherwise — which is
# how a standby that became the main server stops polling for a switch-over.
# The one exception: after a switch-over the agent keeps running until it has
# taken the installation's name (the .standby-adopt-name file), and then turns
# itself off.
# Never fatal: a standby follows and backs up without it.
install_standby_agent() {
  local unit src dst content rendered changed=0
  local service="vigabss-standby-agent.service" timer="vigabss-standby-agent.timer"
  command -v systemctl >/dev/null 2>&1 || return 0
  if ! grep -qE '^[[:space:]]*(export[[:space:]]+)?STANDBY_MODE[[:space:]]*=[[:space:]]*"?1"?[[:space:]]*$' "$ENV_FILE" 2>/dev/null \
     && [[ ! -e "$APP_DIR/.standby-adopt-name" ]]; then
    if systemctl is-enabled "$timer" >/dev/null 2>&1 || systemctl is-active "$timer" >/dev/null 2>&1; then
      if systemctl disable --now "$timer" >/dev/null 2>&1; then
        echo "    - stopped ${timer} (this server is not a standby)"
      else
        echo "    WARNING: ${timer} could not be disabled. Run: systemctl disable --now ${timer}" >&2
      fi
    fi
    return 0
  fi
  [[ -w "$SYSTEMD_UNIT_DIR" ]] || { echo "    (need root to install units in $SYSTEMD_UNIT_DIR — the switch-over button stays off)" >&2; return 0; }
  for unit in "$service" "$timer"; do
    [[ -f "$APP_DIR/deploy/$unit" ]] || { echo "    (missing $APP_DIR/deploy/$unit — the switch-over button stays off)" >&2; return 0; }
  done
  for unit in "$service" "$timer"; do
    src="$APP_DIR/deploy/$unit"
    dst="$SYSTEMD_UNIT_DIR/$unit"
    content="$(<"$src")"
    content="${content//__VIGABSS_INSTALL_DIR__/$APP_DIR}"
    rendered="$(mktemp)" || return 0
    printf '%s\n' "$content" > "$rendered"
    if ! cmp -s "$rendered" "$dst"; then
      if ! install -m 0644 "$rendered" "$dst"; then
        rm -f -- "$rendered"
        echo "    (could not install $dst — the switch-over button stays off)" >&2
        return 0
      fi
      echo "    + ${unit}"
      changed=1
    fi
    rm -f -- "$rendered" || true
  done
  if (( changed )); then
    systemctl daemon-reload || { echo "    (systemd could not reload the standby agent's units)" >&2; return 0; }
  fi
  if ! systemctl enable --now "$timer" >/dev/null 2>&1; then
    systemctl disable --now "$timer" >/dev/null 2>&1 || true
    echo "    (could not enable ${timer} — see: systemctl status ${timer})" >&2
    return 0
  fi
  echo "    standby agent active: the standby page can make this server the main server"
}

# Verify the pulled image's keyless cosign signature and pin the deploy to its
# digest (OPS-08). A tag is mutable: whoever can push to the registry — or
# re-point a tag — chose what this root script started. CI signs the
# manifest-list digest in publish-manifest; this checks that signature came
# from this repository's ci.yml on main or a v* tag, then hands Compose the
# digest, so the image that starts is the one that was checked.
#
# VIGABSS_VERIFY_SIGNATURE (environment or .env.prod):
#   auto      (default) verify when cosign is installed; warn when it is not
#   required  refuse to deploy unless the signature verifies
#   off       skip the check (e.g. while Sigstore cannot be reached); it stays
#             off until the line is removed from .env.prod
VERIFY_SIGNATURE="${VIGABSS_VERIFY_SIGNATURE:-}"
COSIGN_IDENTITY_REGEXP='^https://github.com/vothalvino/vigabss/.github/workflows/ci.yml@refs/(heads/main|tags/v.*)$'
COSIGN_OIDC_ISSUER='https://token.actions.githubusercontent.com'

resolve_verify_signature_mode() {
  local line raw
  if [[ -z "$VERIFY_SIGNATURE" && -f "$ENV_FILE" ]]; then
    line="$( { grep -E '^[[:space:]]*(export[[:space:]]+)?VIGABSS_VERIFY_SIGNATURE[[:space:]]*=' "$ENV_FILE" || true; } 2>/dev/null | tail -n1 )"
    raw="$(printf '%s\n' "$line" | cut -d= -f2- | sed -E 's/[[:space:]]*#.*$//' | tr -d '\r"'"'"' \t' | tr '[:upper:]' '[:lower:]')"
    VERIFY_SIGNATURE="$raw"
  fi
  case "${VERIFY_SIGNATURE:-auto}" in
    auto|required|off) VERIFY_SIGNATURE="${VERIFY_SIGNATURE:-auto}" ;;
    *)
      echo "    warning: VIGABSS_VERIFY_SIGNATURE=${VERIFY_SIGNATURE} is not auto, required or off — using required." >&2
      VERIFY_SIGNATURE=required ;;
  esac
}

verify_image_signature() {
  local digest_ref
  resolve_verify_signature_mode
  digest_ref="$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$VIGABSS_IMAGE" 2>/dev/null \
    | grep -F "${REGISTRY_IMAGE}@sha256:" | head -n1 || true)"
  if [[ -z "$digest_ref" ]]; then
    if [[ "$VERIFY_SIGNATURE" == "required" ]]; then
      echo "error: cannot resolve the registry digest of ${VIGABSS_IMAGE}, so its signature cannot be checked." >&2
      return 1
    fi
    echo "    warning: no registry digest for ${VIGABSS_IMAGE}; deploying by tag, unverified." >&2
    return 0
  fi

  if [[ "$VERIFY_SIGNATURE" == "off" ]]; then
    echo "    warning: signature check is OFF (VIGABSS_VERIFY_SIGNATURE=off); deploying ${digest_ref} unverified." >&2
  elif command -v cosign >/dev/null 2>&1; then
    echo "==> Verifying the image signature"
    if ! cosign verify \
        --certificate-oidc-issuer "$COSIGN_OIDC_ISSUER" \
        --certificate-identity-regexp "$COSIGN_IDENTITY_REGEXP" \
        "$digest_ref" >/dev/null; then
      echo "error: ${digest_ref} is not signed by this repository's CI (ci.yml on main or a v* tag). Not deploying it." >&2
      echo "       If Sigstore is unreachable, VIGABSS_VERIFY_SIGNATURE=off in .env.prod skips the check until you remove it." >&2
      return 1
    fi
    echo "    signature verified"
  elif [[ "$VERIFY_SIGNATURE" == "required" ]]; then
    echo "error: VIGABSS_VERIFY_SIGNATURE=required but cosign is not installed (https://docs.sigstore.dev/cosign/system_config/installation/)." >&2
    return 1
  else
    echo "    warning: cosign is not installed, so the image signature was NOT checked. Install cosign, or set VIGABSS_VERIFY_SIGNATURE=required once it is." >&2
  fi

  # Deploy by digest: the image Compose starts is the one just checked.
  export VIGABSS_IMAGE="$digest_ref"
  echo "    deploying ${digest_ref}"
}

# Release channels (OPS-24). redeploy deploys the newest v* release tag its
# channel allows, and that release's published image (CI tags a release image
# :<version>). VIGABSS_CHANNEL in .env.prod names the channel:
#   stable  official releases only                  (v1.2.0)
#   beta    betas, release candidates and official  (v1.2.0-beta.1, -rc.1)
#   alpha   every release                           (also v1.2.0-alpha.1)
#   main    the head commit of main, not a release
# 'release' is the older name of alpha. A server never goes back to an older
# release than the one it has, and stable or beta with no release of their
# kind yet stay on what is installed. Alpha with no release at all follows
# main. Sets SOURCE_RELEASE to the tag deployed.
latest_release_tag() {
  local dir="$1" channel="${2:-alpha}" tags
  # versionsort.suffix=- sorts v1.0.0-rc.1 before v1.0.0.
  tags="$(git -C "$dir" -c versionsort.suffix=- tag --list 'v[0-9]*' --sort=-version:refname)"
  case "$channel" in
    stable) tags="$(printf '%s\n' "$tags" | { grep -vE -- '-' || true; })" ;;
    beta)   tags="$(printf '%s\n' "$tags" | { grep -E -- '^[^-]+(-(beta|rc)([.0-9].*)?)?$' || true; })" ;;
  esac
  printf '%s\n' "$tags" | head -n 1
}

# The newer of two release tags, by the same order as latest_release_tag.
newer_release_tag() {
  # '~' makes sort -V put v1.0.0-rc.1 before v1.0.0.
  printf '%s\n%s\n' "$1" "$2" | sed 's/-/~/' | sort -V | tail -n 1 | sed 's/~/-/'
}

# The environment, or VIGABSS_CHANNEL in .env.prod: `sudo` drops a
# `VIGABSS_CHANNEL=main sudo redeploy` prefix.
resolve_channel() {
  local line channel="${VIGABSS_CHANNEL:-}"
  if [[ -z "$channel" && -f "$ENV_FILE" ]]; then
    line="$( { grep -E '^[[:space:]]*(export[[:space:]]+)?VIGABSS_CHANNEL[[:space:]]*=' "$ENV_FILE" || true; } 2>/dev/null | tail -n1 )"
    channel="$(printf '%s\n' "$line" | cut -d= -f2- | sed -E 's/[[:space:]]*#.*$//' | tr -d '\r"'"'"' \t' | tr '[:upper:]' '[:lower:]')"
  fi
  [[ "$channel" == "release" ]] && channel="alpha"
  printf '%s\n' "${channel:-alpha}"
}

update_source() {
  local channel installed
  channel="$(resolve_channel)"
  SOURCE_RELEASE=""
  case "$channel" in
    stable|beta|alpha|main) ;;
    *) echo "error: VIGABSS_CHANNEL must be 'stable', 'beta', 'alpha' or 'main', not '${channel}'" >&2; return 1 ;;
  esac
  git -C "$APP_DIR" fetch --tags origin || return 1
  if [[ "$channel" == "main" ]]; then
    git -C "$APP_DIR" checkout main || return 1
    git -C "$APP_DIR" pull --ff-only origin main || return 1
    return 0
  fi
  SOURCE_RELEASE="$(latest_release_tag "$APP_DIR" "$channel")"
  # The release installed now, when the checkout is exactly one.
  installed="$(git -C "$APP_DIR" -c versionsort.suffix=- tag --points-at HEAD --list 'v[0-9]*' --sort=-version:refname 2>/dev/null | head -n 1)"
  if [[ -n "$installed" && ( -z "$SOURCE_RELEASE" || "$(newer_release_tag "$installed" "$SOURCE_RELEASE")" != "$SOURCE_RELEASE" ) ]]; then
    echo "==> Channel ${channel}: no release newer than ${installed}; staying on it"
    SOURCE_RELEASE="$installed"
    return 0
  fi
  if [[ -n "$SOURCE_RELEASE" ]]; then
    echo "==> Channel ${channel}: ${SOURCE_RELEASE}"
    git -C "$APP_DIR" checkout --detach "refs/tags/${SOURCE_RELEASE}" || return 1
  elif [[ "$channel" == "alpha" ]]; then
    echo "==> Channel alpha: no release is tagged yet; following main"
    git -C "$APP_DIR" checkout main || return 1
    git -C "$APP_DIR" pull --ff-only origin main || return 1
  else
    echo "==> Channel ${channel}: no ${channel} release exists yet; staying on the installed build"
  fi
}

# -----------------------------------------------------------------------------
# Sizing the services to the machine
# -----------------------------------------------------------------------------
# The compose file used to give every service a fixed allowance: right for a
# 4 GB server, wasted on a larger one and too much for a smaller one. Each
# deploy now reads the machine's memory and CPUs and works the allowances out,
# so a server that is resized picks up its new size on the next update.
#
# The result is written into .env.prod between two marker lines, because that
# file is the one every compose invocation already reads (redeploy, the deploy
# and standby agents, the operator's own commands). Only the lines between the
# markers are ever rewritten.
#
# The operator stays in charge:
#   * VIGABSS_SIZING=manual in .env.prod leaves the block exactly as it is.
#   * A sizing key set anywhere outside the block is left out of the block, so
#     the operator's value is the only one in the file.
SIZING_BEGIN='# >>> vigabss sizing >>>'
SIZING_END='# <<< vigabss sizing <<<'
# Below this a machine cannot hold the smallest allowances (a "2 GB" server
# reports a little under 2048 MB).
SIZING_MINIMUM_MB=1900

sizing_max() { if (( $1 > $2 )); then echo "$1"; else echo "$2"; fi; }
sizing_min() { if (( $1 < $2 )); then echo "$1"; else echo "$2"; fi; }

# The InnoDB buffer pool for a database container of LIMIT megabytes. mysqld
# needs about 700 MB outside the pool on this schema whatever the pool's size
# (table and statement caches, connections, the allocator's own overhead), so
# the pool gets most of what is left and never more than 60% of the container.
sizing_buffer_pool() {
  local limit="$1" pool
  pool=$(( (limit - 700) * 70 / 100 ))
  pool="$(sizing_min "$pool" $(( limit * 60 / 100 )))"
  pool="$(sizing_max "$pool" 128)"
  # mysqld sizes the pool in 128 MB chunks and rounds a value in between UP,
  # which would take memory this sum has given to the rest of mysqld.
  echo $(( pool / 128 * 128 ))
}

# KEY=VALUE lines for a machine with MEM_MB megabytes and CPUS cores. A third
# argument of 0 says the replica does not run here (a standby server is itself
# the copy), and its share goes to the main database.
compute_sizing() {
  local mem="$1" cpus="$2" with_replica="${3:-1}"
  local reserve usable primary replica app redis spare half quarter pool_size redis_cpus
  local genie=0 genie_db=0 genie_replicas=0

  (( cpus >= 1 )) || cpus=1
  # The operating system, Docker, nginx, certbot and the page cache.
  reserve="$(sizing_max 512 $(( mem * 15 / 100 )))"
  usable=$(( mem - reserve ))
  (( usable > 0 )) || usable=0

  # GenieACS and its database. A server below 3 GB has no room for them, so
  # they stay off there. The shares below leave an eighth unassigned, which
  # covers the rest of what is not taken off here.
  if (( mem >= 3000 )); then
    genie=384; genie_db=384; genie_replicas=1
    if (( mem >= 7000 )); then genie=512; genie_db=512; fi
    [[ "$with_replica" == "0" ]] || usable=$(( usable - genie ))
  fi

  primary="$(sizing_max 640 $(( usable * 40 / 100 )))"
  replica="$(sizing_max 384 $(( usable * 20 / 100 )))"
  if [[ "$with_replica" == "0" ]]; then
    primary="$(sizing_max 640 $(( usable * 60 / 100 )))"
    replica=384
  fi
  app="$(sizing_max 320 $(( usable * 20 / 100 )))"
  redis="$(sizing_max 96 $(( usable * 8 / 100 )))"

  # One Node process and a cache gain nothing past these; what they would have
  # had goes to the main database, where a larger pool means fewer disk reads.
  spare=0
  if (( app > 4096 )); then spare=$(( spare + app - 4096 )); app=4096; fi
  if (( redis > 2048 )); then spare=$(( spare + redis - 2048 )); redis=2048; fi
  primary=$(( primary + spare ))

  # Docker refuses a CPU limit above the number of cores the machine has.
  half="$(sizing_max 1 $(( cpus / 2 )))"
  quarter="$(sizing_min 4 "$(sizing_max 1 $(( cpus / 4 )))")"
  redis_cpus='0.5'
  (( cpus >= 8 )) && redis_cpus='1'
  pool_size="$(sizing_min 60 "$(sizing_max 10 $(( cpus * 5 )))")"

  cat <<SIZING
VIGABSS_DB_PRIMARY_MEMORY=${primary}M
VIGABSS_DB_PRIMARY_CPUS=${half}
VIGABSS_DB_PRIMARY_BUFFER_POOL=$(sizing_buffer_pool "$primary")M
VIGABSS_DB_REPLICA_MEMORY=${replica}M
VIGABSS_DB_REPLICA_CPUS=${half}
VIGABSS_DB_REPLICA_BUFFER_POOL=$(sizing_buffer_pool "$replica")M
VIGABSS_APP_MEMORY=${app}M
VIGABSS_APP_CPUS=${quarter}
VIGABSS_REDIS_MEMORY=${redis}M
VIGABSS_REDIS_CPUS=${redis_cpus}
VIGABSS_REDIS_MAXMEMORY=$(( redis / 2 ))mb
VIGABSS_GENIEACS_REPLICAS=${genie_replicas}
VIGABSS_GENIEACS_MEMORY=$(sizing_max 256 "$genie")M
VIGABSS_GENIEACS_CPUS=1
VIGABSS_GENIEACS_DB_MEMORY=$(sizing_max 384 "$genie_db")M
VIGABSS_GENIEACS_DB_CPUS=1
DB_POOL_SIZE=${pool_size}
SIZING
}

# This machine's memory in megabytes and its CPU count. Overridable so the
# arithmetic can be tested on any host.
detect_machine_memory_mb() {
  if [[ -n "${VIGABSS_SIZING_MEMORY_MB:-}" ]]; then echo "$VIGABSS_SIZING_MEMORY_MB"; return 0; fi
  awk '/^MemTotal:/ { printf "%d\n", $2 / 1024 }' /proc/meminfo 2>/dev/null
}
detect_machine_cpus() {
  if [[ -n "${VIGABSS_SIZING_CPUS:-}" ]]; then echo "$VIGABSS_SIZING_CPUS"; return 0; fi
  nproc 2>/dev/null || getconf _NPROCESSORS_ONLN 2>/dev/null
}

# Rewrite the sizing block of ENV_FILE for this machine. Never fails a deploy:
# without the block the compose file's own defaults apply.
apply_sizing() {
  local env_file="$1"
  local mem cpus line key block tmp outside with_replica=1

  [[ -f "$env_file" ]] || { echo "    (no $env_file — skipping sizing)"; return 0; }
  if grep -qE '^[[:space:]]*(export[[:space:]]+)?VIGABSS_SIZING[[:space:]]*=[[:space:]]*"?manual"?[[:space:]]*$' "$env_file"; then
    echo "    VIGABSS_SIZING=manual: leaving the service allowances as they are"
    return 0
  fi

  mem="$(detect_machine_memory_mb)"; cpus="$(detect_machine_cpus)"
  if ! [[ "$mem" =~ ^[0-9]+$ && "$cpus" =~ ^[0-9]+$ ]] || (( mem < 256 )); then
    echo "    (could not read this machine's memory and CPUs — keeping the current allowances)" >&2
    return 0
  fi
  if [[ ! -w "$env_file" ]]; then
    echo "    (cannot write $env_file — keeping the current allowances)" >&2
    return 0
  fi

  if grep -qE '^[[:space:]]*(export[[:space:]]+)?STANDBY_MODE[[:space:]]*=[[:space:]]*"?1"?[[:space:]]*$' "$env_file"; then
    with_replica=0
  fi

  # Everything outside the block: the operator's own lines.
  outside="$(awk -v b="$SIZING_BEGIN" -v e="$SIZING_END" '
    $0 == b { skip = 1; next }
    $0 == e { skip = 0; next }
    !skip { print }' "$env_file")"

  block="${SIZING_BEGIN}
# Written by redeploy from this server's size (${mem} MB, ${cpus} CPUs) and
# rewritten on every deploy: do not edit between the markers. To set these by
# hand, add VIGABSS_SIZING=manual above this block, or set a key above it."
  # The installer writes REDIS_MAXMEMORY=256mb into every .env.prod, so that
  # value is not a choice. Any other is: Redis then keeps the cache size the
  # operator gave it and the container it had.
  local redis_pinned=0
  if grep -E '^[[:space:]]*(export[[:space:]]+)?REDIS_MAXMEMORY[[:space:]]*=' <<<"$outside" \
      | grep -qvE '=[[:space:]]*"?256mb"?[[:space:]]*$'; then
    redis_pinned=1
  fi
  while IFS= read -r line; do
    key="${line%%=*}"
    if (( redis_pinned )) && [[ "$key" == VIGABSS_REDIS_MAXMEMORY || "$key" == VIGABSS_REDIS_MEMORY ]]; then
      continue
    fi
    if grep -qE "^[[:space:]]*(export[[:space:]]+)?${key}[[:space:]]*=" <<<"$outside"; then
      continue
    fi
    block+=$'\n'"$line"
  done < <(compute_sizing "$mem" "$cpus" "$with_replica")
  block+=$'\n'"${SIZING_END}"

  tmp="$(mktemp "${env_file}.sizing.XXXXXX")" || return 0
  # Same owner and mode as the secrets file it replaces.
  cp -p "$env_file" "$tmp"
  { [[ -z "$outside" ]] || printf '%s\n' "$outside"; printf '%s\n' "$block"; } > "$tmp"
  if cmp -s "$tmp" "$env_file"; then
    rm -f "$tmp"
  else
    cp -p "$env_file" "${env_file}.bak-$(date +%Y%m%d-%H%M%S)"
    mv -f "$tmp" "$env_file"
  fi

  echo "    ${mem} MB and ${cpus} CPUs:"
  sed -n "/^${SIZING_BEGIN}\$/,/^${SIZING_END}\$/p" "$env_file" | grep -v '^#' | sed 's/^/      /'
  if (( mem < SIZING_MINIMUM_MB )); then
    echo "    warning: this server has less than 2 GB of memory. The smallest allowances" >&2
    echo "             do not fit, so a service may be stopped by the kernel under load." >&2
  fi
  return 0
}

# Sourced by tests to get the functions above without running a deploy.
if [[ "${VIGABSS_LIB_ONLY:-0}" == "1" ]]; then
  return 0 2>/dev/null || exit 0
fi

if [[ ! -f "$COMPOSE_FILE" ]]; then
  echo "error: $COMPOSE_FILE not found — set VIGABSS_DIR to your VigaBSS install path" >&2
  exit 1
fi

echo "==> Updating source in $APP_DIR"
REDEPLOY_SCRIPT_BEFORE="$(git -C "$APP_DIR" rev-parse HEAD:redeploy.sh 2>/dev/null || true)"
update_source || exit 1

# Bash parsed this file before the git pull. If redeploy.sh itself changed, the
# first invocation would otherwise continue running the old implementation and
# only the SECOND `sudo redeploy` would receive a critical deploy fix.
REDEPLOY_SCRIPT_AFTER="$(git -C "$APP_DIR" rev-parse HEAD:redeploy.sh 2>/dev/null || true)"
REDEPLOY_REEXEC="${VIGABSS_REDEPLOY_REEXEC:-0}"
if [[ "$REDEPLOY_REEXEC" != "1" \
      && -n "$REDEPLOY_SCRIPT_BEFORE" \
      && "$REDEPLOY_SCRIPT_BEFORE" != "$REDEPLOY_SCRIPT_AFTER" ]]; then
  echo "==> Redeploy logic updated; restarting with the new script"
  exec env VIGABSS_DIR="$APP_DIR" VIGABSS_REDEPLOY_REEXEC=1 \
    "$APP_DIR/redeploy.sh" "$@"
fi

resolve_host_nginx_mode

# Before the first Compose command: Compose refuses a file whose required
# passwords are missing.
generate_managed_secrets "$ENV_FILE" || exit 1

echo "==> Sizing the services to this server"
apply_sizing "$ENV_FILE"

# Wrap the fully-qualified, topology-aware Compose invocation so every
# pull/migrate/start/health operation uses the files selected by install.sh.
dc() { docker compose "${COMPOSE_ARGS[@]}" --env-file "$ENV_FILE" "$@"; }

# Precedence: positional argument, then VIGABSS_IMAGE_TAG, then the release
# just checked out (its image is
# :<version>), then the commit just checked out. The argument comes first
# because it is the only form that survives `sudo`.
PINNED_ENV_TAG="${VIGABSS_IMAGE_TAG:-}"
SOURCE_TAG="${SOURCE_RELEASE:+${SOURCE_RELEASE#v}}"
TAG="${1:-${PINNED_ENV_TAG:-${SOURCE_TAG:-$(git -C "$APP_DIR" rev-parse HEAD)}}}"
export VIGABSS_IMAGE="${REGISTRY_IMAGE}:${TAG}"
echo "==> Target image $VIGABSS_IMAGE"
if [[ -n "${1:-}" ]]; then
  echo "    (pinned by argument — this is a ROLLBACK; the database schema is NOT rolled back)"
elif [[ -n "$PINNED_ENV_TAG" ]]; then
  echo "    (pinned by environment — the database schema is NOT rolled back)"
fi
if [[ -n "${1:-$PINNED_ENV_TAG}" ]]; then
  if ! git -C "$APP_DIR" cat-file -e "${TAG}^{commit}:database/migrations/001_baseline.sql" 2>/dev/null; then
    cat >&2 <<'EOF'
error: refusing to start an application version that predates the release
baseline (database/migrations/001_baseline.sql).

Development builds before v0.1.0-alpha.86 used a different migration history,
and their schema checks do not recognise a baseline database. Roll back only
to a tagged release.
EOF
    exit 1
  fi
fi

# -----------------------------------------------------------------------------
# Wait for the image by RETRYING THE REAL PULL, then diagnose one cause.
# -----------------------------------------------------------------------------
# Merging and immediately redeploying is a race, not an error: CI publishes only
# after the security scan passes. So the pull is retried until the deadline
# rather than failing on the first attempt.
#
# It retries `dc pull` itself rather than probing with `docker manifest
# inspect`. Probing meant classifying a DIFFERENT command's error text, and
# GHCR makes that unreliable in the one way that matters:
#
#   GHCR answers 401 "unauthorized" for a tag that does not exist, not 404.
#
# So a not-yet-published image is indistinguishable from a private package by
# message alone. Keying the wait off that text skipped the wait exactly when it
# was needed, and then reported "your package is private" — wrong twice.
# Retrying the real operation removes the guesswork: the thing being retried is
# the thing that has to succeed.
#
# Waiting is bounded and side-effect free, so retrying an error that turns out
# to be permanent costs one wait and then reports honestly.
STAY_MSG="  Nothing has been changed on this host: the previous containers are still
  running and still serving."

echo "==> Deploy agent"
install_deploy_agent
install_standby_agent

echo "==> Syncing new settings into $(basename "$ENV_FILE")"
sync_managed_env "$ENV_FILE"
retire_managed_env "$ENV_FILE"

echo "==> Pulling image"
PULL_OUT="$(dc pull app 2>&1)" && PULL_OK=1 || PULL_OK=0

# A ROLLBACK must never wait. `sudo redeploy <sha>` is the emergency path, run
# when production is already broken — and CI only ever publishes the full 40-hex
# sha, `-amd64`/`-arm64` and `:latest`, so an abbreviated or mistyped tag does
# not exist and never will. Retrying it burns the full VIGABSS_IMAGE_WAIT
# (600s by default) of `sleep 15` before failing, which is ten minutes of
# outage spent waiting for something that cannot arrive. Waiting only makes
# sense for HEAD, where CI genuinely is still publishing.
if [[ -n "${1:-}" ]] && (( ! PULL_OK )); then
  echo "    (pinned tag — not retrying: a rollback target either exists or does not)" >&2
elif (( ! PULL_OK )) && (( IMAGE_WAIT > 0 )); then
  case "$PULL_OUT" in
    # Permanent conditions: waiting cannot make the image match this CPU, and
    # cannot free disk. Everything else is retried, because GHCR's wording
    # cannot tell "not published yet" from "private".
    *"no matching manifest"*|*"no match for platform"*|*"no space left on device"*) ;;
    *)
      echo "==> Not pullable yet — retrying for up to ${IMAGE_WAIT}s"
      echo "    (CI publishes only after the security scan passes, so a commit"
      echo "     merged moments ago takes several minutes to become deployable)"
      deadline=$(( SECONDS + IMAGE_WAIT ))
      while (( SECONDS < deadline )); do
        sleep 15
        printf '    ...retrying (%ds elapsed)\n' "$(( IMAGE_WAIT - (deadline - SECONDS) ))"
        if PULL_OUT="$(dc pull app 2>&1)"; then PULL_OK=1; break; fi
      done
      (( PULL_OK )) && echo "==> Image published — continuing"
      ;;
  esac
fi

if (( ! PULL_OK )); then
  printf '%s\n' "$PULL_OUT" >&2
  echo >&2
  echo "error: could not pull ${VIGABSS_IMAGE}" >&2
  echo >&2
  case "$PULL_OUT" in
    *"no matching manifest"*|*"no match for platform"*)
      cat >&2 <<EOF
  The image exists but not for this machine's architecture. Published builds
  are linux/amd64 and linux/arm64, which covers every mainstream VPS. On
  anything else (32-bit ARM, RISC-V), build from source instead:

      cd ${APP_DIR} && docker compose -f docker-compose.prod.yml -f docker-compose.build.yml --env-file .env.prod up -d --build
EOF
      ;;
    *nauthorized*|*denied*|*"authentication required"*|*"manifest unknown"*|*"no such manifest"*|*"not found"*)
      cat >&2 <<EOF
  Two causes look identical here, because GHCR answers 401 "unauthorized" for a
  tag that does not exist rather than 404. After waiting ${IMAGE_WAIT}s, in
  order of likelihood:

  1. No image for this commit yet. CI publishes only after the security scan
     passes. The container-scan job is also allowed to go GREEN WITHOUT
     BUILDING when Docker Hub is unreachable, so a green tick is not proof an
     image exists -- open the run and look for "Container scan SKIPPED".

         https://github.com/vothalvino/vigabss/actions

     Wait longer, or deploy the last commit that does have an image:

         VIGABSS_IMAGE_WAIT=1800 sudo -E redeploy
         sudo redeploy <previous-commit-sha>

  2. The ghcr package is private and this host is not logged in. GitHub makes
     container packages private by DEFAULT even for a public repository, so
     this bites once on a new install and never again. Make the package public
     (GitHub -> Packages -> vigabss -> Package settings -> Change
     visibility), or authenticate:

         echo "\$GHCR_PAT" | docker login ghcr.io -u <github-username> --password-stdin
EOF
      ;;
    *"no space left on device"*)
      cat >&2 <<EOF
  The host is out of disk. Retained images are the usual cause -- this script
  keeps ${KEEP_IMAGES} for rollback and prunes the rest, but only after a
  SUCCESSFUL deploy, so a run of failures lets them accumulate.

      df -h ${APP_DIR}
      docker system df          # where the space actually went
      docker builder prune -f   # build cache only -- keeps every image

  To keep fewer rollback targets, lower VIGABSS_IMAGE_KEEP (currently
  ${KEEP_IMAGES}) and run a successful deploy; the prune step then reclaims the
  rest. Do NOT reach for a blanket image prune: it deletes the older builds that
  make \`sudo redeploy <sha>\` a one-step rollback.
EOF
      ;;
    *)
      cat >&2 <<EOF
  The pull failed for a reason this script does not recognise -- the registry
  output is above. Worth checking disk and connectivity:

      df -h ${APP_DIR}
EOF
      ;;
  esac
  echo >&2
  echo "$STAY_MSG" >&2
  echo >&2
  exit 1
fi

verify_image_signature || exit 1

# Only `app` was pulled above, and `dc up -d` fetches only missing images, so a
# floating third-party tag stayed at whatever install.sh first pulled (OPS-12).
# The compose files now pin each by version and digest, so this is normally a
# no-op; it still refreshes any image an operator re-tagged by hand. A failed
# pull of a supporting image keeps the copy already on disk.
echo "==> Refreshing the supporting images"
mapfile -t SUPPORT_SERVICES < <(dc config --services 2>/dev/null | grep -vx -e app -e wireguard-helper || true)
if (( ${#SUPPORT_SERVICES[@]} )); then
  dc pull --quiet --ignore-pull-failures "${SUPPORT_SERVICES[@]}" \
    || echo "    warning: could not refresh every supporting image; continuing with the local copies" >&2
fi

echo "==> Preparing database and Redis dependencies"
dc up -d db-primary redis

# Migration 459 tightens DB invariants that an older app cannot honor (SNMP
# community redaction, webhook-secret encryption, audit sanitization, and the
# single trap-delivery path). Stop and gracefully drain the old app before any
# new-image migration begins; a rolling writer overlap would be a credential
# leak, not merely a transient compatibility warning. Nginx may return 502 for
# this short, explicit maintenance window.
echo "==> Stopping and draining the previous application before migration"
dc stop -t 30 app

# mysqld reads mysql/primary.cnf and replica.cnf only when it starts, and the
# containers bind-mount those files, so a deploy that changes one would never
# reach the running server (the same trap as nginx.conf below). With the app
# drained, restart each database whose file changed and wait for it to answer.
# A database that does not come back fails the redeploy before anything is
# migrated.
reload_database_config() {
  local svc file deployed live empty
  for svc in db-primary db-replica; do
    dc config --services 2>/dev/null | grep -qx "$svc" || continue
    dc ps --status running --services 2>/dev/null | grep -qx "$svc" || continue
    file="${svc#db-}.cnf"
    # Settings only: the file's header carries the release version, so hashing
    # the whole file restarted both databases on every release.
    deployed="$(grep -Ev '^[[:space:]]*(#|$)' "$APP_DIR/mysql/$file" 2>/dev/null | sha256sum | cut -d' ' -f1)"
    live="$(dc exec -T "$svc" grep -Ev '^[[:space:]]*(#|$)' "/etc/mysql/conf.d/$file" 2>/dev/null | sha256sum | cut -d' ' -f1)"
    # A file that could not be read hashes like an empty one; never restart on that.
    empty="$(printf '' | sha256sum | cut -d' ' -f1)"
    [[ "$deployed" == "$empty" || "$live" == "$empty" ]] && continue
    if [[ -z "$deployed" || -z "$live" || "$deployed" == "$live" ]]; then
      continue
    fi
    echo "==> mysql/$file changed; restarting $svc to apply it"
    if ! dc restart -t 60 "$svc" >/dev/null 2>&1; then
      echo "error: $svc did not restart with the new mysql/$file." >&2
      return 1
    fi
    for _ in $(seq 1 60); do
      if dc exec -T "$svc" mysqladmin ping -h localhost >/dev/null 2>&1; then
        echo "    $svc is back with the new configuration"
        continue 2
      fi
      sleep 2
    done
    echo "error: $svc did not answer within 2 minutes of restarting with the new mysql/$file." >&2
    echo "       Check: docker compose -f $COMPOSE_FILE --env-file $ENV_FILE logs --tail=50 $svc" >&2
    return 1
  done
}
if ! reload_database_config; then
  echo "       Nothing was migrated. Fix the database, then rerun sudo redeploy." >&2
  exit 1
fi

# A replica whose first start failed (see mysql/replica.cnf) has run ever since
# as an empty server: root has no password, the application database is
# missing, and nothing replicates. It holds no data, so it is rebuilt here from
# the primary. The two tests together identify only that state: a replica that
# was ever set up refuses root without a password. The replica is a standby, so
# a failure here is reported and the redeploy carries on.
rebuild_uninitialised_replica() {
  local container volume
  dc config --services 2>/dev/null | grep -qx db-replica || return 0
  dc ps --status running --services 2>/dev/null | grep -qx db-replica || return 0
  dc exec -T db-replica mysql -u root --protocol=SOCKET -e 'SELECT 1' >/dev/null 2>&1 || return 0
  if dc exec -T db-replica sh -c 'mysql -u root --protocol=SOCKET -N -e "SHOW DATABASES" | grep -qx "$MYSQL_DATABASE"' 2>/dev/null; then
    return 0
  fi
  echo "==> The database replica was never initialised; rebuilding it from the primary"
  container="$(dc ps -q db-replica 2>/dev/null | head -n1)"
  volume="$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/var/lib/mysql"}}{{.Name}}{{end}}{{end}}' "$container" 2>/dev/null)"
  if [[ -z "$volume" ]]; then
    echo "warning: could not find the replica's data volume; left as it is." >&2
    return 0
  fi
  if ! dc rm -sf db-replica >/dev/null 2>&1 || ! docker volume rm "$volume" >/dev/null 2>&1 \
     || ! dc up -d --no-deps db-replica >/dev/null 2>&1; then
    echo "warning: the replica could not be rebuilt; the primary is unaffected." >&2
    return 0
  fi
  for _ in $(seq 1 90); do
    if dc exec -T db-replica sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -u root -h 127.0.0.1 -e "SHOW REPLICA STATUS\G"' 2>/dev/null \
         | grep -q 'Replica_SQL_Running: Yes'; then
      echo "    the replica is following the primary"
      return 0
    fi
    sleep 2
  done
  echo "warning: the replica is still copying the databases, or failed to start replicating." >&2
  echo "         Check: docker compose -f $COMPOSE_FILE --env-file $ENV_FILE logs --tail=50 db-replica" >&2
}
rebuild_uninitialised_replica

# A standby server (docs/standby.md) holds a read-only copy of another server's
# database. The schema and its changes arrive from the main server, so nothing
# here backs up, grants or migrates, and no local replica is started.
STANDBY_MODE=0
if grep -qE '^[[:space:]]*(export[[:space:]]+)?STANDBY_MODE[[:space:]]*=[[:space:]]*"?1"?[[:space:]]*$' "$ENV_FILE" 2>/dev/null; then
  STANDBY_MODE=1
  echo "==> This server is a standby: skipping the backup and the migrations"
fi

# Migrations are forward-only, and nothing used to dump the databases first: a
# migration that failed halfway left the app down with only last night's
# backup, which did not cover isolated tenant databases (OPS-14). Dump every
# database with a pending migration now, into the storage volume; if that
# fails, nothing has changed yet, so the previous app comes back up.
if (( ! STANDBY_MODE )); then
echo "==> Backing up the databases before migrating"
if ! dc run --rm -T -e MIGRATE_ISOLATED_TENANTS=true app node src/scripts/preMigrationBackup.js; then
  echo "error: the pre-migration backup failed, so nothing was migrated. Restarting the previous app." >&2
  dc start app || true
  echo "       Fix the backup (free space in the storage volume, database credentials), then rerun sudo redeploy." >&2
  echo "       To migrate without a backup, set PRE_MIGRATION_BACKUP=0 in .env.prod (and remove it afterwards)." >&2
  exit 1
fi

# Run the NEW image's migrations while no application writer/listener is live.
# `docker compose run` does not publish HTTP/RADIUS/SNMP ports. On failure the
# old app deliberately remains stopped: restarting legacy code against a
# partially tightened schema could reintroduce the secrets the migration just
# removed. Repair or roll forward the migration, then rerun redeploy.
# The disaster-recovery drill restores each backup into a scratch database
# (<database>_drill) to prove the backup can be restored. The app's database
# user owns only its own database, so root grants it that one more. Run on
# every install and redeploy: it is idempotent, and it is how a server
# installed before the drill had a restore test gets it. A failure only means
# the drill reports its restore test as not performed.
if ! dc exec -T db-primary sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql --protocol=TCP -h 127.0.0.1 -uroot -e "GRANT ALL PRIVILEGES ON \`${MYSQL_DATABASE}\\_drill\`.* TO \`${MYSQL_USER}\`@\`%\`"' >/dev/null 2>&1; then
  echo "warning: could not grant the drill's scratch database to the app; the DR drill will skip its restore test." >&2
fi

# A standby server follows this database through the app (the /ws/standby
# link), signing in with the application's own account, so that account needs
# the right to read the change stream (and FLUSH_TABLES, which a consistent
# first copy needs). The stream holds nothing the app cannot already read. A
# failure only means a standby cannot be paired.
if ! dc exec -T db-primary sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql --protocol=TCP -h 127.0.0.1 -uroot -e "GRANT REPLICATION SLAVE, FLUSH_TABLES ON *.* TO \`${MYSQL_USER}\`@\`%\`"' >/dev/null 2>&1; then
  echo "warning: could not grant the change stream to the app; a standby server cannot be paired." >&2
fi

echo "==> Running database migrations before application startup"
if ! dc run --rm -T -e MIGRATE_ISOLATED_TENANTS=true app node src/scripts/migrate.js; then
  echo "error: database migration failed; the previous app remains stopped for data safety." >&2
  echo "       Fix or roll forward the migration, then rerun sudo redeploy." >&2
  exit 1
fi

fi  # not a standby

echo "==> Starting containers"
if (( STANDBY_MODE )); then
  # The standby is itself the copy; it runs no replica of its own.
  dc up -d --scale db-replica=0 --scale genieacs=0 --scale genieacs-db=0
else
  dc up -d
fi

# The bundled nginx bind-mounts the single file nginx/nginx.conf. A deploy
# replaces that file (a new inode), but a running container keeps reading the
# old one, and `dc up -d` does not recreate a container whose Compose
# definition did not change, so a config change would never reach nginx.
# When the live file differs from the deployed one, test the new file in a
# throwaway container and restart nginx; a config that fails the test leaves
# the running nginx untouched. Host-nginx installs have no nginx service here.
reload_bundled_nginx() {
  dc config --services 2>/dev/null | grep -qx nginx || return 0
  local deployed live
  deployed="$(sha256sum "$APP_DIR/nginx/nginx.conf" 2>/dev/null | cut -d' ' -f1)"
  live="$(dc exec -T nginx sha256sum /etc/nginx/nginx.conf 2>/dev/null | cut -d' ' -f1)"
  if [[ -z "$deployed" || -z "$live" || "$deployed" == "$live" ]]; then
    return 0
  fi
  echo "==> nginx.conf changed; testing it before restarting nginx"
  if ! dc run --rm --no-deps -T --entrypoint nginx nginx -t >/dev/null 2>&1; then
    echo "warning: the new nginx.conf fails nginx -t; nginx keeps its running config." >&2
    echo "         Check with: docker compose -f $COMPOSE_FILE --env-file $ENV_FILE run --rm --no-deps --entrypoint nginx nginx -t" >&2
    return 0
  fi
  if dc restart -t 10 nginx >/dev/null 2>&1; then
    echo "    nginx restarted with the new config"
  else
    echo "warning: nginx did not restart; run: docker compose -f $COMPOSE_FILE --env-file $ENV_FILE restart nginx" >&2
  fi
}
reload_bundled_nginx

# Require the actual readiness endpoint, not merely a running Node process.
# This catches a booting/crash-looping image, an unavailable dependency, and a
# schema readiness failure before the deploy is reported as successful.
echo "==> Waiting for the app readiness probe"
for _i in $(seq 1 30); do
  if dc exec -T app node -e \
    "fetch('http://127.0.0.1:3000/health/ready').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))" \
    >/dev/null 2>&1; then
    break
  fi
  sleep 2
done
if ! dc exec -T app node -e \
  "fetch('http://127.0.0.1:3000/health/ready').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))" \
  >/dev/null 2>&1; then
  echo "error: the app readiness probe is still failing 60s after start." >&2
  echo "       Inspect with: docker compose -f $COMPOSE_FILE --env-file $ENV_FILE logs --tail=100 app" >&2
  echo "       Roll back with: sudo redeploy <previous-commit-sha>" >&2
  exit 1
fi

echo "==> App container Node version"
dc exec app node -v

# Reclaim superseded images. `docker image prune` is NOT enough here: it removes
# only DANGLING (untagged) images, and every image this script pulls carries a
# unique :<sha> tag, so nothing is ever dangling and a plain prune is inert. The
# retained set would otherwise grow by one image per deploy forever — which is
# what makes dockerd/containerd hold ever more resident metadata, and why the
# interval between "the box got stuck" kept shrinking.
#
# Keep the newest KEEP_IMAGES tagged builds (rollback targets) and drop the rest.
# Never touch :latest, and never use `prune -a`, which would evict the very
# images a rollback needs.
echo "==> Reclaiming superseded images (keeping $KEEP_IMAGES)"
docker images --filter "reference=${REGISTRY_IMAGE}" --format '{{.CreatedAt}}\t{{.Repository}}:{{.Tag}}' 2>/dev/null \
  | sort -r \
  | cut -f2 \
  | grep -v ':latest$' \
  | grep -vF ":${TAG}" \
  | tail -n "+${KEEP_IMAGES}" \
  | while read -r old; do
      docker rmi "$old" >/dev/null 2>&1 && echo "    removed $old" || true
    done
# Dangling layers can still appear (e.g. an interrupted pull), so this stays.
docker image prune -f >/dev/null 2>&1 || true

echo "==> Redeploy complete @ $(git -C "$APP_DIR" rev-parse --short HEAD) (image $TAG)"

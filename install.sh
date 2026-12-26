#!/usr/bin/env bash
# =============================================================================
# VigaBSS 0.1.0-alpha.98 — One-line Installer
# =============================================================================
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/vothalvino/vigabss/main/install.sh | bash
#
# With options (pass as environment variables before piping):
#   curl -fsSL .../install.sh | DOMAIN=isp.example.com EMAIL=admin@example.com bash
#
# Full variable reference:
#   DOMAIN              Public domain name (e.g. isp.example.com)
#   EMAIL               Administrator login + Let's Encrypt contact
#   ORG_NAME            Your organization's name (prompted on a fresh install)
#   ORG_COUNTRY         MX or GLOBAL (chosen from a list on a fresh install)
#   INSTALL_DIR         Target install directory (default: /opt/vigabss)
#   SKIP_TLS            Set to 1 to use a self-signed cert instead of Let's Encrypt
#   DB_PASSWORD         MySQL app user password     (auto-generated if omitted)
#   DB_ROOT_PASSWORD    MySQL root password          (auto-generated if omitted)
#   MYSQL_REPL_PASSWORD MySQL replication password   (auto-generated if omitted)
#   REDIS_PASSWORD      Redis password               (auto-generated if omitted)
#   GENIEACS_DB_PASSWORD  Router-management database (auto-generated if omitted)
#   JWT_SECRET          JWT signing secret           (auto-generated if omitted)
#   ENCRYPTION_KEY      AES-256 key for at-rest secrets (auto-generated if omitted)
#   WG_LISTEN_PORT      NAS WireGuard UDP port (random high port if omitted)
#   WG_CLIENT_LISTEN_PORT User WireGuard UDP port (random high port if omitted)
#   ADMIN_IP_ALLOWLIST  Optional install-wide admin IPv4/CIDR override
#   STANDBY             Set to 1 to install this server as a STANDBY of another
#                       one (docs/standby.md). The installer asks for the
#                       one-time pairing code from Administration → Standby
#                       servers on the main server. Only on a new server.
#   STANDBY_CODE        The pairing code, to skip that question. Prefer the
#                       question: a command line can be read by other accounts.
#   VIGABSS_CHANNEL     alpha (default): the newest v* release of any kind;
#                       beta: betas and official releases; stable: official
#                       releases only; main: the
#                       head of main. Recorded in .env.prod for redeploy.
#   INSTALL_DEPS_ONLY   Set to 1 to install only what the host needs (curl, Git,
#                       OpenSSL, Docker, Docker Compose v2) and stop: nothing is
#                       downloaded, configured or started. Used to prepare a
#                       host, and by CI to check each supported Ubuntu release.
#
# Supported hosts: Ubuntu 24.04 LTS and 26.04 LTS (both are installed and
# started in CI on every change). Other Debian-based systems usually work.
#
# =============================================================================

set -euo pipefail

# Everything below is one { … } block, closed on the last line. Run as
# `curl … | bash`, bash reads the script from the pipe a piece at a time, and
# any command that reads its own input (docker compose run and exec do, even
# with -T) takes the rest of the script with it: the installer then stopped
# without an error partway through, before the organization was created and
# before the first password was shown. A block is read to its end before any of
# it runs, and from then on nothing reads the pipe. A download cut short is a
# syntax error instead of half an install.
# >>> piped-run guard
{
exec </dev/null
# <<< piped-run guard
# A failing command under errexit used to end the run with no output at all
# (SUP-01). Name the line and command that stopped it.
trap 'echo "install.sh: stopped at line $LINENO: $BASH_COMMAND" >&2' ERR

# Files the installer checks out must not be writable by everyone: MySQL
# ignores a world-writable config file, so under a permissive umask (some
# hosts give root 000) mysql/primary.cnf was silently skipped and the first
# migration failed on binary logging. Secret files set their own tighter mask.
umask 022

REPO_URL="https://github.com/vothalvino/vigabss.git"
VIGABSS_VERSION="0.1.0-alpha.98"

normalize_install_dir() {
  local dir="$1"

  if [[ "$dir" != /* ]]; then
    echo "error: INSTALL_DIR must be an absolute path (received: $dir)." >&2
    return 1
  fi
  while [[ "$dir" != "/" && "$dir" == */ ]]; do
    dir="${dir%/}"
  done
  if [[ "$dir" == "/" ]]; then
    echo "error: INSTALL_DIR=/ is unsafe; choose a dedicated directory such as /opt/vigabss." >&2
    return 1
  fi
  if [[ "$dir" == *"//"* || "$dir" == *"/./"* || "$dir" == *"/../"* \
        || "$dir" == */. || "$dir" == */.. ]]; then
    echo "error: INSTALL_DIR must not contain empty, '.' or '..' path components (received: $dir)." >&2
    return 1
  fi
  # Management wrappers embed this path into generated shell commands and
  # systemd directives. Explicitly reject whitespace and shell metacharacters
  # instead of producing a wrapper that splits or executes unintended text.
  if [[ ! "$dir" =~ ^/[A-Za-z0-9._/-]+$ ]]; then
    echo "error: INSTALL_DIR may contain only ASCII letters, numbers, '/', '.', '_' and '-' (received: $dir)." >&2
    return 1
  fi

  printf '%s' "$dir"
}

# An explicit INSTALL_DIR always wins; otherwise the standard path is used.
select_install_dir() {
  local requested="$1" standard="$2"
  normalize_install_dir "${requested:-$standard}"
}

if ! INSTALL_DIR="$(select_install_dir "${INSTALL_DIR:-}" /opt/vigabss)"; then
  exit 1
fi
ENV_FILE="$INSTALL_DIR/.env.prod"

# ── Colour helpers ─────────────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
BLUE='\033[0;34m'; BOLD='\033[1m'; RESET='\033[0m'

log()  { echo -e "${GREEN}[✓]${RESET} $*"; }
info() { echo -e "${BLUE}[i]${RESET} $*"; }
warn() { echo -e "${YELLOW}[!]${RESET} $*"; }
die()  { echo -e "${RED}[✗]${RESET} $*" >&2; exit 1; }

# Print "program (address:port)" for whatever listens on a TCP port and is not
# Docker, or nothing. With a second argument, a program that listens on a
# loopback address only is left out.
web_port_holder() {
  local port="$1" skip_loopback="${2:-}"
  command -v ss >/dev/null 2>&1 || return 0
  ss -Htlnp 2>/dev/null | awk -v port="$port" -v skip="$skip_loopback" '
    $4 !~ (":" port "$") || /docker-proxy/ { next }
    skip != "" && ($4 ~ /^127\./ || $4 ~ /^\[::1\]/) { next }
    {
      name = "unknown program"
      if (match($0, /\(\("[^"]+"/)) name = substr($0, RSTART + 3, RLENGTH - 4)
      print name " (" $4 ")"
      exit
    }' || true
}

# The containers did not start. Docker's own message for a taken port ("failed
# to bind host port") does not say what holds it, so say it here.
containers_failed() {
  local port holder
  if [[ "${USE_HOST_NGINX:-0}" != "1" ]]; then
    for port in 443 80; do
      holder="$(web_port_holder "$port")"
      [[ -n "$holder" ]] || continue
      die "VigaBSS needs port ${port}, but another program on this server is using it: ${holder}
  Stop that program or move it to another port, then run the installer again:
  it continues from here."
    done
  fi
  die "The containers did not start (the reason is above).
  Check with: $COMPOSE ps -a"
}

# Host nginx loads its TLS key while `nginx -t` parses the candidate config.
# On a fresh install those files do not exist until the later ACME/self-signed
# phase, so create a one-day bootstrap pair first. Never overwrite half of an
# existing pair: that may be the only recoverable production certificate/key.
HOST_NGINX_BOOTSTRAP_CREATED=0
ensure_host_nginx_bootstrap_certificate() {
  local cert_dir="$1" cert_domain="$2"
  local fullchain="$cert_dir/fullchain.pem" privkey="$cert_dir/privkey.pem"

  if [[ -s "$fullchain" && -s "$privkey" ]]; then
    return 0
  fi
  if [[ -e "$fullchain" || -L "$fullchain" || -e "$privkey" || -L "$privkey" ]]; then
    echo "Host-nginx TLS files are incomplete in $cert_dir; refusing to overwrite the surviving certificate or key." >&2
    return 1
  fi

  mkdir -p "$cert_dir"
  if ! openssl req -x509 -nodes -newkey rsa:2048 -days 1 \
      -keyout "$privkey" \
      -out "$fullchain" \
      -subj "/CN=${cert_domain}" 2>/dev/null; then
    rm -f -- "$fullchain" "$privkey"
    echo "Could not create the temporary host-nginx TLS certificate in $cert_dir." >&2
    return 1
  fi
  chmod 644 "$fullchain"
  chmod 640 "$privkey"
  HOST_NGINX_BOOTSTRAP_CREATED=1
  log "Temporary host-nginx TLS certificate created for configuration validation."
}

# ── Root / sudo check ──────────────────────────────────────────────────────────
if [[ "$EUID" -ne 0 ]]; then
  die "This installer must be run as root (or with sudo).
  Re-run:  sudo bash $0"
fi

# ── Persistent-session warning ────────────────────────────────────────────────
# Installation takes several minutes and involves long-running Docker builds.
# If the SSH connection drops mid-install the process will be killed before
# nginx or the database are fully configured.  Abort here if the user is not
# already inside a screen / tmux session, and advise them to use one.
if [[ -z "${STY:-}" && -z "${TMUX:-}" ]]; then
  warn "You do not appear to be running inside a persistent terminal session"
  warn "(screen or tmux).  If your SSH connection drops during the install"
  warn "the process will be killed before it completes."
  warn ""
  warn "It is strongly recommended to run the installer inside screen or tmux:"
  warn "  screen -S vigabss"
  warn "  # or"
  warn "  tmux new -s vigabss"
  warn ""
  warn "Press Ctrl-C within 15 seconds to abort, or wait to continue anyway..."
  sleep 15 || true
fi

# ── OS detection ──────────────────────────────────────────────────────────────
if [[ -f /etc/os-release ]]; then
  # shellcheck source=/dev/null
  source /etc/os-release
  OS_ID="${ID:-unknown}"
  OS_LIKE="${ID_LIKE:-}"
else
  OS_ID="unknown"
  OS_LIKE=""
fi

is_debian_based() {
  [[ "$OS_ID" == "ubuntu" || "$OS_ID" == "debian" || "$OS_LIKE" == *"debian"* || "$OS_LIKE" == *"ubuntu"* ]]
}

if ! is_debian_based; then
  warn "This installer is optimised for Ubuntu/Debian."
  warn "Detected OS: ${OS_ID}. Continuing, but apt-based auto-install will be skipped."
fi

# ── apt helper ────────────────────────────────────────────────────────────────
_apt_updated=0
apt_install() {
  if ! is_debian_based; then
    die "Cannot auto-install '$*' — not a Debian/Ubuntu system. Please install manually and re-run."
  fi
  if [[ "$_apt_updated" -eq 0 ]]; then
    info "Running apt-get update..."
    apt-get update -qq
    _apt_updated=1
  fi
  info "Installing: $*"
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@"
}

# ── Auto-install curl (needed by Docker setup script) ─────────────────────────
if ! command -v curl >/dev/null 2>&1; then
  apt_install curl ca-certificates
  log "curl installed."
fi

# ── Auto-install git ──────────────────────────────────────────────────────────
if ! command -v git >/dev/null 2>&1; then
  apt_install git
  log "git installed."
fi

# ── Auto-install openssl ──────────────────────────────────────────────────────
if ! command -v openssl >/dev/null 2>&1; then
  apt_install openssl
  log "openssl installed."
fi

# ── Auto-install Docker CE ────────────────────────────────────────────────────
install_docker() {
  info "Docker not found — installing Docker CE from the official repository..."

  # Remove any old conflicting packages shipped by the distro
  for pkg in docker.io docker-doc docker-compose docker-compose-v2 podman-docker containerd runc; do
    apt-get remove -y "$pkg" >/dev/null 2>&1 || true
  done

  if [[ "$_apt_updated" -eq 0 ]]; then
    apt-get update -qq
    _apt_updated=1
  fi

  # Install dependencies for the apt HTTPS transport and GPG
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq \
    ca-certificates curl gnupg lsb-release

  # Add Docker's official GPG key
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/${OS_ID}/gpg" \
    | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  chmod a+r /etc/apt/keyrings/docker.gpg

  # Add the stable Docker apt repository
  echo \
    "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] \
https://download.docker.com/linux/${OS_ID} \
$(lsb_release -cs) stable" \
    > /etc/apt/sources.list.d/docker.list

  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq \
    docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

  log "Docker CE and Docker Compose plugin installed."
}

if ! command -v docker >/dev/null 2>&1; then
  if is_debian_based; then
    install_docker
  else
    die "Docker is not installed and auto-install is only supported on Ubuntu/Debian.
  Install: https://docs.docker.com/get-docker/"
  fi
fi

# ── Ensure Docker daemon is running ──────────────────────────────────────────
# Not in deps-only mode: that mode installs packages and stops, and it also
# runs where no service manager exists (a container in CI).
if [[ "${INSTALL_DEPS_ONLY:-0}" != "1" ]] && ! docker info >/dev/null 2>&1; then
  info "Docker daemon is not running — starting it now..."
  systemctl enable docker --now
  # Wait up to 30 s for the socket to become available
  for _i in $(seq 1 30); do
    docker info >/dev/null 2>&1 && break
    sleep 1
  done
  docker info >/dev/null 2>&1 || die "Docker daemon failed to start.
  Check: sudo systemctl status docker"
  log "Docker daemon started."
fi

# ── Ensure Docker Compose v2 plugin is available ─────────────────────────────
if ! docker compose version >/dev/null 2>&1; then
  if is_debian_based; then
    info "Docker Compose v2 not found — installing it..."
    # Docker's official apt repository calls the package
    # `docker-compose-plugin`; Ubuntu's own repository calls the same Compose
    # v2 CLI `docker-compose-v2` (including Noble 24.04 and Resolute 26.04).
    # A host with distro Docker already installed may have only the latter
    # available, so choose the package the configured repositories actually
    # provide instead of assuming Docker's repository is present.
    if [[ "$_apt_updated" -eq 0 ]]; then
      apt-get update -qq
      _apt_updated=1
    fi
    if apt-cache show docker-compose-plugin >/dev/null 2>&1; then
      apt_install docker-compose-plugin
    elif apt-cache show docker-compose-v2 >/dev/null 2>&1; then
      apt_install docker-compose-v2
    else
      die "Docker Compose v2 is unavailable from this host's configured repositories.
  Install it from: https://docs.docker.com/compose/install/"
    fi
    docker compose version >/dev/null 2>&1 || die "Docker Compose v2 was installed but is not usable."
    log "Docker Compose v2 installed."
  else
    die "Docker Compose v2 is not installed.
  Install: https://docs.docker.com/compose/install/"
  fi
fi

if [[ "${INSTALL_DEPS_ONLY:-0}" == "1" ]]; then
  log "Host dependencies are installed: $(docker --version), $(docker compose version)."
  log "INSTALL_DEPS_ONLY=1: stopping here. Nothing was downloaded, configured or started."
  exit 0
fi

# ── Questions ────────────────────────────────────────────────────────────────
# The installer asks on the terminal, not on stdin: stdin is the script itself
# when it is run as `curl … | bash`. VIGABSS_PROMPT_INPUT names another source
# of answers, one per line, for tests. It is opened once and only when a
# question is actually asked, so a run with every value supplied needs no
# terminal at all.
# >>> prompts
PROMPT_INPUT="${VIGABSS_PROMPT_INPUT:-/dev/tty}"
PROMPT_OPEN=0
prompt_open() {
  [[ "$PROMPT_OPEN" == "1" ]] && return
  if ! exec 3<"$PROMPT_INPUT"; then
    die "The installer has a question to ask but no terminal to ask it on.
  Run it from a terminal, or pass the values up front, for example:
    curl -fsSL <installer url> | DOMAIN=isp.example.com EMAIL=you@example.com ORG_NAME='My ISP' ORG_COUNTRY=MX bash"
  fi
  PROMPT_OPEN=1
}

# Prompt helper: skips the prompt when the variable is already set (env or
# previous prompt) so the installer is fully non-interactive when all variables
# are supplied upfront.
prompt() {
  local var="$1" msg="$2" default="${3:-}" val=""
  if [[ -n "${!var:-}" ]]; then return; fi
  prompt_open
  if [[ -n "$default" ]]; then
    read -u 3 -rp "$(echo -e "${BOLD}${msg}${RESET} [${default}]: ")" val || true
    printf -v "$var" '%s' "${val:-${default}}"
  else
    while [[ -z "$val" ]]; do
      read -u 3 -rp "$(echo -e "${BOLD}${msg}${RESET}: ")" val \
        || die "No answer was given for: ${msg}"
    done
    printf -v "$var" '%s' "$val"
  fi
}

# Where the ISP operates, chosen from a list instead of typed as a code:
# Mexico turns on the SAT and CRT compliance features; Global is every other
# country. ORG_COUNTRY set up front skips the question: MX, GLOBAL, or (as
# before) any two-letter country code, which is treated as Global.
choose_country() {
  local answer=""
  if [[ -n "${ORG_COUNTRY:-}" ]]; then
    case "${ORG_COUNTRY^^}" in
      MX|MEXICO) ORG_COUNTRY="MX" ;;
      GLOBAL) ORG_COUNTRY="GLOBAL" ;;
    esac
    return
  fi
  prompt_open
  echo -e "${BOLD}Where does this ISP operate?${RESET}"
  echo "  1) Mexico  (turns on SAT and CRT compliance)"
  echo "  2) Global  (any other country)"
  while true; do
    read -u 3 -rp "$(echo -e "${BOLD}Choose 1 or 2${RESET} [1]: ")" answer \
      || die "No answer was given for where the ISP operates."
    case "${answer:-1}" in
      1|[Mm][Xx]|[Mm]exico) ORG_COUNTRY="MX"; return ;;
      2|[Gg]lobal|GLOBAL) ORG_COUNTRY="GLOBAL"; return ;;
      *) echo "Type 1 for Mexico or 2 for Global." ;;
    esac
  done
}
# <<< prompts

# Ask Compose to parse the env file so retries use the exact same rules as
# `docker compose up`: quotes, whitespace, comments and interpolation are all
# handled correctly. Compose 2.27.2 added `config --environment`; older Noble
# images get a compatibility path for the installer's own canonical KEY=value
# format and a precise failure for richer syntax. The target key is unset in the
# helper subprocess so a caller-supplied value cannot override the saved one.
get_env_value() {
  local file="$1" key="$2" compose_help rendered line regex value="" found=0
  compose_help="$(docker compose config --help 2>/dev/null || true)"
  if [[ "$compose_help" == *"--environment"* ]]; then
    if ! rendered="$(
      unset "$key"
      printf 'services:\n  env-reader:\n    image: scratch\n    environment:\n      VIGABSS_ENV_VALUE: ${%s}\n' "$key" \
        | docker compose --project-name vigabss-env-reader --env-file "$file" -f - \
            config --environment 2>/dev/null
    )"; then
      return 2
    fi
    while IFS= read -r line || [[ -n "$line" ]]; do
      case "$line" in
        "${key}="*)
          value="${line#*=}"
          # `config --environment` represents an embedded newline as a
          # multi-line single-quoted value. Secrets and installer control
          # values must be single-line; taking only this first physical line
          # would silently change the value used by Compose.
          if [[ "$value" == \'* && "$value" != *\' ]]; then
            return 4
          fi
          found=1
          ;;
      esac
    done <<< "$rendered"
  else
    # Compose <2.27.2 cannot expose its parsed interpolation environment. Files
    # generated by this installer are deliberately simple and remain retryable;
    # a customized rich-syntax file must be handled by a newer Compose rather
    # than guessed at and potentially rotating the wrong credential.
    regex="^[[:space:]]*(export[[:space:]]+)?${key}[[:space:]]*[:=]"
    while IFS= read -r line || [[ -n "$line" ]]; do
      case "$line" in
        "${key}="*)
          value="${line#*=}"
          # Raw `$`, quotes or whitespace can change meaning under Compose
          # parsing; only the installer's unambiguous form is safe here.
          if [[ "$value" == *'$'* || "$value" == *'"'* || "$value" == *"'"* \
                || "$value" =~ [[:space:]] ]]; then
            return 3
          fi
          found=1
          ;;
        *)
          # Reject even an overridden rich-syntax occurrence. Guessing which
          # duplicate assignment wins would be riskier than requiring upgrade.
          if [[ "$line" =~ $regex ]]; then
            return 3
          fi
          ;;
      esac
    done < "$file"
  fi
  [[ "$found" -eq 1 ]] || return 1
  printf '%s' "$value"
}

normalize_boolean_value() {
  local value="${1,,}"
  case "$value" in
    1|true|yes|on)  printf '1' ;;
    0|false|no|off) printf '0' ;;
    *) return 1 ;;
  esac
}

# Atomically append an authoritative final assignment for one key. Compose uses
# the last occurrence, so this preserves even multiline/quoted operator syntax
# byte-for-byte instead of trying to rewrite it. A non-empty fourth argument
# requests a backup; both backup and temporary names use the repository's
# ignored `.env.prod.bak-*` convention. The value is emitted only by Bash's
# printf builtin and never appears in another process's argv.
set_env_value() {
  local file="$1" key="$2" value="$3" backup_tag="${4:-}" line temp backup
  local -a lines=()
  while IFS= read -r line || [[ -n "$line" ]]; do
    lines+=("$line")
  done < "$file"
  lines+=("${key}=${value}")

  temp="$(mktemp "${file}.bak-tmp-XXXXXX")" || die "Cannot create a secure temporary env file beside ${file}."
  chmod 600 "$temp"
  if ! {
    for line in "${lines[@]}"; do
      printf '%s\n' "$line"
    done
  } > "$temp"; then
    rm -f -- "$temp"
    die "Cannot write the repaired environment file; the original is unchanged."
  fi

  ENV_UPDATE_BACKUP=""
  if [[ -n "$backup_tag" ]]; then
    backup="${file}.bak-${backup_tag}-$(date -u '+%Y%m%dT%H%M%SZ')-$$"
    if ! cp -p -- "$file" "$backup"; then
      rm -f -- "$temp"
      die "Cannot back up ${file}; refusing to modify it."
    fi
    chmod 600 "$backup"
    ENV_UPDATE_BACKUP="$backup"
  fi
  if ! mv -f -- "$temp" "$file"; then
    rm -f -- "$temp"
    die "Cannot atomically install the updated env file; the original remains available."
  fi
}

# Drop every single-line KEY=... assignment from an env file (atomic). Returns
# 1, changing nothing, if a quoted value might span lines.
remove_env_key() {
  local file="$1" key="$2" line temp
  local -a lines=()
  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$line" == "${key}="* ]]; then
      [[ "${line#*=}" == *[\"\']* ]] && return 1
      continue
    fi
    lines+=("$line")
  done < "$file"
  temp="$(mktemp "${file}.bak-tmp-XXXXXX")" || return 1
  chmod 600 "$temp"
  if ! printf '%s\n' "${lines[@]}" > "$temp" || ! mv -f -- "$temp" "$file"; then
    rm -f -- "$temp"
    return 1
  fi
}

reuse_env_value() {
  local variable="$1" key="$2" existing status=0
  existing="$(get_env_value "$ENV_FILE" "$key")" || status=$?
  if [[ "$status" -eq 3 ]]; then
    die "Existing $ENV_FILE uses rich Compose syntax for ${key}, but this host's
  Docker Compose is older than 2.27.2. Upgrade the Compose plugin, then rerun;
  refusing to guess at a production credential."
  fi
  [[ "$status" -eq 0 && -n "$existing" ]] || die "Existing $ENV_FILE has no readable ${key} value.
  Refusing to regenerate production credentials over persistent data. Restore
  the missing value from backup. Docker Compose must also be able to parse the
  file; quoted values, whitespace, comments and interpolation are supported."
  if [[ -n "${!variable:-}" && "${!variable}" != "$existing" ]]; then
    warn "Ignoring the supplied ${variable}: an existing install keeps its saved ${key}."
  fi
  printf -v "$variable" '%s' "$existing"
}

plan_initial_bootstrap() {
  local state="$1" database_was_pristine="$2"
  RUN_INITIAL_SEED=0
  SHOW_INITIAL_ADMIN=0
  case "$state" in
    pending)  RUN_INITIAL_SEED=1; SHOW_INITIAL_ADMIN=1 ;;
    seeded)   SHOW_INITIAL_ADMIN=1 ;;
    complete) ;;
    "")
      if [[ "$database_was_pristine" == "1" ]]; then
        RUN_INITIAL_SEED=1
        SHOW_INITIAL_ADMIN=1
      fi
      ;;
  esac
}

# Exactly 32 random bytes encoded as 64 hexadecimal characters. The previous
# base64 pipeline started with only 64 characters and then deleted '/' and '+',
# so roughly 87% of generated JWT secrets were shorter than the required 64 and
# made the production process exit immediately.
gen_secret() { openssl rand -hex 32; }
INSECURE_DEFAULT_JWT_SECRET='change-me-in-production-this-default-jwt-secret-is-not-secure!!!'

# gen_pass: 24 bytes → base64 → strip non-alphanumeric → ~32 printable chars.
# Used for MySQL and Redis passwords where shell-safe characters matter.
gen_pass()   { openssl rand -base64 24 | tr -d '\n/+='; }

# Fresh installs do not advertise the repository's conventional WireGuard
# ports. These values are not secrets (WireGuard is cryptographically silent to
# unauthenticated packets), but random high ports reduce routine scan noise.
gen_udp_port() {
  local hex
  hex="$(openssl rand -hex 2)"
  echo $((20000 + (16#$hex % 40000)))
}

# ── Banner ─────────────────────────────────────────────────────────────────────
echo ""
echo -e "${BLUE}${BOLD}"
echo "  VigaBSS  v${VIGABSS_VERSION}"
echo -e "${RESET}"
echo "  Open-source ISP Management Software"
echo ""

log "All prerequisites satisfied."

# ── Collect required configuration ────────────────────────────────────────────
echo ""
echo -e "${BOLD}── Configuration ─────────────────────────────────────────────────────${RESET}"
echo ""

# A rerun must converge on the credentials already paired with the persistent
# MySQL volume. Load them before prompting or generating anything. This also
# preserves every operator-added setting because the env file is left intact.
REUSE_EXISTING_ENV=0
ENV_UPDATE_BACKUP=""
SAVED_BOOTSTRAP_STATE=""
SAVED_HOST_NGINX=""
HOST_NGINX_TOPOLOGY_PERSISTED=0

# Losing .env.prod does not make an initialized MySQL volume fresh: the official
# image ignores new initialization passwords once its data directory exists.
# Refuse to invent credentials when an actual database volume/container says
# this is a recovery operation. A checkout by itself is recoverable: the first
# run may have been interrupted between `git clone` and env creation.
_INSTALL_BASENAME="${INSTALL_DIR%/}"
_INSTALL_BASENAME="${_INSTALL_BASENAME##*/}"
_COMPOSE_PROJECT_GUESS="${COMPOSE_PROJECT_NAME:-${_INSTALL_BASENAME:-vigabss}}"
_COMPOSE_PROJECT_GUESS="${_COMPOSE_PROJECT_GUESS,,}"
_COMPOSE_PROJECT_GUESS="${_COMPOSE_PROJECT_GUESS//[^a-z0-9_-]/}"
while [[ "$_COMPOSE_PROJECT_GUESS" == [-_]* ]]; do
  _COMPOSE_PROJECT_GUESS="${_COMPOSE_PROJECT_GUESS:1}"
done
_COMPOSE_PROJECT_GUESS="${_COMPOSE_PROJECT_GUESS:-vigabss}"
_DB_VOLUME_GUESS="${_COMPOSE_PROJECT_GUESS}_db_primary_data"
_DB_CONTAINER_IDS="$(docker ps -aq \
  --filter "label=com.docker.compose.project.working_dir=$INSTALL_DIR" \
  --filter "label=com.docker.compose.service=db-primary")"
if [[ ! -f "$ENV_FILE" ]] && {
    docker volume inspect "$_DB_VOLUME_GUESS" >/dev/null 2>&1 || [[ -n "$_DB_CONTAINER_IDS" ]]
  }; then
  die "Existing VigaBSS database state was found, but $ENV_FILE is missing.
  Refusing to generate new database/encryption credentials over persistent data.
  Restore .env.prod from backup (including any .env.prod.bak-* file).
  Only remove the old install/volume after confirming it contains no needed data."
fi

if [[ -f "$ENV_FILE" ]]; then
  REUSE_EXISTING_ENV=1
  chmod 600 "$ENV_FILE"
  info "Existing production configuration found at $ENV_FILE — reusing it."
  reuse_env_value DOMAIN DOMAIN
  reuse_env_value EMAIL CERTBOT_EMAIL
  reuse_env_value DB_PASSWORD DB_PASSWORD
  reuse_env_value DB_ROOT_PASSWORD DB_ROOT_PASSWORD
  reuse_env_value MYSQL_REPL_PASSWORD MYSQL_REPL_PASSWORD
  reuse_env_value REDIS_PASSWORD REDIS_PASSWORD
  reuse_env_value JWT_SECRET JWT_SECRET
  reuse_env_value ENCRYPTION_KEY ENCRYPTION_KEY

  # Omitted means the application's safe HS256 default. An explicitly different
  # algorithm is rejected by the runtime and must not survive installer checks.
  _JWT_ALGORITHM_STATUS=0
  _SAVED_JWT_ALGORITHM="$(get_env_value "$ENV_FILE" JWT_ALGORITHM)" || _JWT_ALGORITHM_STATUS=$?
  if [[ "$_JWT_ALGORITHM_STATUS" -eq 0 && -n "$_SAVED_JWT_ALGORITHM" \
        && "$_SAVED_JWT_ALGORITHM" != "HS256" ]]; then
    die "Existing $ENV_FILE sets JWT_ALGORITHM=${_SAVED_JWT_ALGORITHM}; production requires HS256."
  elif [[ "$_JWT_ALGORITHM_STATUS" -ge 2 ]]; then
    die "Docker Compose could not safely resolve JWT_ALGORITHM from $ENV_FILE.
  Upgrade Compose to 2.27.2 or newer if the file uses quotes/interpolation."
  fi

  _BOOTSTRAP_STATE_STATUS=0
  SAVED_BOOTSTRAP_STATE="$(get_env_value "$ENV_FILE" VIGABSS_BOOTSTRAP_STATE)" \
    || _BOOTSTRAP_STATE_STATUS=$?
  if [[ "$_BOOTSTRAP_STATE_STATUS" -eq 0 ]]; then
    case "$SAVED_BOOTSTRAP_STATE" in
      pending|seeded|complete) ;;
      *) die "Existing $ENV_FILE has an invalid VIGABSS_BOOTSTRAP_STATE value." ;;
    esac
  elif [[ "$_BOOTSTRAP_STATE_STATUS" -ge 2 ]]; then
    die "Docker Compose could not safely resolve VIGABSS_BOOTSTRAP_STATE from $ENV_FILE.
  Upgrade Compose to 2.27.2 or newer if the file uses quotes/interpolation."
  fi

  # Topology is persistent state just like the database credentials. Read it
  # before SKIP_TLS and port-ownership heuristics so a rerun cannot silently
  # switch an established host-nginx install back to the Docker proxy (or vice
  # versa).
  _HOST_NGINX_STATE_STATUS=0
  _SAVED_HOST_NGINX_RAW="$(get_env_value "$ENV_FILE" VIGABSS_HOST_NGINX)" \
    || _HOST_NGINX_STATE_STATUS=$?
  if [[ "$_HOST_NGINX_STATE_STATUS" -eq 0 ]]; then
    SAVED_HOST_NGINX="$(normalize_boolean_value "$_SAVED_HOST_NGINX_RAW")" \
      || die "Existing $ENV_FILE has an invalid VIGABSS_HOST_NGINX value. Use 1 or 0."
    HOST_NGINX_TOPOLOGY_PERSISTED=1
  elif [[ "$_HOST_NGINX_STATE_STATUS" -ge 2 ]]; then
    die "Docker Compose could not safely resolve VIGABSS_HOST_NGINX from $ENV_FILE.
  Upgrade Compose to 2.27.2 or newer if the file uses quotes/interpolation."
  fi

  # Versions of install.sh before this fix generated a 64-character base64
  # string and then deleted '/' and '+'. Most results were therefore too short
  # for the current production validator. The runtime also rejects its exact
  # public development default. Repairing either unusable value may expire
  # sessions from an older permissive build, but DB_PASSWORD and ENCRYPTION_KEY
  # remain byte-for-byte unchanged and the original env file is backed up.
  if [[ "${#JWT_SECRET}" -ne 64 || "$JWT_SECRET" == "$INSECURE_DEFAULT_JWT_SECRET" ]]; then
    warn "The saved JWT_SECRET cannot be used by the production runtime."
    JWT_SECRET="$(gen_secret)"
    set_env_value "$ENV_FILE" JWT_SECRET "$JWT_SECRET" before-jwt-repair
    log "Repaired the invalid legacy JWT_SECRET without rotating other credentials."
    info "Original environment backed up at $ENV_UPDATE_BACKUP"
  fi
else
  SAVED_BOOTSTRAP_STATE="pending"
fi

# A standby needs a name of its own. Asking for "the domain" there gets the
# installation's name, which belongs to the main server.
STANDBY_ASKED=0
if [[ -n "${STANDBY_CODE:-}" || "${STANDBY:-0}" == "1" \
      || "$(get_env_value "$ENV_FILE" STANDBY_MODE 2>/dev/null || true)" == "1" ]]; then
  STANDBY_ASKED=1
fi
if [[ "$STANDBY_ASKED" == "1" ]]; then
  info "A standby needs its own DNS name, pointing at this server (e.g. standby.example.com)."
  info "Do not use the main server's name."
  prompt DOMAIN "This standby's own domain name (e.g. standby.example.com)"
else
  prompt DOMAIN "Public domain name (e.g. isp.example.com)"
fi
# DOMAIN is rendered into nginx server_name and the certificate request, so it
# must be a plain hostname (SUP-11).
[[ "$DOMAIN" =~ ^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$ ]] \
  || die "DOMAIN must be a hostname such as isp.example.com (got: ${DOMAIN})."
if [[ "$STANDBY_ASKED" == "1" ]]; then
  prompt EMAIL "Contact email for this server's certificate (Let's Encrypt)"
else
  prompt EMAIL  "Administrator email (your login, and the Let's Encrypt contact)"
fi

# A first install also needs the organization. Ask now, with the other
# questions: the bootstrap that uses the answers runs minutes later, after the
# images are pulled and the database is migrated, when nobody may be watching.
# A standby has no organization of its own: its database is a copy of the main
# server's, so there is nothing to ask.
if [[ "$SAVED_BOOTSTRAP_STATE" == "pending" && "$STANDBY_ASKED" != "1" ]]; then
  prompt ORG_NAME "Your organization (ISP) name" "My ISP"
  choose_country
fi

SKIP_TLS="${SKIP_TLS:-0}"
if [[ "$SKIP_TLS" == "1" ]]; then
  warn "SKIP_TLS=1 — ACME issuance is skipped; an existing pair is retained, otherwise a self-signed certificate is used."
else
  info "TLS: Let's Encrypt certificate will be obtained for ${DOMAIN}."
  info "     The domain must resolve to this server's public IP before continuing."
fi
echo ""

# ── Host-nginx mode detection ─────────────────────────────────────────────────
# When USE_HOST_NGINX=1 the host-level (system) nginx acts as the TLS
# front-door and proxies to the Docker app container on port 8080.
# This is required when another service already binds port 80 on the host
# (e.g. a pre-existing system nginx, Apache, or another Docker container),
# preventing the bundled Docker nginx service from starting.
_REQUESTED_USE_HOST_NGINX="${USE_HOST_NGINX:-}"
if (( HOST_NGINX_TOPOLOGY_PERSISTED )); then
  if [[ -n "$_REQUESTED_USE_HOST_NGINX" ]]; then
    _NORMALIZED_REQUESTED_HOST_NGINX="$(normalize_boolean_value "$_REQUESTED_USE_HOST_NGINX")" \
      || die "USE_HOST_NGINX must be a recognised boolean (1/0, true/false, yes/no, on/off)."
    if [[ "$_NORMALIZED_REQUESTED_HOST_NGINX" != "$SAVED_HOST_NGINX" ]]; then
      warn "Ignoring USE_HOST_NGINX=${_REQUESTED_USE_HOST_NGINX}: this install keeps its persisted topology (${SAVED_HOST_NGINX})."
    fi
  fi
  USE_HOST_NGINX="$SAVED_HOST_NGINX"
elif [[ -n "$_REQUESTED_USE_HOST_NGINX" ]]; then
  USE_HOST_NGINX="$(normalize_boolean_value "$_REQUESTED_USE_HOST_NGINX")" \
    || die "USE_HOST_NGINX must be a recognised boolean (1/0, true/false, yes/no, on/off)."
else
  USE_HOST_NGINX=0
fi

if (( ! HOST_NGINX_TOPOLOGY_PERSISTED )) && [[ "$USE_HOST_NGINX" != "1" ]]; then
  # Config-file detection is topology evidence even with SKIP_TLS=1. This is
  # the compatibility path for installs created before the env marker existed.
  if [[ -f /etc/nginx/conf.d/vigabss.conf ]]; then
    USE_HOST_NGINX=1
    info "Existing VigaBSS host-nginx configuration detected; preserving host-nginx mode."
  elif [[ "$SKIP_TLS" != "1" ]]; then
    # Auto-detect: if port 80 is occupied by something that is NOT docker-proxy
    # (i.e. not our own Docker nginx container), switch to host-nginx mode.
    # Use :[[:space:]] to anchor the match so we do not accidentally match
    # port 8080 (which would appear as ":8080 ") — the target pattern is
    # specifically ":80 " (colon-80-space) as formatted by ss and netstat.
    _port80_owner=""
    if command -v ss >/dev/null 2>&1; then
      _port80_owner=$(ss -tlnp 2>/dev/null | awk '$4 ~ /:80$/ || $4 ~ /:80 /' | grep -v docker-proxy | head -1 || true)
    elif command -v netstat >/dev/null 2>&1; then
      _port80_owner=$(netstat -tlnp 2>/dev/null | awk '$4 ~ /:80$/ || $4 ~ /:80 /' | grep -v docker-proxy | head -1 || true)
    fi
    # Host-nginx mode adds a site to the host's web server, so it is never
    # chosen silently (SUP-11): the operator opts in with USE_HOST_NGINX=1.
    if [[ -n "$_port80_owner" ]]; then
      die "Port 80 is already in use (not by Docker): $_port80_owner
  To put VigaBSS behind the host's nginx instead, re-run with USE_HOST_NGINX=1.
  That writes /etc/nginx/conf.d/vigabss.conf (server_name ${DOMAIN}), adds
  /etc/cron.d/vigabss-nginx-reload and reloads nginx; no other host file changes."
    fi
  fi
fi

# Port 443 as well, before anything is downloaded or started. A program on a
# loopback address only is not refused here; if Docker cannot publish the port
# beside it, containers_failed names it.
if (( ! HOST_NGINX_TOPOLOGY_PERSISTED )) && [[ "$USE_HOST_NGINX" != "1" ]]; then
  _port443_owner="$(web_port_holder 443 skip-loopback)"
  if [[ -n "$_port443_owner" ]]; then
    die "Port 443 is already in use (not by Docker): $_port443_owner
  VigaBSS needs it for HTTPS. Stop that program or move it to another port, then
  run the installer again. If it is this server's own nginx, re-run with
  USE_HOST_NGINX=1 to put VigaBSS behind it instead."
  fi
fi

if [[ "$USE_HOST_NGINX" == "1" ]]; then
  info "Host-nginx mode: system nginx will act as the TLS front-door."
  info "                 VigaBSS app will be accessible on localhost:8080."
fi
echo ""

# ── Auto-generate secrets (skip if already set via env) ───────────────────────
: "${DB_PASSWORD:=$(gen_pass)}"
: "${DB_ROOT_PASSWORD:=$(gen_pass)}"
: "${MYSQL_REPL_PASSWORD:=$(gen_pass)}"
: "${REDIS_PASSWORD:=$(gen_pass)}"
: "${GENIEACS_DB_PASSWORD:=$(gen_pass)}"
: "${JWT_SECRET:=$(gen_secret)}"
: "${ENCRYPTION_KEY:=$(openssl rand -hex 32)}"
# ENCRYPTION_KEY uses hex (not base64) because the app expects a 64-char hex
# string that it passes directly to crypto.createCipheriv as a 32-byte key.
if [[ "$REUSE_EXISTING_ENV" == "0" ]]; then
  : "${ADMIN_PASSWORD:=$(gen_pass)}"
  : "${WG_LISTEN_PORT:=$(gen_udp_port)}"
  : "${WG_CLIENT_LISTEN_PORT:=$(gen_udp_port)}"
  while [[ "$WG_CLIENT_LISTEN_PORT" == "$WG_LISTEN_PORT" ]]; do
    WG_CLIENT_LISTEN_PORT="$(gen_udp_port)"
  done
  for _WG_PORT in "$WG_LISTEN_PORT" "$WG_CLIENT_LISTEN_PORT"; do
    [[ "$_WG_PORT" =~ ^[0-9]+$ ]] \
      && (( 10#$_WG_PORT >= 1024 && 10#$_WG_PORT <= 65535 )) \
      || die "WireGuard UDP ports must be distinct integers between 1024 and 65535."
  done
  [[ "$WG_CLIENT_LISTEN_PORT" != "$WG_LISTEN_PORT" ]] \
    || die "WG_LISTEN_PORT and WG_CLIENT_LISTEN_PORT must be different."
fi
# ADMIN_PASSWORD is the initial password for the seeded admin account.
# It is hashed by bcrypt inside seed.js before being written to the database;
# the plaintext is never stored in the DB or in the application logs.

# Fail before cloning, TLS issuance, or container creation when an explicitly
# supplied/manual value cannot pass the same production checks as the app. An
# encryption key is never auto-repaired: changing it on an established install
# would make encrypted database credentials unreadable.
[[ "${#JWT_SECRET}" -eq 64 && "$JWT_SECRET" != "$INSECURE_DEFAULT_JWT_SECRET" ]] \
  || die "JWT_SECRET must be a unique 64-character value, not the public development default."
[[ "$ENCRYPTION_KEY" =~ ^[0-9a-fA-F]{64}$ ]] || die "ENCRYPTION_KEY must be exactly 64 hexadecimal characters.
  Restore an established install's original key from backup; never generate a replacement over existing data."

# ── Clone / update repository ─────────────────────────────────────────────────
echo -e "${BOLD}── Downloading VigaBSS ────────────────────────────────────────────────${RESET}"
echo ""

# OPS-24: install the newest release (a v* tag) the channel allows, unless
# VIGABSS_CHANNEL=main. Until a release is tagged, alpha installs main. A rerun keeps
# the channel recorded in .env.prod unless VIGABSS_CHANNEL is given.
_REQUESTED_CHANNEL="${VIGABSS_CHANNEL:-}"
if [[ -z "$_REQUESTED_CHANNEL" && -f "$ENV_FILE" ]]; then
  VIGABSS_CHANNEL="$( { grep -E '^[[:space:]]*VIGABSS_CHANNEL[[:space:]]*=' "$ENV_FILE" || true; } | tail -n1 \
    | cut -d= -f2- | sed -E 's/[[:space:]]*#.*$//' | tr -d '\r"'"'"' \t')"
fi
VIGABSS_CHANNEL="${VIGABSS_CHANNEL:-alpha}"
# 'release' is the older name of alpha.
[[ "$VIGABSS_CHANNEL" == "release" ]] && VIGABSS_CHANNEL="alpha"
case "$VIGABSS_CHANNEL" in
  stable|beta|alpha|main) ;;
  *) die "VIGABSS_CHANNEL must be 'stable', 'beta', 'alpha' or 'main', not '${VIGABSS_CHANNEL}'." ;;
esac

# The newest v* tag on the remote that the channel allows: stable takes
# official releases only, beta also betas and release candidates, alpha all.
# '~' makes sort -V put v1.0.0-rc.1 before v1.0.0.
latest_remote_release() {
  local keep='.'
  case "${2:-alpha}" in
    stable) keep='refs/tags/[^-]+$' ;;
    beta)   keep='refs/tags/[^-]+(-(beta|rc)([.0-9].*)?)?$' ;;
  esac
  git ls-remote --tags --refs "$1" 'v[0-9]*' 2>/dev/null | { grep -E -- "$keep" || true; } \
    | sed -E 's#.*refs/tags/##; s/-/~/' | sort -V | tail -n 1 | sed 's/~/-/'
}

SOURCE_RELEASE=""
if [[ "$VIGABSS_CHANNEL" != "main" ]]; then
  SOURCE_RELEASE="$(latest_remote_release "$REPO_URL" "$VIGABSS_CHANNEL")"
  if [[ -z "$SOURCE_RELEASE" && "$VIGABSS_CHANNEL" != "alpha" ]]; then
    die "No ${VIGABSS_CHANNEL} release of VigaBSS exists yet. Install with VIGABSS_CHANNEL=alpha, or wait for one."
  fi
  [[ -n "$SOURCE_RELEASE" ]] || warn "No VigaBSS release is tagged yet; installing main."
fi

if [[ -d "$INSTALL_DIR/.git" ]]; then
  info "Existing installation found at $INSTALL_DIR — updating..."
  if [[ -z "$SOURCE_RELEASE" ]]; then
    git -C "$INSTALL_DIR" checkout main
    git -C "$INSTALL_DIR" pull --ff-only
  fi
  log "Repository updated."
else
  info "Cloning VigaBSS into $INSTALL_DIR ..."
  git clone --depth 1 "$REPO_URL" "$INSTALL_DIR"
  log "Repository cloned."
fi
# Check out the release on top of a main clone, so redeploy can still switch
# to main or to a newer release later.
if [[ -n "$SOURCE_RELEASE" ]]; then
  git -C "$INSTALL_DIR" fetch --depth 1 origin "refs/tags/${SOURCE_RELEASE}:refs/tags/${SOURCE_RELEASE}"
  git -C "$INSTALL_DIR" checkout --detach "refs/tags/${SOURCE_RELEASE}"
  log "Release ${SOURCE_RELEASE} checked out."
fi

cd "$INSTALL_DIR"

# ── Write .env.prod ────────────────────────────────────────────────────────────
echo ""
echo -e "${BOLD}── Writing .env.prod ──────────────────────────────────────────────────${RESET}"

if [[ "$REUSE_EXISTING_ENV" == "1" ]]; then
  # Never truncate an existing secrets file. Besides preserving customization,
  # this is what keeps MySQL's initialized credentials aligned with the app on
  # a retry after an interrupted installation.
  chmod 600 "$ENV_FILE"
  # An explicitly requested channel is recorded for redeploy.
  if [[ -n "$_REQUESTED_CHANNEL" ]]; then
    set_env_value "$ENV_FILE" VIGABSS_CHANNEL "$VIGABSS_CHANNEL"
  fi
  # A file written before GenieACS was part of VigaBSS has no password for it,
  # and Compose refuses to start without one.
  if [[ -z "$(get_env_value "$ENV_FILE" GENIEACS_DB_PASSWORD 2>/dev/null || true)" ]]; then
    set_env_value "$ENV_FILE" GENIEACS_DB_PASSWORD "$GENIEACS_DB_PASSWORD"
  fi
  log "Existing .env.prod preserved."
else
  # Restrictive before the first byte is written. If the process is interrupted
  # during the heredoc, the real path remains absent and the ignored 0600 temp
  # can never be mistaken for a complete config on retry.
  _ENV_UMASK="$(umask)"
  umask 077
  _NEW_ENV_TEMP="$(mktemp "${ENV_FILE}.bak-tmp-XXXXXX")" \
    || die "Cannot create a secure temporary environment file."
  cat > "$_NEW_ENV_TEMP" <<ENVEOF
# =============================================================================
# VigaBSS 0.1.0-alpha.98 — Production environment
# Generated by install.sh on $(date -u '+%Y-%m-%d %H:%M:%S UTC')
# ⚠  Keep this file secret — never commit it to version control.
# =============================================================================

# ---- Application -------------------------------------------------------------
NODE_ENV=production
PORT=3000
APP_URL=https://${DOMAIN}
LOG_LEVEL=info

# Deployment topology selected by the installer. redeploy.sh reads this so an
# install using host nginx never later tries to bind a Docker nginx to 80/443.
VIGABSS_HOST_NGINX=${USE_HOST_NGINX}

# What redeploy follows: release (the newest v* tag) or main (OPS-24).
VIGABSS_CHANNEL=${VIGABSS_CHANNEL}

# ---- TLS / Let's Encrypt -----------------------------------------------------
DOMAIN=${DOMAIN}
CERTBOT_EMAIL=${EMAIL}

# ---- MySQL -------------------------------------------------------------------
DB_HOST=db-primary
DB_PORT=3306
DB_USER=vigabss
DB_PASSWORD=${DB_PASSWORD}
DB_NAME=vigabss
DB_ROOT_PASSWORD=${DB_ROOT_PASSWORD}

# MySQL replication
MYSQL_REPL_USER=repl_user
MYSQL_REPL_PASSWORD=${MYSQL_REPL_PASSWORD}

# ---- Redis -------------------------------------------------------------------
REDIS_URL=redis://:${REDIS_PASSWORD}@redis:6379
REDIS_PASSWORD=${REDIS_PASSWORD}
REDIS_MAXMEMORY=256mb

# ---- GenieACS (TR-069 management of customer routers) ------------------------
# Password of its own database. Generated once; do not change it.
GENIEACS_DB_PASSWORD=${GENIEACS_DB_PASSWORD}

# ---- JWT / Sessions ----------------------------------------------------------
JWT_SECRET=${JWT_SECRET}
JWT_EXPIRES_IN=8h

# ---- Encryption (at-rest secrets) --------------------------------------------
# AES-256-GCM key for payment gateway credentials, PAC passwords, etc.
ENCRYPTION_KEY=${ENCRYPTION_KEY}

# ---- Admin IP allowlist ------------------------------------------------------
# Optional install-wide override. Leave empty to configure and activate the
# per-organization allowlist later in Security & Access Control.
ADMIN_IP_ALLOWLIST=${ADMIN_IP_ALLOWLIST:-}

# ---- Admin account (generated at install time) --------------------------------
# Plaintext initial password for the administrator (CERTBOT_EMAIL above).
# bootstrap.js hashes it with bcrypt and stores only the hash in the DB; the
# installer removes this line once it has shown you the password. Change the
# password in the web UI after your first login.
ADMIN_PASSWORD=${ADMIN_PASSWORD}

# Installer bootstrap state. pending makes an interrupted post-migration run
# resume the idempotent initial seed; install.sh advances this to seeded, then
# complete only after it has displayed the one-time login instructions.
VIGABSS_BOOTSTRAP_STATE=pending

# ---- SMTP (configure after install) ------------------------------------------
SMTP_HOST=localhost
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=
SMTP_PASS=
SMTP_FROM=noreply@${DOMAIN}

# ---- Install operator --------------------------------------------------------
# Who may change install-wide settings (ops alerts, map tiles, WireGuard), manage
# poller nodes, and use the update/deploy controls. Comma-separated user IDs.
#
# Leave empty: the installer seeds this onto the admin account it creates, and
# an upgrade grants it to your existing admin(s). Set it only to move the
# capability to a different account — see "The install operator" in
# docs/deployment.md. IDs, not emails: an email is editable inside the app.
INSTALL_OPERATOR_USER_IDS=

# ---- WireGuard hub -----------------------------------------------------------
# Enable/disable from Settings in the web GUI. Fresh installs receive distinct
# random high UDP ports; these values are displayed in that same settings row.
# This false marker tells the first startup this is a fresh, disabled install;
# after that, the database-backed GUI setting is authoritative.
WG_SERVER_ENABLED=false
WG_LISTEN_PORT=${WG_LISTEN_PORT}
WG_CLIENT_LISTEN_PORT=${WG_CLIENT_LISTEN_PORT}
WG_SERVER_SUBNET=10.255.0.0/16
WG_CLIENT_SUBNET=10.99.0.0/16

# ---- Optional: Sentry error tracking ----------------------------------------
# SENTRY_DSN=https://<key>@o<org>.ingest.sentry.io/<project>
ENVEOF

  chmod 600 "$_NEW_ENV_TEMP"
  mv -f -- "$_NEW_ENV_TEMP" "$ENV_FILE"
  umask "$_ENV_UMASK"
  log ".env.prod written to $ENV_FILE"
fi

# Install management commands as soon as the checkout and production
# environment exist. These used to be installed only after app readiness, so
# an interrupted install could leave a usable/recovered stack with the exact
# advertised command (`sudo redeploy`) missing.
VIGABSS_BIN="/usr/local/bin/vigabss"
info "Installing VigaBSS CLI wrapper at $VIGABSS_BIN ..."

if [[ "$USE_HOST_NGINX" == "1" ]]; then
  _COMPOSE_CMD="docker compose -f $INSTALL_DIR/docker-compose.prod.yml -f $INSTALL_DIR/docker-compose.host-nginx.yml --env-file $ENV_FILE"
else
  _COMPOSE_CMD="docker compose -f $INSTALL_DIR/docker-compose.prod.yml --env-file $ENV_FILE"
fi

cat > "$VIGABSS_BIN" <<WRAPEOF
#!/usr/bin/env bash
# VigaBSS 0.1.0-alpha.98 management wrapper — generated by install.sh
# Usage: vigabss <docker compose subcommand>
#   vigabss logs -f
#   vigabss ps
#   vigabss restart
#   vigabss down
#   vigabss pull && vigabss up -d
#   vigabss exec app bash
exec ${_COMPOSE_CMD} "\$@"
WRAPEOF

chmod +x "$VIGABSS_BIN"
log "VigaBSS CLI installed. Run 'vigabss --help' to get started."

# A wrapper, not a copy: every invocation executes the redeploy logic from the
# current checkout. Pinning VIGABSS_DIR here also survives sudo's default
# environment reset and keeps non-default install paths working.
REDEPLOY_BIN="/usr/local/bin/redeploy"
if [[ -f "$INSTALL_DIR/redeploy.sh" ]]; then
  info "Installing redeploy command at $REDEPLOY_BIN ..."
  cat > "$REDEPLOY_BIN" <<REDEPLOYEOF
#!/usr/bin/env bash
# VigaBSS 0.1.0-alpha.98 redeploy wrapper — generated by install.sh
#   sudo redeploy              # deploy the newest release (or main: VIGABSS_CHANNEL in .env.prod)
#   sudo redeploy <commit-sha> # roll back to an earlier published build
exec env VIGABSS_DIR="$INSTALL_DIR" "$INSTALL_DIR/redeploy.sh" "\$@"
REDEPLOYEOF
  chmod +x "$REDEPLOY_BIN"
  log "redeploy installed. Update any time with: sudo redeploy"
else
  warn "redeploy.sh not found in $INSTALL_DIR — update manually with:"
  warn "  git -C $INSTALL_DIR pull && $_COMPOSE_CMD pull && $_COMPOSE_CMD up -d"
fi

# ── Host-nginx: install and configure system nginx ────────────────────────────
if [[ "$USE_HOST_NGINX" == "1" ]]; then
  echo ""
  echo -e "${BOLD}── Host Nginx Setup ────────────────────────────────────────────────────${RESET}"
  echo ""

  # Install nginx on the host if not already present
  if ! command -v nginx >/dev/null 2>&1; then
    apt_install nginx
    log "nginx installed."
  else
    log "nginx is already installed."
  fi

  # Create the certbot webroot (the certbot Docker container will write
  # ACME challenge files here; host nginx reads them to answer HTTP-01).
  mkdir -p "$INSTALL_DIR/nginx/certbot-www/.well-known/acme-challenge"

  # nginx -t below parses ssl_certificate/ssl_certificate_key immediately.
  # Seed only a genuinely fresh install; the TLS phase later replaces this
  # one-day pair with Let's Encrypt or the requested self-signed certificate.
  ensure_host_nginx_bootstrap_certificate "$INSTALL_DIR/nginx/certs" "$DOMAIN" \
    || die "Host-nginx TLS bootstrap could not be prepared. The existing nginx configuration was not changed."

  # Expand the __INSTALL_DIR__ placeholder in host-nginx.conf and install it
  # into conf.d/ rather than sites-available/ because this file contains
  # http-level directives (upstream, limit_req_zone, server{}) that must be
  # included inside http{}, and Ubuntu's nginx.conf includes conf.d/*.conf
  # inside its http{} block.
  HOST_NGINX_CONF_SRC="$INSTALL_DIR/nginx/host-nginx.conf"
  [[ -f "$HOST_NGINX_CONF_SRC" ]] || die "Missing $HOST_NGINX_CONF_SRC — repository may be incomplete."
  HOST_NGINX_CONF_DST="/etc/nginx/conf.d/vigabss.conf"
  HOST_NGINX_CONF_BACKUP=""
  HOST_NGINX_BACKUP_SUFFIX="$(date -u '+%Y%m%d%H%M%S')-$$"
  HOST_NGINX_CONF_TEMP="$(mktemp /etc/nginx/conf.d/.vigabss-rendered-XXXXXX)" \
    || die "Cannot create a temporary nginx configuration."
  HOST_NGINX_CONF_CONTENT="$(<"$HOST_NGINX_CONF_SRC")"
  HOST_NGINX_CONF_CONTENT="${HOST_NGINX_CONF_CONTENT//__INSTALL_DIR__/$INSTALL_DIR}"
  HOST_NGINX_CONF_CONTENT="${HOST_NGINX_CONF_CONTENT//__DOMAIN__/$DOMAIN}"
  if ! printf '%s\n' "$HOST_NGINX_CONF_CONTENT" > "$HOST_NGINX_CONF_TEMP"; then
    rm -f -- "$HOST_NGINX_CONF_TEMP"
    die "Could not render $HOST_NGINX_CONF_SRC. The existing nginx configuration was not changed."
  fi

  # The existing file gets a recoverable backup until the newly rendered config
  # passes validation, so a bad update cannot erase a working proxy
  # configuration.
  if [[ -f "$HOST_NGINX_CONF_DST" ]]; then
    HOST_NGINX_CONF_BACKUP="${HOST_NGINX_CONF_DST}.pre-vigabss-${HOST_NGINX_BACKUP_SUFFIX}"
    mv -- "$HOST_NGINX_CONF_DST" "$HOST_NGINX_CONF_BACKUP"
  fi
  if ! install -m 0644 "$HOST_NGINX_CONF_TEMP" "$HOST_NGINX_CONF_DST"; then
    rm -f -- "$HOST_NGINX_CONF_TEMP"
    [[ -z "$HOST_NGINX_CONF_BACKUP" ]] || mv -- "$HOST_NGINX_CONF_BACKUP" "$HOST_NGINX_CONF_DST"
    die "Could not install $HOST_NGINX_CONF_DST. The previous nginx configuration was restored."
  fi
  rm -f -- "$HOST_NGINX_CONF_TEMP"

  # Validate the generated nginx config.
  if ! nginx -t; then
    rm -f -- "$HOST_NGINX_CONF_DST"
    if [[ -n "$HOST_NGINX_CONF_BACKUP" && -f "$HOST_NGINX_CONF_BACKUP" ]]; then
      mv -- "$HOST_NGINX_CONF_BACKUP" "$HOST_NGINX_CONF_DST"
    fi
    die "Generated nginx configuration is invalid. The previous configuration was restored.
  Check $HOST_NGINX_CONF_SRC and fix any errors."
  fi

  # The VigaBSS server blocks match only server_name ${DOMAIN}, so the host's
  # default site and its other virtual hosts are left as they are (SUP-11).
  log "Host nginx configured ($HOST_NGINX_CONF_DST, server_name ${DOMAIN})."
  if [[ -n "$HOST_NGINX_CONF_BACKUP" ]]; then
    info "Previous VigaBSS nginx config archived at $HOST_NGINX_CONF_BACKUP."
  fi

  # Schedule nginx to reload every 6 hours so it picks up renewed TLS
  # certificates without manual intervention (/etc/cron.d/vigabss-nginx-reload;
  # entries older installers put in root's crontab are removed).
  bash "$INSTALL_DIR/nginx/install-reload-cron.sh" \
    || die "Could not schedule the nginx reload in /etc/cron.d."
  log "Cron job added: nginx reloads every 6 hours to pick up renewed certs."
fi

# ── TLS certificates ────────────────────────────────────────────────────────────
echo ""
echo -e "${BOLD}── TLS Certificates ────────────────────────────────────────────────────${RESET}"
echo ""

mkdir -p "$INSTALL_DIR/nginx/certs" "$INSTALL_DIR/nginx/letsencrypt"

_TLS_FULLCHAIN="$INSTALL_DIR/nginx/certs/fullchain.pem"
_TLS_PRIVKEY="$INSTALL_DIR/nginx/certs/privkey.pem"
_TLS_HAD_COMPLETE_PAIR=0
if [[ -s "$_TLS_FULLCHAIN" && -s "$_TLS_PRIVKEY" ]]; then
  # A pair made by this run's host-nginx config bootstrap is disposable. Any
  # pair that predates this run is production state and must survive a failed
  # ACME retry byte-for-byte.
  if [[ "$HOST_NGINX_BOOTSTRAP_CREATED" != "1" ]]; then
    _TLS_HAD_COMPLETE_PAIR=1
  fi
elif [[ -e "$_TLS_FULLCHAIN" || -L "$_TLS_FULLCHAIN" \
        || -e "$_TLS_PRIVKEY" || -L "$_TLS_PRIVKEY" ]]; then
  die "TLS files are incomplete in $INSTALL_DIR/nginx/certs.
  Refusing to overwrite the surviving certificate or key; restore the missing half, then rerun."
fi

if [[ "$SKIP_TLS" == "1" ]]; then
  if (( _TLS_HAD_COMPLETE_PAIR )); then
    log "Existing complete TLS certificate/key pair preserved (ACME issuance skipped)."
  else
    warn "Creating self-signed certificate (not trusted by browsers)."
    openssl req -x509 -nodes -newkey rsa:2048 -days 365 \
      -keyout "$_TLS_PRIVKEY" \
      -out    "$_TLS_FULLCHAIN" \
      -subj   "/CN=${DOMAIN}" 2>/dev/null
    log "Self-signed certificate created."
  fi
  if [[ "$USE_HOST_NGINX" == "1" ]]; then
    # Start host nginx now that dummy certs are in place.
    systemctl enable nginx --now || true
  fi
else
  info "Bootstrapping Let's Encrypt TLS for ${DOMAIN} ..."
  LETSENCRYPT_SCRIPT="$INSTALL_DIR/nginx/init-letsencrypt.sh"
  [[ -f "$LETSENCRYPT_SCRIPT" ]] || die "TLS bootstrap script not found: $LETSENCRYPT_SCRIPT
  The repository may be incomplete. Re-run the installer."
  # Build the flag list for the TLS bootstrap script using an array to
  # avoid word-splitting issues when flags contain no content.
  _TLS_ARGS=()
  [[ "$USE_HOST_NGINX" == "1" ]] && _TLS_ARGS+=(--host-nginx)
  # Run the TLS bootstrap script.  If it fails (e.g. domain DNS is not yet
  # pointing to this server, or a network error), we fall back to a
  # temporary self-signed certificate so containers can still start.
  # The real certificate can be obtained later by running init-letsencrypt.sh
  # manually once DNS is in place.
  if DOMAIN="$DOMAIN" EMAIL="$EMAIL" \
       bash "$LETSENCRYPT_SCRIPT" "${_TLS_ARGS[@]}"; then
    log "Let's Encrypt certificate obtained."
  else
    warn "Let's Encrypt TLS bootstrap failed."
    warn "This usually means ${DOMAIN} does not yet resolve to this server's IP,"
    warn "or that port 80 is not reachable from the internet."
    warn ""
    if (( _TLS_HAD_COMPLETE_PAIR )); then
      warn "The existing TLS certificate/key pair was preserved; VigaBSS will continue using it."
    else
      warn "VigaBSS will start with a temporary self-signed certificate."
    fi
    warn "Once DNS is in place, obtain a real certificate by running:"
    warn "  DOMAIN=${DOMAIN} EMAIL=${EMAIL} bash ${LETSENCRYPT_SCRIPT}"
    warn ""
    # Clean up any partial nginx container left by the failed bootstrap.
    # `rm -sf` stops and removes the container in a single atomic operation.
    # It needs --env-file: the compose file requires ${DB_ROOT_PASSWORD:?} and
    # friends, so without it interpolation failed and the error was swallowed,
    # leaving the ACME-only nginx running (SUP-05). The final start below also
    # force-recreates nginx, so a failure here is reported, not fatal.
    if [[ "$USE_HOST_NGINX" != "1" ]] && ! $_COMPOSE_CMD rm -sf nginx >/dev/null 2>&1; then
      warn "Could not remove the bootstrap nginx container; it is recreated when the stack starts."
    fi
    # Restore production nginx.conf in case the bootstrap script swapped it
    # but did not restore it (e.g. it was killed before the EXIT trap fired).
    # Rewrite the content in place: a running container bind-mounts the inode.
    _NGINX_CONF_BACKUP="$INSTALL_DIR/nginx/.nginx.conf.bootstrap-backup"
    if [[ -f "$_NGINX_CONF_BACKUP" ]]; then
      cat "$_NGINX_CONF_BACKUP" > "$INSTALL_DIR/nginx/nginx.conf"
      rm -f "$_NGINX_CONF_BACKUP"
      info "Restored production nginx.conf from bootstrap backup."
    fi
    if (( _TLS_HAD_COMPLETE_PAIR )); then
      # init-letsencrypt.sh also refuses to overwrite this pair for its dummy
      # bootstrap. Do not turn an ACME/DNS outage into an unrelated TLS outage.
      log "Existing TLS certificate/key pair retained after the failed ACME attempt."
    else
      # No pair existed before this run, so create a usable fallback over any
      # disposable one-day bootstrap files left by the failed attempt.
      mkdir -p "$INSTALL_DIR/nginx/certs"
      openssl req -x509 -nodes -newkey rsa:2048 -days 365 \
        -keyout "$_TLS_PRIVKEY" \
        -out    "$_TLS_FULLCHAIN" \
        -subj   "/CN=${DOMAIN}" 2>&1 | grep -v "^Generating" || true
      [[ -s "$_TLS_FULLCHAIN" && -s "$_TLS_PRIVKEY" ]] \
        || die "Could not create a fallback TLS certificate."
      log "Fallback self-signed certificate created."
    fi
    if [[ "$USE_HOST_NGINX" == "1" ]]; then
      systemctl enable nginx --now || true
    fi
  fi
fi

# ── Start the stack ─────────────────────────────────────────────────────────────
echo ""
echo -e "${BOLD}── Starting VigaBSS ─────────────────────────────────────────────────────${RESET}"
echo ""

# Size each service's memory and CPU allowance to this machine before anything
# starts. redeploy does the same on every update, with the same routine.
info "Sizing the services to this server..."
if ! (
  set +u
  export VIGABSS_LIB_ONLY=1 VIGABSS_DIR="$INSTALL_DIR"
  # shellcheck source=/dev/null
  source "$INSTALL_DIR/redeploy.sh"
  apply_sizing "$ENV_FILE"
); then
  warn "Could not size the services to this server; the default allowances apply."
fi

# In host-nginx mode include the overlay that disables the Docker nginx
# container and exposes the app on localhost:8080 for the host nginx.
if [[ "$USE_HOST_NGINX" == "1" ]]; then
  COMPOSE="docker compose -f $INSTALL_DIR/docker-compose.prod.yml -f $INSTALL_DIR/docker-compose.host-nginx.yml --env-file $ENV_FILE"
else
  COMPOSE="docker compose -f $INSTALL_DIR/docker-compose.prod.yml --env-file $ENV_FILE"
fi

# Pulls the published, Trivy-scanned image rather than compiling here. A first
# install therefore needs no build toolchain headroom on the target box — which
# matters, because the frontend build alone peaks around 1.43 GB RSS and the
# documented minimum for this stack is 2 GB total.
#
# The image is published for linux/amd64 and linux/arm64, which covers every
# mainstream VPS (including Ampere, Graviton and Hetzner CAX). Anything else —
# 32-bit ARM, RISC-V — has no published image and builds from source, which is
# what this installer always used to do.
#
# Checked BEFORE pulling, because the TLS certificate has already been issued by
# this point: letting `set -e` abort on an unmatched manifest would send the
# operator into a retry loop that burns Let's Encrypt's duplicate-certificate
# rate limit (5/week) on a problem no retry can fix.
# The image of the code just checked out: CI publishes a release as
# :<version> and every main commit as :<sha>. Compose's default is :latest.
if [[ -n "$SOURCE_RELEASE" ]]; then
  export VIGABSS_IMAGE="ghcr.io/vothalvino/vigabss:${SOURCE_RELEASE#v}"
else
  # Assigned before export so a failed rev-parse stops the install under
  # set -e instead of exporting an image tag with no commit (SC2155).
  _head_sha="$(git -C "$INSTALL_DIR" rev-parse HEAD)"
  export VIGABSS_IMAGE="ghcr.io/vothalvino/vigabss:${_head_sha}"
fi

_ARCH="$(uname -m)"
if [[ "$_ARCH" == "x86_64" || "$_ARCH" == "amd64" || "$_ARCH" == "aarch64" || "$_ARCH" == "arm64" ]]; then
  info "Pulling images (first run downloads ~400 MB)..."
  if ! $COMPOSE pull; then
    warn ""
    warn "Could not pull the application image."
    warn ""
    warn "If the error above says 'denied' or 'unauthorized', the GitHub package"
    warn "is private — GitHub makes container packages private by DEFAULT, even"
    warn "for a public repository. Either make it public:"
    warn "  GitHub → Packages → vigabss → Package settings → Change visibility"
    warn "or authenticate this host:"
    warn "  echo \"\$GHCR_PAT\" | docker login ghcr.io -u <github-username> --password-stdin"
    warn ""
    warn "Then re-run this installer. Your .env.prod and TLS certificate are"
    warn "already in place and will be reused — nothing is lost."
    die "Image pull failed."
  fi
else
  warn "Architecture '${_ARCH}' detected — no image is published for it"
  warn "(amd64 and arm64 are). Building from source instead. This needs real"
  warn "memory (the frontend build peaks around 1.43 GB) and takes several"
  warn "minutes."
  COMPOSE="$COMPOSE -f $INSTALL_DIR/docker-compose.build.yml"
  $COMPOSE build app
fi

# Bring up dependencies only. The application must not start against a pristine
# schema: its readiness contract (and the SNMP listener it covers) intentionally
# requires the latest migrations. `docker compose run` below does not publish
# the app's fixed UDP ports, so migrations and seed can run without exposing a
# partially initialized service.
# A checkout made before the umask above existed may still carry the loose mode.
chmod go-w "$INSTALL_DIR"/mysql/*.cnf 2>/dev/null || true

# ── Standby: pair with the main server ───────────────────────────────────────
# A standby is a second server that holds a live copy of another server's
# database (docs/standby.md). Pairing exchanges the one-time code for the
# database account and the keys of the main server, and it has to happen
# before the database here starts for the first time: MySQL keeps the password
# it is first started with.
STANDBY_INSTALL=0
_SAVED_STANDBY_MODE="$(get_env_value "$ENV_FILE" STANDBY_MODE 2>/dev/null || true)"
if [[ -n "${STANDBY_CODE:-}" || "${STANDBY:-0}" == "1" || "$_SAVED_STANDBY_MODE" == "1" ]]; then
  STANDBY_INSTALL=1
  if [[ "$_SAVED_STANDBY_MODE" != "1" ]]; then
    if [[ "$REUSE_EXISTING_ENV" == "1" ]]; then
      die "This server already has a VigaBSS installation, so it cannot become a standby.
  A standby must be a new server: installing one replaces the database with a
  copy of the main server's. Nothing was changed."
    fi
    # Written first: a run interrupted during pairing is then retried as a
    # standby install instead of being refused as an existing installation.
    set_env_value "$ENV_FILE" STANDBY_MODE 1
    # The web update button lives in the application, which a standby does not
    # run, and its agent writes to the database, which is read-only here.
    set_env_value "$ENV_FILE" VIGABSS_DEPLOY_AGENT 0
  fi
  if [[ -z "$(get_env_value "$ENV_FILE" STANDBY_LINK_TOKEN 2>/dev/null || true)" ]]; then
    # Asked for, not passed on the command line: a command line is visible to
    # every account on this server while the installer runs.
    prompt STANDBY_CODE "Pairing code from the main server (Administration → Standby servers)"
    # The code names the main server. A standby given that same name would ask
    # for a certificate it cannot get and take the main server's place in the
    # settings. Refused before the code is spent.
    _CODE_BODY="${STANDBY_CODE#vbs1_}"
    _CODE_BODY="${_CODE_BODY//_//}"
    _CODE_BODY="${_CODE_BODY//-/+}"
    while (( ${#_CODE_BODY} % 4 )); do _CODE_BODY+="="; done
    _MAIN_HOST="$(printf '%s' "$_CODE_BODY" | base64 -d 2>/dev/null \
      | sed -n 's|.*"u":"https\{0,1\}://\([^"/:]*\).*|\1|p' | head -n1 || true)"
    unset _CODE_BODY
    if [[ -n "$_MAIN_HOST" && "${_MAIN_HOST,,}" == "${DOMAIN,,}" ]]; then
      die "${DOMAIN} is the main server's name. A standby needs its own name
  (e.g. standby.example.com). Run the installer again and give that name.
  The pairing code was not used and still works."
    fi
    unset _MAIN_HOST
    info "Pairing with the main server..."
    export STANDBY_CODE
    # The code goes in by environment and the answer comes back on standard
    # output, so neither is on a command line.
    if ! _PAIR_OUT="$($COMPOSE run --rm -T --no-deps -e STANDBY_CODE app node src/scripts/standby-pair.js)"; then
      die "Pairing failed (the reason is above). A pairing code works once: if the main
  server lists this standby as paired, revoke it there, add it again and rerun
  the installer with the new code."
    fi
    while IFS='=' read -r _PAIR_KEY _PAIR_VALUE; do
      case "$_PAIR_KEY" in
        DB_NAME|DB_USER|DB_PASSWORD|ENCRYPTION_KEY|ENCRYPTION_KEYS_PREVIOUS|JWT_SECRET|STANDBY_MAIN_URL|STANDBY_LINK_TOKEN)
          set_env_value "$ENV_FILE" "$_PAIR_KEY" "$_PAIR_VALUE" ;;
      esac
    done <<< "$_PAIR_OUT"
    unset _PAIR_OUT _PAIR_KEY _PAIR_VALUE STANDBY_CODE
    [[ -n "$(get_env_value "$ENV_FILE" STANDBY_LINK_TOKEN 2>/dev/null || true)" ]] \
      || die "Pairing did not return a link token. Revoke this standby on the main server, add it again and rerun."
    log "Paired with $(get_env_value "$ENV_FILE" STANDBY_MAIN_URL)."
  fi
fi

info "Starting database and Redis dependencies..."
$COMPOSE up -d db-primary redis

# Stop a leftover app from an interrupted pre-fix install before migrating. On
# a truly fresh install there is no app container and Compose treats this as an
# idempotent no-op.
$COMPOSE stop -t 30 app

# ── Wait for database ─────────────────────────────────────────────────────────
# 30 iterations × 10 s = 300 s (5 minutes) maximum wait.
MAX_DB_WAIT_ITERATIONS=30
DB_WAS_PRISTINE=0
info "Waiting for MySQL to be ready (up to 5 minutes)..."
for i in $(seq 1 "$MAX_DB_WAIT_ITERATIONS"); do
  # The password is expanded INSIDE the container (single quotes are the point)
  # from the env compose already gave it. The old form put DB_ROOT_PASSWORD in
  # the HOST process's argv, where /proc/<pid>/cmdline (mode 0444) exposed it to
  # every local account for up to the full 5-minute wait. Same rule as the seed
  # step below and deploy-agent.sh: no secret ever reaches host argv. TCP is
  # explicit so the probe cannot mistake MySQL's temporary socket-only bootstrap
  # server for the final initialized instance.
  _DB_CHECK_OUTPUT=""
  if _DB_CHECK_OUTPUT="$($COMPOSE exec -T db-primary \
      sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --connect-timeout=5 --protocol=TCP -h 127.0.0.1 -u "$MYSQL_USER" "$MYSQL_DATABASE" --batch --skip-column-names -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()"' \
      2>&1)"; then
    _DB_TABLE_COUNT="${_DB_CHECK_OUTPUT##*$'\n'}"
    [[ "$_DB_TABLE_COUNT" =~ ^[0-9]+$ ]] || die "MySQL returned an unexpected readiness result.
  Check logs with: $COMPOSE logs db-primary"
    if [[ "$_DB_TABLE_COUNT" -eq 0 ]]; then
      DB_WAS_PRISTINE=1
    fi
    log "Database is ready."
    break
  fi
  if [[ "$_DB_CHECK_OUTPUT" == *"Access denied"* ]]; then
    die "MySQL rejected the application database credentials saved in $ENV_FILE.
  If the old installer was rerun, it may have overwritten .env.prod while the
  database retained its original password. Restore the original .env.prod from
  backup. Reinitialize volumes only when this install is confirmed disposable."
  fi
  if [[ $i -eq $MAX_DB_WAIT_ITERATIONS ]]; then
    die "Database did not accept authenticated queries within 5 minutes.
  Check logs with: $COMPOSE logs db-primary"
  fi
  sleep 10
done

# ── Standby: copy the main server's database and follow it ───────────────────
# Instead of migrating and creating an organization, a standby starts the
# standby program (which carries the link to the main server), copies the
# database through it and follows it. The installer ends here for a standby.
if [[ "$STANDBY_INSTALL" == "1" ]]; then
  info "Starting the standby program..."
  $COMPOSE up -d --no-deps app
  info "Copying the database from the main server and starting to follow it."
  info "This takes as long as a backup of the main server would."
  if ! $COMPOSE exec -T db-primary bash -s < "$INSTALL_DIR/mysql/init-standby.sh"; then
    die "This server could not be made a copy of the main server (the reason is above).
  Check that it is still listed as paired on the main server, then rerun the
  installer: it continues from here.
  Logs: $COMPOSE logs --tail=50 app db-primary"
  fi
  # No local replica on a standby: the standby is itself the copy.
  info "Starting the remaining services..."
  $COMPOSE up -d --scale db-replica=0 --scale genieacs=0 --scale genieacs-db=0 || containers_failed
  if [[ "$USE_HOST_NGINX" != "1" ]]; then
    $COMPOSE up -d --no-deps --force-recreate nginx || containers_failed
  fi
  _STANDBY_READY=0
  for _ in $(seq 1 30); do
    if $COMPOSE exec -T app node -e \
      "fetch('http://127.0.0.1:3000/health/ready').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))" \
      >/dev/null 2>&1; then
      _STANDBY_READY=1
      break
    fi
    sleep 2
  done
  [[ "$_STANDBY_READY" == "1" ]] || die "The standby program did not start.
  Check logs with: $COMPOSE logs --tail=50 app"

  # "Make this the main server" on the standby's page needs the host's standby
  # agent, a systemd timer outside Docker. Installed with redeploy's own
  # routine, as the deploy agent is on a main server. Never fatal.
  info "Turning on the switch-over button..."
  if ! (
    set +u
    export VIGABSS_LIB_ONLY=1 VIGABSS_DIR="$INSTALL_DIR"
    # shellcheck source=/dev/null
    source "$INSTALL_DIR/redeploy.sh"
    install_standby_agent
  ); then
    warn "Could not turn on the switch-over button. Run: sudo redeploy"
  fi

  echo ""
  echo -e "${GREEN}${BOLD}══════════════════════════════════════════════════════════════════════${RESET}"
  echo -e "${GREEN}${BOLD}  ✅  This server is now a standby of $(get_env_value "$ENV_FILE" STANDBY_MAIN_URL)${RESET}"
  echo -e "${GREEN}${BOLD}══════════════════════════════════════════════════════════════════════${RESET}"
  echo ""
  echo -e "  ${BOLD}Status page${RESET}        https://${DOMAIN}"
  echo -e "  ${BOLD}On the main server${RESET} Administration → Standby servers shows whether this"
  echo -e "                     server is following and how far behind it is."
  echo -e "  ${BOLD}If the main is lost${RESET} The status page has \"Make this the main server\"."
  echo ""
  echo -e "  ${BOLD}Install directory${RESET}  $INSTALL_DIR"
  echo -e "  ${BOLD}Environment file${RESET}   $ENV_FILE"
  echo ""
  echo -e "  ${BOLD}Update this standby:${RESET}"
  echo -e "   sudo redeploy                 # after each update of the main server"
  echo ""
  echo -e "  ${YELLOW}${BOLD}⚠  $ENV_FILE now holds the main server's database password and encryption${RESET}"
  echo -e "  ${YELLOW}${BOLD}   keys. Protect this server as you protect the main one.${RESET}"
  echo ""
  exit 0
fi

# ── Database migrations ────────────────────────────────────────────────────────
# The disaster-recovery drill restores each backup into a scratch database
# (<database>_drill) to prove the backup can be restored. The app's database
# user owns only its own database, so root grants it that one more. Run on
# every install and redeploy: it is idempotent, and it is how a server
# installed before the drill had a restore test gets it. A failure only means
# the drill reports its restore test as not performed.
if ! $COMPOSE exec -T db-primary sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql --protocol=TCP -h 127.0.0.1 -uroot -e "GRANT ALL PRIVILEGES ON \`${MYSQL_DATABASE}\\_drill\`.* TO \`${MYSQL_USER}\`@\`%\`"' >/dev/null 2>&1; then
  warn "Could not grant the drill's scratch database to the app; the DR drill will skip its restore test."
fi

# A standby server follows this database through the app (the /ws/standby
# link), signing in with the application's own account, so that account needs
# the right to read the change stream (and FLUSH_TABLES, which a consistent
# first copy needs). The stream holds nothing the app cannot already read. A
# failure only means a standby cannot be paired.
if ! $COMPOSE exec -T db-primary sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql --protocol=TCP -h 127.0.0.1 -uroot -e "GRANT REPLICATION SLAVE, FLUSH_TABLES ON *.* TO \`${MYSQL_USER}\`@\`%\`"' >/dev/null 2>&1; then
  warn "Could not grant the change stream to the app; a standby server cannot be paired."
fi

# A rerun against an existing database migrates real data; dump it first
# (OPS-14). A fresh database is skipped by the script itself.
info "Backing up existing databases before migrating..."
if ! $COMPOSE run --rm -T --no-deps -e MIGRATE_ISOLATED_TENANTS=true \
    app node src/scripts/preMigrationBackup.js; then
  die "The pre-migration backup failed, so nothing was migrated.
  Free space in the storage volume or fix the database credentials, then rerun
  the installer. Set PRE_MIGRATION_BACKUP=0 in .env.prod to skip the backup."
fi
info "Running database migrations before application startup..."
if ! $COMPOSE run --rm -T --no-deps -e MIGRATE_ISOLATED_TENANTS=true \
    app node src/scripts/migrate.js; then
  die "Database migration failed; the application remains stopped.
  Fix the reported database error and rerun the installer. If MySQL reported
  access denied after an old installer retry, restore the original .env.prod."
fi
log "Migrations applied."

# ── Resume or complete first-install bootstrap ────────────────────────────────
# seed.js is a development/demo fixture with fixed IDs, so an established ISP
# must never run it again. New env files carry a durable `pending` marker: if the
# installer is interrupted after migrations or halfway through the idempotent
# seed, the retry resumes it. Legacy env files with no marker are seeded only
# when the database was truly empty before migration.
plan_initial_bootstrap "$SAVED_BOOTSTRAP_STATE" "$DB_WAS_PRISTINE"

# A resumed bootstrap needs a discoverable initial password. Load it only for
# that narrow case (never for an established install). If a hand-written env has
# none and its database is still uninitialized, persist a new one atomically
# before seed.js hashes it. The value never appears in another process's argv.
if [[ "$RUN_INITIAL_SEED" == "1" || "$SAVED_BOOTSTRAP_STATE" == "seeded" ]]; then
  _ADMIN_PASSWORD_STATUS=0
  _SAVED_ADMIN_PASSWORD="$(get_env_value "$ENV_FILE" ADMIN_PASSWORD)" \
    || _ADMIN_PASSWORD_STATUS=$?
  if [[ "$_ADMIN_PASSWORD_STATUS" -eq 0 && -z "$_SAVED_ADMIN_PASSWORD" ]]; then
    _ADMIN_PASSWORD_STATUS=1
  fi
  if [[ "$_ADMIN_PASSWORD_STATUS" -eq 0 && -n "$_SAVED_ADMIN_PASSWORD" ]]; then
    ADMIN_PASSWORD="$_SAVED_ADMIN_PASSWORD"
  elif [[ "$RUN_INITIAL_SEED" == "1" && "$_ADMIN_PASSWORD_STATUS" -eq 1 ]]; then
    : "${ADMIN_PASSWORD:=$(gen_pass)}"
    set_env_value "$ENV_FILE" ADMIN_PASSWORD "$ADMIN_PASSWORD"
    log "Generated and securely saved an initial administrator password."
  elif [[ "$SAVED_BOOTSTRAP_STATE" == "seeded" && "$_ADMIN_PASSWORD_STATUS" -eq 1 ]]; then
    SHOW_INITIAL_ADMIN=0
    warn "Initial bootstrap finished previously, but ADMIN_PASSWORD is absent from $ENV_FILE."
    warn "Use the normal password-reset flow; no stored credential was changed."
  else
    die "Cannot read ADMIN_PASSWORD from $ENV_FILE; refusing to seed an unreachable administrator."
  fi
fi

if [[ "$RUN_INITIAL_SEED" == "1" ]]; then
  # Only your organization and its administrator. This used to run seed.js,
  # which created a "Demo ISP" tenant, admin@demo-isp.com, sample clients,
  # active 2025 contracts that were then back-billed, and an active NAS with
  # the secret 'testing123' (OPS-03).
  prompt ORG_NAME "Your organization (ISP) name" "My ISP"
  choose_country
  info "Creating your organization and administrator account..."
  # The app service receives ADMIN_PASSWORD through its 0600 env_file; the
  # non-secret values below are passed on the command line.
  $COMPOSE run --rm -T --no-deps \
    -e ADMIN_EMAIL="$EMAIL" -e ORG_NAME="$ORG_NAME" -e ORG_COUNTRY="$ORG_COUNTRY" \
    app node src/scripts/bootstrap.js
  set_env_value "$ENV_FILE" VIGABSS_INITIAL_ADMIN_EMAIL "$EMAIL"
  set_env_value "$ENV_FILE" VIGABSS_BOOTSTRAP_STATE seeded
  SAVED_BOOTSTRAP_STATE="seeded"
  log "Organization and administrator created."
else
  info "Existing application data detected — skipping the initial bootstrap."
fi

# Only now expose the application listeners and reverse proxy.
info "Starting the complete VigaBSS stack..."
$COMPOSE up -d || containers_failed
# `up -d` leaves an unchanged running service alone, so an nginx still running
# a TLS bootstrap's ACME-only config would survive it (SUP-05). Recreate it so
# it starts from the production nginx.conf and the certificates now in place.
if [[ "$USE_HOST_NGINX" != "1" ]]; then
  $COMPOSE up -d --no-deps --force-recreate nginx || containers_failed
fi
log "Containers started."

# ── Wait for app readiness ─────────────────────────────────────────────────────
# Use Node, which is guaranteed to exist in the runtime image. `wget` disappeared
# when the image moved from Alpine to bookworm-slim and made the old probe fail
# silently. Readiness (not mere process liveness) verifies DB, Redis, schema, and
# the enabled SNMP listener before the installer reports success.
MAX_APP_WAIT_ITERATIONS=30  # 30 × 2 s = 60 seconds
info "Waiting for the app readiness probe (up to 60 seconds)..."
for i in $(seq 1 "$MAX_APP_WAIT_ITERATIONS"); do
  if $COMPOSE exec -T app node -e \
      "fetch('http://127.0.0.1:3000/health/ready', { signal: AbortSignal.timeout(5000) }).then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))" \
      >/dev/null 2>&1; then
    log "App container is ready."
    break
  fi
  if [[ $i -eq $MAX_APP_WAIT_ITERATIONS ]]; then
    die "App readiness probe is still failing after 60 seconds.
  Check logs with: $COMPOSE logs --tail=100 app"
  fi
  sleep 2
done

# ── Probe HTTPS through nginx ──────────────────────────────────────────────────
# The app probe above bypasses nginx. A TLS bootstrap that failed used to leave
# nginx answering 404 on :80 with nothing on :443 while this script printed
# success (SUP-05). Check the public path end to end before claiming it works.
MAX_HTTPS_WAIT_ITERATIONS=15  # 15 × 2 s = 30 seconds
info "Checking HTTPS through nginx..."
for i in $(seq 1 "$MAX_HTTPS_WAIT_ITERATIONS"); do
  if curl -fksS -o /dev/null --max-time 5 \
      --resolve "${DOMAIN}:443:127.0.0.1" "https://${DOMAIN}/health/ready"; then
    log "HTTPS is answering through nginx."
    break
  fi
  if [[ $i -eq $MAX_HTTPS_WAIT_ITERATIONS ]]; then
    die "The app is ready but HTTPS through nginx is not answering on this host.
  Check: $COMPOSE logs --tail=50 nginx   (host nginx: systemctl status nginx)
  Then:  $COMPOSE up -d --force-recreate nginx"
  fi
  sleep 2
done

# ── Updates from the web interface ────────────────────────────────────────────
# Settings → Version → "Update now" needs the host's deploy agent, a systemd
# timer outside Docker. Until now only `redeploy` installed it, so a new server
# showed an update screen that could not update until someone ran a command on
# the host. The installer turns it on with redeploy's own routine, from the
# checkout, so there is one implementation. VIGABSS_DEPLOY_AGENT=0 in .env.prod
# still opts out, and a host without systemd is skipped. Never fatal: the
# install is complete without it and `sudo redeploy` installs it later.
info "Turning on updates from the web interface..."
if [[ -f "$INSTALL_DIR/redeploy.sh" ]]; then
  if ! (
    set +u
    export VIGABSS_LIB_ONLY=1 VIGABSS_DIR="$INSTALL_DIR"
    # shellcheck source=/dev/null
    source "$INSTALL_DIR/redeploy.sh"
    install_deploy_agent
  ); then
    warn "Could not turn on updates from the web interface. Run: sudo redeploy"
  fi
else
  warn "redeploy.sh not found in $INSTALL_DIR — updates from the web interface stay off."
fi

# ── Summary ────────────────────────────────────────────────────────────────────
echo ""
echo -e "${GREEN}${BOLD}══════════════════════════════════════════════════════════════════════${RESET}"
echo -e "${GREEN}${BOLD}  ✅  VigaBSS ${VIGABSS_VERSION} is installed and running!${RESET}"
echo -e "${GREEN}${BOLD}══════════════════════════════════════════════════════════════════════${RESET}"
echo ""
echo -e "  ${BOLD}URL${RESET}           https://${DOMAIN}"
echo -e "  ${BOLD}API Docs${RESET}      https://${DOMAIN}/api/docs"
echo -e "  ${BOLD}Swagger UI${RESET}    https://${DOMAIN}/api/docs"
echo ""
echo -e "  ${BOLD}Install directory${RESET}  $INSTALL_DIR"
echo -e "  ${BOLD}Environment file${RESET}   $ENV_FILE"
echo -e "  ${BOLD}CLI wrapper${RESET}        $VIGABSS_BIN"
if [[ "$USE_HOST_NGINX" == "1" ]]; then
  echo ""
  echo -e "  ${BOLD}Nginx mode${RESET}         Host nginx (system service)"
  echo -e "  ${BOLD}App port${RESET}           localhost:8080 → Docker app container"
  echo -e "  ${BOLD}Nginx config${RESET}       /etc/nginx/conf.d/vigabss.conf"
  echo -e "  ${BOLD}Cert reload${RESET}        Cron: nginx -s reload every 6 hours"
fi
echo ""
echo -e "  ${BOLD}Next steps:${RESET}"
echo -e "   1. Open https://${DOMAIN} in your browser"
if [[ "$SHOW_INITIAL_ADMIN" == "1" ]]; then
  echo -e "   2. Sign in with the administrator email and password shown at the end of"
  echo -e "      this output. You will be asked to choose a new password right away."
else
  echo -e "   2. Existing administrator credentials were left unchanged"
  echo -e "      (use the current password or the normal password-reset flow)"
fi
echo -e "   3. Configure SMTP in Settings → Organization → Email"
echo -e "   4. Fill in your ISP organization details"
echo ""
echo -e "  ${BOLD}Management commands (via the vigabss wrapper):${RESET}"
echo -e "   vigabss logs -f               # stream all container logs"
echo -e "   vigabss ps                    # show container status"
echo -e "   vigabss stop                  # stop containers (keeps data volumes)"
echo -e "   vigabss down                  # stop and remove containers"
echo -e "   vigabss restart               # restart all containers"
echo -e "   vigabss pull && vigabss up -d # fetch the published image and start"
echo -e "   vigabss exec app bash         # open a shell in the app container"
echo ""
echo -e "  ${BOLD}Update VigaBSS:${RESET}"
echo -e "   sudo redeploy                 # newest release + its image, migrate, verify"
echo ""
echo -e "  ${YELLOW}${BOLD}⚠  Store $ENV_FILE securely — it contains all generated credentials.${RESET}"
echo -e "  ${YELLOW}${BOLD}⚠  Admin IP protection is initially off; configure and activate it in Security & Access Control.${RESET}"
echo ""

# The sign-in details go last, so they are what is left on the screen when the
# installer ends instead of scrolling away above the command list.
if [[ "$SHOW_INITIAL_ADMIN" == "1" ]]; then
  # Installs bootstrapped by an older installer (seed.js) log in as the demo
  # address; newer ones recorded the administrator's own email.
  _INITIAL_ADMIN_EMAIL="$(get_env_value "$ENV_FILE" VIGABSS_INITIAL_ADMIN_EMAIL 2>/dev/null || true)"
  echo -e "${GREEN}${BOLD}══════════════════════════════════════════════════════════════════════${RESET}"
  echo -e "  ${BOLD}YOUR FIRST SIGN-IN${RESET}"
  echo ""
  echo -e "      ${BOLD}Address       :${RESET} https://${DOMAIN}"
  echo -e "      ${BOLD}Admin email   :${RESET} ${_INITIAL_ADMIN_EMAIL:-admin@demo-isp.com}"
  echo -e "      ${BOLD}Admin password:${RESET} ${ADMIN_PASSWORD}"
  echo ""
  echo -e "  ${YELLOW}Write the password down now. It is shown only this once and is no longer${RESET}"
  echo -e "  ${YELLOW}kept in ${ENV_FILE}. You choose a new one at your first sign-in.${RESET}"
  echo -e "${GREEN}${BOLD}══════════════════════════════════════════════════════════════════════${RESET}"
  echo ""
fi

# Mark one-time bootstrap instructions complete only after printing them. If an
# SSH session dies earlier, `seeded` survives and the next run displays the
# saved initial credential without rerunning demo data.
if [[ "$SAVED_BOOTSTRAP_STATE" == "seeded" ]]; then
  set_env_value "$ENV_FILE" VIGABSS_BOOTSTRAP_STATE complete
  SAVED_BOOTSTRAP_STATE="complete"
  # The initial password has been shown; do not leave it in plain text on disk.
  if ! remove_env_key "$ENV_FILE" ADMIN_PASSWORD; then
    warn "Could not remove ADMIN_PASSWORD from $ENV_FILE; delete that line by hand after logging in."
  fi
fi

# The end of the block opened at the top. Nothing may follow it.
exit 0
}

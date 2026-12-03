#!/usr/bin/env bash
#
# VigaBSS portal agent — the certificate for the customer portal's own name.
#
# The install operator can give the customer portal a DNS name of its own
# (Settings → portal_domain; src/services/portalDomain.js). The application
# cannot ask for a certificate: it leaves the name in a file in its container.
# The deploy agent finds that file on its next run and starts this script,
# which adds the name to this server's certificate.
#
#   /tmp/vigabss-portal-name         the name, or "-" for "no portal name"
#   /tmp/vigabss-portal-name-error   why the last attempt did nothing, shown on
#                                    the settings page
#
# The application asks again every hour while a name is set, so this script is
# also what notices a name whose DNS record was made later, and a name that no
# longer leads here.
#
# What it does with a name:
#   - already in the certificate, with a month or more left: nothing;
#   - the name reaches this server: one certificate for the installation's
#     name and the portal's name, put in place of the current one;
#   - the name does not reach this server: nothing, and the page says so.
#     One exception: when the certificate holds the name and has under a month
#     left, renewing it with the name would fail and take the installation's
#     own name down with it, so the certificate is renewed without the name.
# With "-" the certificate goes back to the installation's name alone.
#
# The name is the one thing read from the container. It is accepted only as a
# plain host name, and a certificate is asked for only after the name is seen
# to reach THIS server: the worst a compromised application can do is ask for
# a certificate for a name that already points here.
#
set -euo pipefail

main() {
  local script_path script_dir app_dir compose_file env_file name main_host email cert live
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
  compose_file="$app_dir/docker-compose.prod.yml"
  env_file="$app_dir/.env.prod"
  [[ -f "$compose_file" && -f "$env_file" ]] || { echo "portal-agent: $app_dir is not an installation" >&2; exit 1; }

  dc() { docker compose -f "$compose_file" --env-file "$env_file" "$@"; }
  env_value() {
    { grep -E "^[[:space:]]*(export[[:space:]]+)?$1[[:space:]]*=" "$env_file" || true; } | tail -n1 | cut -d= -f2- | tr -d '\r"'"'"' \t'
  }
  # Ends the request. With words, they are shown on the settings page.
  answer() {
    if [[ -n "${1:-}" ]]; then
      echo "portal-agent: $1" >&2
      printf '%s' "$1" | dc exec -T app sh -c 'cat > /tmp/vigabss-portal-name-error; rm -f /tmp/vigabss-portal-name' >/dev/null 2>&1 || true
    else
      dc exec -T app rm -f /tmp/vigabss-portal-name /tmp/vigabss-portal-name-error >/dev/null 2>&1 || true
    fi
  }
  # Does a name reach THIS server? A random word is put where the web server
  # serves certificate challenges and asked for by that name.
  name_reaches_here() {
    local token reply
    token="$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')"
    printf '%s' "$token" | dc run --rm --no-deps -T --entrypoint sh certbot -c \
      'mkdir -p /var/www/certbot/.well-known/acme-challenge && cat > /var/www/certbot/.well-known/acme-challenge/vigabss-name-check' >/dev/null 2>&1 || return 1
    reply="$(curl -fsS --max-time 10 "http://$1/.well-known/acme-challenge/vigabss-name-check" 2>/dev/null || true)"
    [[ "$reply" == "$token" ]]
  }
  # One certificate for the names given, in place of the current one.
  certificate_for() {
    local -a names=()
    local host
    for host in "$@"; do names+=(-d "$host"); done
    dc run --rm --no-deps -T --entrypoint certbot certbot certonly --webroot --webroot-path /var/www/certbot \
      --cert-name "$main_host" "${names[@]}" --renew-with-new-domains --email "$email" --agree-tos --non-interactive >/dev/null 2>&1 || return 1
    [[ -f "$live/fullchain.pem" && -f "$live/privkey.pem" ]] || return 1
    install -m 0644 "$live/fullchain.pem" "$cert"
    install -m 0640 "$live/privkey.pem" "$app_dir/nginx/certs/privkey.pem"
    dc exec -T nginx nginx -s reload >/dev/null 2>&1 || true
  }
  holds() { openssl x509 -noout -checkhost "$1" -in "$cert" 2>/dev/null | grep -q 'does match'; }
  month_left() { openssl x509 -noout -checkend 2592000 -in "$cert" >/dev/null 2>&1; }
  extra_names() { openssl x509 -noout -ext subjectAltName -in "$cert" 2>/dev/null | grep -o 'DNS:[^, ]*' | grep -vxF "DNS:$main_host" | grep -q .; }

  dc exec -T app test -f /tmp/vigabss-portal-name >/dev/null 2>&1 || exit 0
  name="$(dc exec -T app cat /tmp/vigabss-portal-name 2>/dev/null | head -n1 | tr -d '\r\n \t' || true)"
  main_host="$(env_value DOMAIN)"
  email="$(env_value CERTBOT_EMAIL)"
  cert="$app_dir/nginx/certs/fullchain.pem"
  live="$app_dir/nginx/letsencrypt/live/$main_host"

  if [[ "$name" != "-" && ! "$name" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]]; then
    answer 'That is not a host name.'
    exit 0
  fi
  if [[ -f /etc/nginx/conf.d/vigabss.conf ]]; then
    answer "This server is behind the host's own web server, where a second name has to be added by hand. A portal name is not set up automatically here."
    exit 0
  fi
  if [[ -z "$email" || ! "$main_host" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$ || ! -f "$live/fullchain.pem" ]]; then
    answer "This server's certificate is not from Let's Encrypt, so a name cannot be added to it."
    exit 0
  fi

  if [[ "$name" == "-" ]]; then
    if extra_names && ! certificate_for "$main_host"; then
      echo "portal-agent: the portal's name could not be taken out of the certificate; it is tried again at the next renewal" >&2
    fi
    answer
    exit 0
  fi

  if [[ "$name" == "${main_host,,}" ]]; then
    answer "That is this installation's own name."
    exit 0
  fi
  if holds "$name" && month_left; then
    answer
    exit 0
  fi
  if ! name_reaches_here "$name"; then
    if holds "$name"; then
      # Under a month left, and the name leads elsewhere: renewing with it
      # would fail for the installation's own name as well.
      if certificate_for "$main_host"; then
        answer "$name no longer leads to this server, so it was taken out of the certificate. Point it at this server's IP address; it is checked again every hour."
      else
        answer "$name no longer leads to this server, and the certificate could not be renewed without it. Point it at this server's IP address."
      fi
    else
      answer "$name does not lead to this server yet. Point it at this server's IP address; it is checked again every hour."
    fi
    exit 0
  fi
  echo "portal-agent: $name points at this server; adding it to the certificate"
  if ! certificate_for "$main_host" "$name"; then
    answer "No certificate could be obtained for $name. It is tried again in an hour."
    exit 0
  fi
  echo "portal-agent: the certificate now covers $name"
  answer
}

# The whole script is read before any of it runs: redeploy replaces this file
# while it may be executing.
main "$@"; exit

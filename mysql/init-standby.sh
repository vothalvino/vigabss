#!/usr/bin/env bash
# =============================================================================
# VigaBSS — make this database a standby copy of a main server
#
# Run by install.sh on a standby server, inside the db-primary container, once
# the standby program is up (it carries the link to the main server):
#
#   docker compose exec -T db-primary bash -s < mysql/init-standby.sh
#
# What it does:
#   1. Waits for the link to the main server's database
#   2. Copies the application database through it, with its GTID position
#   3. Points this database at the main one (GTID auto-positioning), limited
#      to the application database
#   4. Turns off the scheduled events here (they run on the main server) and
#      makes this database read-only, persistently
#
# Safe to run again: a database that already follows is left alone, and a copy
# that was interrupted is started over. A database that holds data and was not
# being seeded by this script is refused, never overwritten.
#
# Environment (already in the container): MYSQL_ROOT_PASSWORD, MYSQL_DATABASE,
# MYSQL_USER, MYSQL_PASSWORD. The application account has the same name and
# password as on the main server; pairing set that up.
#   STANDBY_LINK_HOST / STANDBY_LINK_PORT   where the link listens (app:3307)
# =============================================================================

set -euo pipefail

LINK_HOST="${STANDBY_LINK_HOST:-app}"
LINK_PORT="${STANDBY_LINK_PORT:-3307}"
DATABASE="${MYSQL_DATABASE:?MYSQL_DATABASE must be set}"
APP_USER="${MYSQL_USER:?MYSQL_USER must be set}"
MARKER="/var/lib/mysql/.standby-seeding"

# Passwords travel in MYSQL_PWD or in SQL on standard input, never in a
# command line: a container's argv is readable from the host's /proc.
root() { MYSQL_PWD="${MYSQL_ROOT_PASSWORD}" mysql -u root --protocol=SOCKET "$@"; }
main() { MYSQL_PWD="${MYSQL_PASSWORD}" "$1" -h "${LINK_HOST}" -P "${LINK_PORT}" -u "${APP_USER}" --protocol=TCP "${@:2}"; }

# ── An id of its own ─────────────────────────────────────────────────────────
# Every server in a replication chain needs a different id, and MySQL refuses
# to follow a server that has its own. A standby starts from the same
# configuration file as a main server (id 1; the main server's local replica
# is 2), so it gets another one here: derived from the identity MySQL made for
# this data folder, 1000 or above, and kept across restarts.
OWN_ID_SET=0
if (( "$(root -N -B -e 'SELECT @@server_id')" < 1000 )); then
  root <<SQL
SET @own_id := 1000 + (CRC32(@@server_uuid) % 4000000000);
SET PERSIST server_id = @own_id;
SQL
  OWN_ID_SET=1
fi

if [[ -n "$(root -N -B -e 'SHOW REPLICA STATUS' 2>/dev/null)" ]]; then
  if [[ "${OWN_ID_SET}" == "1" ]]; then
    # Set up before standbys got an id of their own: it could not follow.
    root -e 'STOP REPLICA; START REPLICA;'
    echo "[init-standby] This database now has its own server id and follows the main server again."
    exit 0
  fi
  echo "[init-standby] This database already follows a main server; nothing to do."
  exit 0
fi

TABLES="$(root -N -B -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = '${DATABASE}'")"
if (( TABLES > 0 )) && [[ ! -e "${MARKER}" ]]; then
  echo "[init-standby] error: the database '${DATABASE}' already holds ${TABLES} tables." >&2
  echo "               A standby starts empty; this script never overwrites existing data." >&2
  exit 1
fi

echo "[init-standby] Waiting for the link to the main server at ${LINK_HOST}:${LINK_PORT} ..."
for attempt in $(seq 1 40); do
  if main mysql -N -B -e 'SELECT 1' >/dev/null 2>&1; then break; fi
  if (( attempt == 40 )); then
    echo "[init-standby] error: the main server's database did not answer through the link." >&2
    echo "               Check that this standby is still listed as paired on the main server." >&2
    exit 1
  fi
  sleep 3
done

# ── Copy ─────────────────────────────────────────────────────────────────────
# The dump carries the main server's GTID position, so following resumes
# exactly where the copy was taken. This server's own history is cleared first
# or that position could not be set.
echo "[init-standby] Copying the database from the main server ..."
touch "${MARKER}"
root <<SQL
DROP DATABASE IF EXISTS \`${DATABASE}\`;
CREATE DATABASE \`${DATABASE}\`;
RESET BINARY LOGS AND GTIDS;
SQL
main mysqldump --single-transaction --set-gtid-purged=ON --no-tablespaces \
     --routines --triggers --events --hex-blob --databases "${DATABASE}" 2>/tmp/init-standby.err \
  | root || {
    # The reason only: the statement the client was on can hold row data.
    grep -m1 -E '^(mysqldump: |ERROR )' /tmp/init-standby.err >&2 || true
    echo "[init-standby] error: the copy did not complete. Run the installer again to start it over." >&2
    exit 1
  }

# ── Follow ───────────────────────────────────────────────────────────────────
echo "[init-standby] Starting to follow the main server ..."
root <<SQL
GRANT REPLICATION CLIENT ON *.* TO \`${APP_USER}\`@\`%\`;
CHANGE REPLICATION SOURCE TO
  SOURCE_HOST           = '${LINK_HOST}',
  SOURCE_PORT           = ${LINK_PORT},
  SOURCE_USER           = '${APP_USER}',
  SOURCE_PASSWORD       = '${MYSQL_PASSWORD}',
  SOURCE_AUTO_POSITION  = 1,
  GET_SOURCE_PUBLIC_KEY = 1,
  SOURCE_CONNECT_RETRY  = 10,
  SOURCE_RETRY_COUNT    = 4000000;
CHANGE REPLICATION FILTER REPLICATE_DO_DB = (\`${DATABASE}\`);
SQL

# Events copied by the dump would run here too. Those that arrive later by
# replication are already disabled on a replica; make the copied ones match.
root -N -B -e "SELECT event_name FROM information_schema.events WHERE event_schema = '${DATABASE}' AND status = 'ENABLED'" \
  | while IFS= read -r event; do
      root -e "ALTER EVENT \`${DATABASE}\`.\`${event}\` DISABLE ON REPLICA"
    done

# MySQL is told not to start following by itself: the limit to the application
# database above is not kept across a restart. The standby agent starts it,
# with the limit in place (mysql/keep-following.sh).
root <<SQL
START REPLICA;
SET PERSIST super_read_only = ON;
SET PERSIST_ONLY skip_replica_start = ON;
SQL
rm -f "${MARKER}"

sleep 3
root -e 'SHOW REPLICA STATUS\G' | grep -E '(Replica_IO_Running|Replica_SQL_Running|Seconds_Behind_Source):' || true
echo "[init-standby] Done."

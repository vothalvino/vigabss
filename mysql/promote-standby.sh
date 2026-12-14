#!/usr/bin/env bash
# =============================================================================
# VigaBSS standby: stop following and open this database for changes
# =============================================================================
# Run by the host's standby agent (standby-agent.sh) inside the standby's
# database container when the install operator asks, on the standby's page, to
# make this server the main server:
#
#     docker compose exec -T db-primary bash -s < mysql/promote-standby.sh
#
# What it does:
#   - applies every change already received from the main server, then stops
#     following and forgets the main server;
#   - turns off read-only, now and for every later start;
#   - turns the scheduled database events back on (they are kept off on a copy).
#
# Safe to run again: each step is a no-op on a database that is already open.
# =============================================================================
set -euo pipefail

DATABASE="${MYSQL_DATABASE:?MYSQL_DATABASE must be set}"

# The password travels in MYSQL_PWD, never in a command line: a container's
# argv is readable from the host's /proc.
root() { MYSQL_PWD="${MYSQL_ROOT_PASSWORD}" mysql -u root --protocol=SOCKET "$@"; }

if [[ -n "$(root -N -B -e 'SHOW REPLICA STATUS' 2>/dev/null)" ]]; then
  # Stop receiving, then let what was already received finish applying, so
  # nothing that reached this server is thrown away.
  echo "[promote-standby] Applying the changes already received ..."
  root -e 'STOP REPLICA IO_THREAD'
  for _ in $(seq 1 60); do
    STATUS="$(root -e 'SHOW REPLICA STATUS\G')"
    grep -q 'Replica_SQL_Running: Yes' <<<"${STATUS}" || break
    grep -q 'Replica_SQL_Running_State: .*has read all relay log' <<<"${STATUS}" && break
    sleep 2
  done
  root <<SQL
STOP REPLICA;
RESET REPLICA ALL;
SQL
fi

echo "[promote-standby] Opening the database for changes ..."
root <<SQL
CHANGE REPLICATION FILTER REPLICATE_DO_DB = ();
SET GLOBAL super_read_only = OFF;
SET GLOBAL read_only = OFF;
RESET PERSIST IF EXISTS super_read_only;
RESET PERSIST IF EXISTS read_only;
RESET PERSIST IF EXISTS skip_replica_start;
SQL

root -N -B -e "SELECT event_name FROM information_schema.events WHERE event_schema = '${DATABASE}' AND status LIKE '%SIDE_DISABLED'" \
  | while IFS= read -r event; do
      root -e "ALTER EVENT \`${DATABASE}\`.\`${event}\` ENABLE"
    done

echo "[promote-standby] Done."

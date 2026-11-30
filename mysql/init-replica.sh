#!/usr/bin/env bash
# =============================================================================
# VigaBSS 0.1.0-alpha.58 — MySQL Replication Initialisation Script
# Runs once inside the db-replica container on first start.
#
# What it does:
#   1. Waits for the primary to be accepting connections
#   2. Creates the replication user on the primary (idempotent)
#   3. Copies every application database from the primary (its binary logs
#      only go back a week, so a replica added later cannot replay history)
#   4. Points this replica at the primary using GTID auto-positioning
#   5. Makes this replica read-only, persistently
#
# Environment variables (set by docker-compose.prod.yml):
#   MYSQL_ROOT_PASSWORD  — password for the root user on both nodes
#   MYSQL_REPL_USER      — replication user to create (default: repl_user)
#   MYSQL_REPL_PASSWORD  — password for the replication user
# =============================================================================

set -euo pipefail

REPL_USER="${MYSQL_REPL_USER:-repl_user}"
REPL_PASS="${MYSQL_REPL_PASSWORD:?MYSQL_REPL_PASSWORD must be set}"
PRIMARY_HOST="db-primary"
PRIMARY_PORT=3306

# MYSQL_PWD, never -p<password>: this runs in a container, but a container
# process's argv is visible in the HOST's /proc (/proc/<pid>/cmdline is
# world-readable), so `-p"${MYSQL_ROOT_PASSWORD}"` exposed the root password to
# every local account on the box — repeatedly, in the wait loop below. The
# REPL_PASS interpolations further down are fine: they land in SQL fed over
# STDIN (the heredocs), which never appears in any argv.
export MYSQL_PWD="${MYSQL_ROOT_PASSWORD}"

echo "[init-replica] Waiting for primary at ${PRIMARY_HOST}:${PRIMARY_PORT} ..."
until mysqladmin ping -h "${PRIMARY_HOST}" -P "${PRIMARY_PORT}" \
      -u root --silent 2>/dev/null; do
  echo "[init-replica] Primary not ready — sleeping 3s ..."
  sleep 3
done
echo "[init-replica] Primary is up."

# ── 1. Create the replication user on the PRIMARY (idempotent) ─────────────
echo "[init-replica] Creating replication user '${REPL_USER}' on primary ..."
mysql -h "${PRIMARY_HOST}" -P "${PRIMARY_PORT}" \
      -u root --protocol=TCP <<-SQL
  CREATE USER IF NOT EXISTS '${REPL_USER}'@'%'
    IDENTIFIED WITH caching_sha2_password BY '${REPL_PASS}';
  GRANT REPLICATION SLAVE ON *.* TO '${REPL_USER}'@'%';
  FLUSH PRIVILEGES;
SQL

# ── 2. Seed this replica with a consistent copy of the primary ─────────────
# The dump carries the primary's GTID position (--set-gtid-purged=ON), so
# replication resumes exactly where the copy was taken. This server's own
# history (the image just created the database and user here) is cleared
# first, or that position could not be set.
echo "[init-replica] Copying the databases from the primary ..."
DATABASES="$(mysql -h "${PRIMARY_HOST}" -P "${PRIMARY_PORT}" -u root --protocol=TCP -N -B <<-SQL
  SELECT schema_name FROM information_schema.schemata
   WHERE schema_name NOT IN ('mysql', 'sys', 'information_schema', 'performance_schema')
SQL
)"
mysql -u root --protocol=SOCKET -e "RESET BINARY LOGS AND GTIDS;"
if [[ -n "${DATABASES}" ]]; then
  # shellcheck disable=SC2086  # one argument per database name
  mysqldump -h "${PRIMARY_HOST}" -P "${PRIMARY_PORT}" -u root --protocol=TCP \
        --single-transaction --set-gtid-purged=ON --routines --triggers --events \
        --hex-blob --databases ${DATABASES} \
    | mysql -u root --protocol=SOCKET
fi

# ── 3. Point this replica at the primary using GTID auto-positioning ───────
echo "[init-replica] Configuring replica ..."
mysql -u root --protocol=SOCKET <<-SQL
  CHANGE REPLICATION SOURCE TO
    SOURCE_HOST      = '${PRIMARY_HOST}',
    SOURCE_PORT      = ${PRIMARY_PORT},
    SOURCE_USER      = '${REPL_USER}',
    SOURCE_PASSWORD  = '${REPL_PASS}',
    SOURCE_AUTO_POSITION = 1,
    GET_SOURCE_PUBLIC_KEY = 1;
  START REPLICA;
  SET PERSIST super_read_only = ON;
SQL

echo "[init-replica] Replication started. Checking status ..."
mysql -u root --protocol=SOCKET \
      -e "SHOW REPLICA STATUS\G" | grep -E "(Replica_IO|Replica_SQL|Seconds_Behind)"

echo "[init-replica] Done."

#!/usr/bin/env bash
# =============================================================================
# VigaBSS standby: keep this database following the main server
# =============================================================================
# Run by the host's standby agent (standby-agent.sh) inside the standby's
# database container, every time its timer fires:
#
#     docker compose exec -T db-primary bash -s < mysql/keep-following.sh
#
# MySQL forgets two things a standby depends on:
#   - the limit to the application database is not kept across a restart of
#     MySQL, so following would resume with everything the main server logs;
#   - the files of changes received but not yet applied are named after the
#     container unless told otherwise, so a container made anew (an update
#     does that) cannot find them and refuses to follow at all.
#
# So MySQL is told never to start following by itself, and this script starts
# it: with the limit in place, and after clearing the received-changes files
# when MySQL cannot read them. Nothing is lost by clearing them: following is
# by GTID position, so they are fetched again.
#
# Does nothing on a database that follows nobody, one that is being copied, and
# one whose following stopped on an error: that is for the operator to see.
# =============================================================================
set -euo pipefail

DATABASE="${MYSQL_DATABASE:?MYSQL_DATABASE must be set}"
MARKER="/var/lib/mysql/.standby-seeding"

# The password travels in MYSQL_PWD, never in a command line: a container's
# argv is readable from the host's /proc.
root() { MYSQL_PWD="${MYSQL_ROOT_PASSWORD}" mysql -u root --protocol=SOCKET "$@"; }

[[ -e "${MARKER}" ]] && exit 0
STATUS="$(root -e 'SHOW REPLICA STATUS\G' 2>/dev/null || true)"
[[ -n "${STATUS}" ]] || exit 0
field() { sed -n "s/^ *$1: //p" <<<"${STATUS}" | head -n 1; }

if [[ "$(root -N -B -e "SELECT COUNT(*) FROM performance_schema.persisted_variables WHERE variable_name = 'skip_replica_start'")" == "0" ]]; then
  root -e 'SET PERSIST_ONLY skip_replica_start = ON'
fi

SQL_RUNNING="$(field Replica_SQL_Running)"
IO_RUNNING="$(field Replica_IO_Running)"

if [[ "$(field Replicate_Do_DB)" != "${DATABASE}" ]]; then
  root <<SQL
STOP REPLICA SQL_THREAD;
CHANGE REPLICATION FILTER REPLICATE_DO_DB = (\`${DATABASE}\`);
SQL
  SQL_RUNNING="No"
  echo "[keep-following] Following is limited to the application database again."
fi

[[ "${SQL_RUNNING}" == "Yes" && "${IO_RUNNING}" != "No" ]] && exit 0
# Stopped on an error: starting it again would only fail the same way.
[[ -z "$(field Last_SQL_Error)" ]] || exit 0

if OUT="$(root -e 'START REPLICA' 2>&1)"; then
  echo "[keep-following] Following the main server."
  exit 0
fi
if grep -q 'ERROR 1872' <<<"${OUT}"; then
  root -e 'RESET REPLICA; START REPLICA'
  echo "[keep-following] The received changes could not be read; they were cleared and are fetched again."
  exit 0
fi
echo "[keep-following] error: following could not be started: $(head -n 1 <<<"${OUT}")" >&2
exit 1

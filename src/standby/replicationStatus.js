// =============================================================================
// VigaBSS standby — how the local copy of the database is doing
// =============================================================================

/**
 * Read SHOW REPLICA STATUS into the four facts the main server and the status
 * page show. `query` runs one statement and resolves to mysql2's [rows].
 */
async function readReplicationStatus(query) {
  const [rows] = await query('SHOW REPLICA STATUS');
  const row = rows[0];
  if (!row) {
    return { configured: false, io_running: false, sql_running: false, seconds_behind: null, last_error: 'This server is not set up to follow a main server' };
  }
  const behind = row.Seconds_Behind_Source;
  const error = row.Last_IO_Error || row.Last_SQL_Error || null;
  return {
    configured: true,
    io_running: row.Replica_IO_Running === 'Yes',
    sql_running: row.Replica_SQL_Running === 'Yes',
    seconds_behind: behind === null || behind === undefined ? null : Number(behind),
    // The database's own message can quote data; keep the error number and
    // the first line, which say what is wrong.
    last_error: error ? String(error).split('\n')[0].slice(0, 300) : null,
  };
}

module.exports = { readReplicationStatus };

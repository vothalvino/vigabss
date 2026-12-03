// =============================================================================
// Standby servers: tell somebody when one stops being a usable copy
// =============================================================================
// The Standby servers page shows a standby that disconnected, stopped
// following, fell behind or failed its backup, but only to a person who opens
// it. This sweep (scheduled task `standby_watch`) sends one message when a
// problem starts and one when it clears.
//
// Who is told: the infrastructure contact (ops_alert_email) when one is set,
// otherwise the install operators by email. The install operators also get a
// bell notification either way. Tenant staff are never told: a standby is the
// installation's business.
//
// One message per problem: ops_alert_deliveries holds a claim per standby and
// kind of problem. The claim is taken before sending and closed when the
// problem is gone, so the same problem coming back later is reported again.
// =============================================================================

const db = require('../config/database');
const config = require('../config');
const logger = require('../utils/logger').child({ service: 'standbyWatch' });
const { opsAlertRecipients } = require('./opsContact');

const DISCONNECTED_AFTER_SECONDS = 600;
const BEHIND_AFTER_SECONDS = 900;
const KINDS = ['disconnected', 'not_following', 'behind', 'backup', 'files', 'keys', 'version'];
// A standby updates itself within minutes of this server. Only after this
// long on another version is it worth a message.
const VERSION_AFTER_SECONDS = 60 * 60;

const keyOf = (id, kind) => `standby:${id}:${kind}`;
const minutes = (seconds) => Math.max(1, Math.round(seconds / 60));

/** The problems a paired standby has right now, each with the words to send. */
function problemsOf(row, now = Date.now(), main = {}) {
  const seen = row.last_seen_at || row.paired_at;
  const silentFor = seen ? (now - new Date(seen).getTime()) / 1000 : 0;
  if (silentFor > DISCONNECTED_AFTER_SECONDS) {
    return [{
      kind: 'disconnected',
      title: `Standby server "${row.name}" is not connected`,
      body: `The standby server "${row.name}" has not reported to the main server for ${minutes(silentFor)} minutes`
        + `${row.last_address ? ` (last address ${row.last_address})` : ''}. Until it reconnects it is falling behind, `
        + 'and a switch-over to it would lose the changes made since.',
    }];
  }
  // Never reported yet, or only just paired: nothing to judge.
  if (!row.last_seen_at) return [];

  const out = [];
  if (Number(row.io_running) !== 1 || Number(row.sql_running) !== 1) {
    out.push({
      kind: 'not_following',
      title: `Standby server "${row.name}" stopped following the database`,
      body: `The standby server "${row.name}" is connected but is no longer copying the main database.`
        + `${row.last_error ? ` It reports: ${row.last_error}` : ''}`,
    });
  } else if (Number(row.seconds_behind) > BEHIND_AFTER_SECONDS) {
    out.push({
      kind: 'behind',
      title: `Standby server "${row.name}" is behind`,
      body: `The standby server "${row.name}" is ${minutes(Number(row.seconds_behind))} minutes behind the main database.`,
    });
  }
  if (row.last_backup_error) {
    out.push({
      kind: 'backup',
      title: `Standby server "${row.name}" could not make its backup`,
      body: `The last backup on the standby server "${row.name}" failed: ${row.last_backup_error}`,
    });
  }
  if (row.last_files_error) {
    out.push({
      kind: 'files',
      title: `Standby server "${row.name}" could not copy the uploaded files`,
      body: `The standby server "${row.name}" could not copy the uploaded files: ${row.last_files_error}`,
    });
  }
  // Only a problem while this server runs the WireGuard server: without it
  // there are no keys a switch-over would need.
  if (row.wireguard_keys_error && config.wireguard?.serverEnabled) {
    out.push({
      kind: 'keys',
      title: `Standby server "${row.name}" does not hold the WireGuard keys`,
      body: `The standby server "${row.name}" could not copy the WireGuard keys: ${row.wireguard_keys_error}. `
        + 'After a switch-over to it the routers could not open their tunnels.',
    });
  }
  // `main.runningFor`: how long this server has run its version, in seconds.
  if (main.version && row.standby_version && row.standby_version !== main.version
      && main.runningFor > VERSION_AFTER_SECONDS) {
    out.push({
      kind: 'version',
      title: `Standby server "${row.name}" runs another version`,
      body: `The standby server "${row.name}" runs version ${row.standby_version}; this server runs ${main.version}. `
        + (main.channel === 'main'
          ? 'This server follows unreleased builds, and a standby can only update to a published release, so it cannot match. '
          : 'It should have updated itself by now. Its update may be failing: check that the standby can reach the release downloads. ')
        + 'After a switch-over it would start that other version on this database.',
    });
  }
  return out;
}

/** The install operators: the environment list when set, the stored flag otherwise. */
async function installOperators() {
  const ids = config.installOperatorUserIds || [];
  if (ids.length > 0) {
    const User = require('../models/User');
    const users = await Promise.all(ids.map((id) => User.findById(id, User.UNSCOPED)));
    return users.filter((u) => u && u.status === 'active').map((u) => ({ id: u.id, email: u.email }));
  }
  const [rows] = await db.query(
    "SELECT id, email FROM users WHERE is_install_operator = 1 AND role = 'admin' AND deleted_at IS NULL AND status = 'active'");
  return rows;
}

/** Take the claim for this problem. False when it was already reported. */
async function claim(key) {
  const [reopen] = await db.query(
    `UPDATE ops_alert_deliveries SET channel = 'email', sent_at = CURRENT_TIMESTAMP, resolved_at = NULL
      WHERE alert_key = ? AND resolved_at IS NOT NULL`, [key]);
  if (Number(reopen?.affectedRows) > 0) return true;
  const [insert] = await db.query(
    "INSERT IGNORE INTO ops_alert_deliveries (alert_key, channel) VALUES (?, 'email')", [key]);
  return Number(insert?.affectedRows) > 0;
}

/** Close the claim. True when there was an open one, so a problem just cleared. */
async function release(key) {
  const [done] = await db.query(
    'UPDATE ops_alert_deliveries SET resolved_at = UTC_TIMESTAMP() WHERE alert_key = ? AND resolved_at IS NULL', [key]);
  return Number(done?.affectedRows) > 0;
}

/** Send one message. Returns how many people or addresses took it. */
async function send({ standbyId, type, title, body }) {
  const Notification = require('../models/Notification');
  const messageOutbox = require('./messageOutbox');
  const text = `${body}\n\nSee Settings > Standby servers on the main server.`;

  const operators = await installOperators().catch((err) => {
    logger.warn({ err: err.message }, 'Could not read the install operators');
    return [];
  });
  const ops = await opsAlertRecipients();
  const emails = ops.length > 0 ? ops : operators.map((u) => u.email).filter(Boolean);

  let sent = 0;
  for (const user of operators) {
    try {
      await Notification.create({
        user_id: user.id, type, title, body: text, entity_type: 'standby_server', entity_id: standbyId,
      });
      sent += 1;
    } catch (err) {
      logger.warn({ err: err.message, userId: user.id }, 'Standby alert bell failed');
    }
  }
  for (const to of emails) {
    try {
      await messageOutbox.queueEmail({
        operationalRecipient: true, to, subject: title, text, sourceType: 'standby_alert',
      });
      sent += 1;
    } catch (err) {
      logger.warn({ err: err.message }, 'Standby alert email could not be queued');
    }
  }
  return sent;
}

/** One sweep over the paired standbys. */
async function check({ now = Date.now() } = {}) {
  const [rows] = await db.query(
    `SELECT id, name, paired_at, last_seen_at, last_address, io_running, sql_running, seconds_behind,
            last_error, last_backup_error, last_files_error, wireguard_keys_error, standby_version
       FROM standby_servers WHERE status = 'paired'`);

  let alerted = 0;
  let cleared = 0;
  for (const row of rows) {
    const problems = problemsOf(row, now, {
      version: require('../product').version,
      channel: require('./updateCheck').channel(),
      runningFor: process.uptime(),
    });
    const present = new Set(problems.map((p) => p.kind));

    for (const problem of problems) {
      const key = keyOf(row.id, problem.kind);
      if (!(await claim(key))) continue;
      const sent = await send({ standbyId: row.id, type: 'error', title: problem.title, body: problem.body });
      if (sent > 0) alerted += 1;
      else {
        // Nobody was reached: drop the claim so the next sweep tries again.
        await db.query('DELETE FROM ops_alert_deliveries WHERE alert_key = ?', [key]).catch(() => {});
        logger.error({ standbyId: row.id, kind: problem.kind }, 'Standby alert reached nobody');
      }
    }

    const gone = [];
    for (const kind of KINDS) {
      if (!present.has(kind) && await release(keyOf(row.id, kind))) gone.push(kind);
    }
    // A standby that went silent says nothing about its other problems, so
    // only report "back to normal" when nothing is wrong any more.
    if (gone.length > 0 && problems.length === 0) {
      cleared += 1;
      await send({
        standbyId: row.id, type: 'info',
        title: `Standby server "${row.name}" is back to normal`,
        body: `The standby server "${row.name}" is connected and following the main database again.`,
      });
    }
  }
  return { standbys: rows.length, alerted, cleared };
}

module.exports = { check, problemsOf, DISCONNECTED_AFTER_SECONDS, BEHIND_AFTER_SECONDS };

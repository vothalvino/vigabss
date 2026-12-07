'use strict';
// =============================================================================
// VigaBSS 5.0 — win-back campaigns: who they go to, and sending them
// =============================================================================
// A win-back campaign reaches former clients. Its list starts as the group the
// campaign names (everyone cancelled, cancelled lately, high value) and can be
// changed by hand: untick someone, add any client. Sending hands the list to
// the message campaign queue (campaignService), which is where marketing
// consent and the do-not-disturb list are enforced; what this file says about
// who can be contacted is a preview of that, never the rule itself.
// =============================================================================
const db = require('../config/database');
const WinbackCampaign = require('../models/WinbackCampaign');
const lifecycleService = require('./lifecycleService');
const campaignService = require('./campaignService');
const { ValidationError, ConflictError } = require('../utils/errors');

const MAX_RECIPIENTS = 2000;
const CHANNELS = ['email', 'sms', 'whatsapp'];
// A message in one of these states counts as having reached out to the client.
const CONTACTED = "'queued','sent','delivered','opened'";

const marks = (ids) => ids.map(() => '?').join(', ');

/** The channel the campaign sends on: its template's, or null without one. */
async function channelOf(campaign, orgId, exec = db.query.bind(db)) {
  if (!campaign.message_template_id) return null;
  const [rows] = await exec(
    `SELECT channel FROM message_templates
      WHERE id = ? AND deleted_at IS NULL AND is_active = 1
        AND (organization_id <=> ? OR organization_id IS NULL)`,
    [campaign.message_template_id, orgId ?? null],
  );
  const channel = rows[0]?.channel;
  return CHANNELS.includes(channel) ? channel : null;
}

async function savedIds(exec, orgId, campaignId) {
  const [rows] = await exec(
    'SELECT client_id FROM winback_campaign_recipients WHERE campaign_id = ? AND organization_id <=> ? ORDER BY client_id',
    [campaignId, orgId ?? null],
  );
  return rows.map((r) => Number(r.client_id));
}

/**
 * The campaign's list. Until someone saves a choice it is the campaign's
 * group; after that it is exactly the saved clients.
 */
async function recipients(orgId, campaignId) {
  const campaign = await WinbackCampaign.findByIdOrFail(campaignId, orgId);
  const channel = await channelOf(campaign, orgId);
  const exec = db.query.bind(db);
  let ids = await savedIds(exec, orgId, campaign.id);
  const saved = ids.length > 0;
  if (!saved) {
    const targets = await lifecycleService.winbackTargets(campaign.target_segment, orgId, { limit: MAX_RECIPIENTS });
    ids = targets.map((t) => Number(t.client_id));
  }
  if (!ids.length) {
    return { saved, channel, recipients: [], counts: { chosen: 0, can_contact: 0, contacted: 0, returned: 0 } };
  }

  const canContact = channel
    ? `(${campaignService.MARKETING_CONSENT_SQL} AND ${campaignService.NOT_DND_SQL})`
    : 'NULL';
  const [rows] = await exec(
    `SELECT c.id AS client_id, c.name, c.email, c.phone,
            ${canContact} AS can_contact,
            (SELECT MIN(COALESCE(cm.sent_at, cm.queued_at))
               FROM campaign_messages cm
               JOIN communication_campaigns cc ON cc.id = cm.campaign_id AND cc.deleted_at IS NULL
              WHERE cc.winback_campaign_id = ? AND cm.client_id = c.id
                AND cm.organization_id <=> c.organization_id
                AND cm.status IN (${CONTACTED})) AS contacted_at
       FROM clients c
      WHERE c.organization_id <=> ? AND c.deleted_at IS NULL AND c.id IN (${marks(ids)})
      ORDER BY c.name, c.id`,
    [...(channel ? [channel, channel] : []), campaign.id, orgId ?? null, ...ids],
  );

  // Came back: an active contract made after the campaign reached the client.
  const [contracts] = await exec(
    `SELECT co.client_id, MAX(co.created_at) AS latest
       FROM contracts co
      WHERE co.organization_id <=> ? AND co.deleted_at IS NULL AND co.status = 'active'
        AND co.client_id IN (${marks(ids)})
      GROUP BY co.client_id`,
    [orgId ?? null, ...ids],
  );
  const latest = new Map(contracts.map((r) => [Number(r.client_id), new Date(r.latest).getTime()]));

  const list = rows.map((r) => {
    const contactedAt = r.contacted_at || null;
    const destination = channel === 'email' ? r.email : r.phone;
    return {
      client_id: Number(r.client_id), name: r.name, email: r.email, phone: r.phone,
      // null = the campaign has no message yet, so nothing can be said.
      can_contact: channel ? Boolean(Number(r.can_contact)) && Boolean(destination) : null,
      contacted_at: contactedAt,
      returned: Boolean(contactedAt) && (latest.get(Number(r.client_id)) || 0) > new Date(contactedAt).getTime(),
    };
  });
  return {
    saved, channel, recipients: list,
    counts: {
      chosen: list.length,
      can_contact: list.filter((r) => r.can_contact).length,
      contacted: list.filter((r) => r.contacted_at).length,
      returned: list.filter((r) => r.returned).length,
    },
  };
}

function cleanIds(clientIds) {
  if (!Array.isArray(clientIds)) throw new ValidationError('client_ids must be a list');
  const ids = [...new Set(clientIds.map(Number))];
  if (ids.some((n) => !Number.isSafeInteger(n) || n <= 0)) {
    throw new ValidationError('client_ids must be a list of client numbers', [{ field: 'client_ids', message: 'Invalid' }]);
  }
  if (ids.length > MAX_RECIPIENTS) {
    throw new ValidationError(`A win-back campaign can have at most ${MAX_RECIPIENTS} clients`);
  }
  return ids;
}

async function replaceRecipients(conn, orgId, campaignId, ids) {
  if (ids.length) {
    const [found] = await conn.query(
      `SELECT id FROM clients WHERE organization_id <=> ? AND deleted_at IS NULL AND id IN (${marks(ids)})`,
      [orgId ?? null, ...ids],
    );
    if (found.length !== ids.length) {
      throw new ValidationError('client_ids names a client that does not exist in this organization', [{ field: 'client_ids', message: 'Unknown client' }]);
    }
  }
  await conn.query('DELETE FROM winback_campaign_recipients WHERE campaign_id = ? AND organization_id <=> ?', [campaignId, orgId ?? null]);
  for (const clientId of ids) {
    await conn.query(
      'INSERT INTO winback_campaign_recipients (campaign_id, client_id, organization_id) VALUES (?, ?, ?)',
      [campaignId, clientId, orgId ?? null],
    );
  }
}

/** Save exactly these clients as the campaign's list. */
async function setRecipients(orgId, campaignId, clientIds) {
  const ids = cleanIds(clientIds);
  const campaign = await WinbackCampaign.findByIdOrFail(campaignId, orgId);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('SELECT id FROM winback_campaigns WHERE id = ? AND organization_id <=> ? AND deleted_at IS NULL FOR UPDATE', [campaign.id, orgId ?? null]);
    await replaceRecipients(conn, orgId, campaign.id, ids);
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
  return recipients(orgId, campaign.id);
}

/**
 * Send the campaign's message to its list. Only clients not yet reached by
 * this campaign get it, so pressing Send again after adding people reaches the
 * new ones only. Who actually receives it is decided by the message queue:
 * marketing consent for the channel, not on the do-not-disturb list, and a
 * destination on file.
 */
async function send(orgId, campaignId, userId) {
  const campaign = await WinbackCampaign.findByIdOrFail(campaignId, orgId);
  const channel = await channelOf(campaign, orgId);
  if (!channel) {
    throw new ValidationError('Choose an active email, SMS or WhatsApp message template for this campaign before sending');
  }
  await campaignService.assertUsableTemplate(orgId, channel, campaign.message_template_id);

  const conn = await db.getConnection();
  let sendId;
  let chosen;
  try {
    await conn.beginTransaction();
    await conn.query('SELECT id FROM winback_campaigns WHERE id = ? AND organization_id <=> ? AND deleted_at IS NULL FOR UPDATE', [campaign.id, orgId ?? null]);
    const [[running]] = await conn.query(
      `SELECT COUNT(*) AS total FROM communication_campaigns
        WHERE winback_campaign_id = ? AND organization_id <=> ? AND deleted_at IS NULL AND status IN ('draft', 'sending')`,
      [campaign.id, orgId ?? null],
    );
    if (Number(running.total) > 0) throw new ConflictError('This campaign is still sending; wait for it to finish');

    let ids = await savedIds(conn.query.bind(conn), orgId, campaign.id);
    if (!ids.length) {
      // Nobody chose: the campaign's group becomes its list.
      const targets = await lifecycleService.winbackTargets(campaign.target_segment, orgId, { limit: MAX_RECIPIENTS });
      ids = targets.map((t) => Number(t.client_id));
      await replaceRecipients(conn, orgId, campaign.id, ids);
    }
    if (!ids.length) throw new ValidationError('This campaign has no clients to send to');
    chosen = ids.length;

    const [res] = await conn.query(
      `INSERT INTO communication_campaigns (organization_id, name, channel, status, template_id, winback_campaign_id, created_by)
       VALUES (?, ?, ?, 'draft', ?, ?, ?)`,
      [orgId ?? null, String(campaign.name).slice(0, 200), channel, campaign.message_template_id, campaign.id, userId ?? null],
    );
    sendId = res.insertId;
    await conn.query(
      "UPDATE winback_campaigns SET status = 'active' WHERE id = ? AND organization_id <=> ? AND status = 'draft'",
      [campaign.id, orgId ?? null],
    );
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  const { queued } = await campaignService.dispatchCampaign(sendId, orgId);
  return { queued, chosen, channel, communication_campaign_id: sendId };
}

module.exports = { recipients, setRecipients, send, MAX_RECIPIENTS };

// =============================================================================
// VigaBSS — handing the WireGuard hub keys to a standby server
// =============================================================================
// Every router and tunnel client pins the hub's public key. A standby that is
// made the main server must therefore answer with the same key, or every
// tunnel stays down until each device is set up again.
//
// The hub's private keys live only in the privileged helper's key folder; the
// app cannot read them. This keeps it that way while the keys travel:
//
//   standby helper  makes a one-off receiving key (in memory, new each start)
//   main helper     seals its key files to that receiving key
//   the two apps    carry the sealed blob over the standby link
//   standby helper  opens it and writes the files into its own key folder
//
// So the private keys are never held in the clear by either app, the link or
// a log. Sealing is X25519 + HKDF-SHA256 + AES-256-GCM with a fresh sending
// key per blob.
// =============================================================================

'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const KEY_RE = /^[A-Za-z0-9+/]{43}=$/;
const INFO = Buffer.from('vigabss-wireguard-key-transfer-v1');
const SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');

const rawPublic = (keyObject) => keyObject.export({ type: 'spki', format: 'der' }).subarray(SPKI_PREFIX.length);
const publicFromRaw = (raw) => crypto.createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: 'der', type: 'spki' });

function refuse(message) {
  const err = new Error(message);
  err.statusCode = 422;
  return err;
}

function parseRecipient(recipient) {
  if (!KEY_RE.test(recipient || '')) throw refuse('recipient must be a receiving key');
  return publicFromRaw(Buffer.from(recipient, 'base64'));
}

function deriveKey(privateKey, publicKey, senderRaw, recipientRaw) {
  const shared = crypto.diffieHellman({ privateKey, publicKey });
  return Buffer.from(crypto.hkdfSync('sha256', shared, Buffer.concat([senderRaw, recipientRaw]), INFO, 32));
}

/** A receiving key pair that lives as long as the process that made it. */
function createReceiver() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  return { privateKey, publicKey: rawPublic(publicKey).toString('base64') };
}

function seal(plaintext, recipient) {
  const recipientKey = parseRecipient(recipient);
  const sender = crypto.generateKeyPairSync('x25519');
  const senderRaw = rawPublic(sender.publicKey);
  const key = deriveKey(sender.privateKey, recipientKey, senderRaw, Buffer.from(recipient, 'base64'));
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([senderRaw, iv, cipher.getAuthTag(), body]).toString('base64');
}

function open(sealed, receiver) {
  const blob = Buffer.from(typeof sealed === 'string' ? sealed : '', 'base64');
  if (blob.length < 32 + 12 + 16 + 1) throw refuse('sealed keys are not readable');
  const senderRaw = blob.subarray(0, 32);
  const key = deriveKey(receiver.privateKey, publicFromRaw(senderRaw), senderRaw, Buffer.from(receiver.publicKey, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, blob.subarray(32, 44));
  decipher.setAuthTag(blob.subarray(44, 60));
  try {
    return Buffer.concat([decipher.update(blob.subarray(60)), decipher.final()]).toString('utf8');
  } catch (_) {
    // Sealed for another receiving key (the helper restarted) or damaged.
    throw refuse('sealed keys could not be opened');
  }
}

/**
 * Seal the private keys of the given interfaces that have one.
 * @returns {{sealed: string|null, interfaces: string[]}}
 */
function exportKeys({ keyDir, interfaces, recipient }) {
  parseRecipient(recipient);
  const keys = {};
  for (const iface of interfaces) {
    let value;
    try { value = fs.readFileSync(path.join(keyDir, `${iface}.key`), 'utf8').trim(); } catch (err) {
      if (err.code === 'ENOENT') continue;
      throw err;
    }
    if (KEY_RE.test(value)) keys[iface] = value;
  }
  const names = Object.keys(keys);
  if (names.length === 0) return { sealed: null, interfaces: [] };
  return { sealed: seal(JSON.stringify(keys), recipient), interfaces: names };
}

/**
 * Open a sealed blob and write the keys it holds for the given interfaces.
 * The public key file is removed so it is worked out again from the new
 * private key when the interface is next brought up.
 * @returns {{interfaces: string[], changed: number}}
 */
function importKeys({ keyDir, interfaces, sealed, receiver }) {
  let keys;
  try { keys = JSON.parse(open(sealed, receiver)); } catch (err) {
    throw err.statusCode ? err : refuse('sealed keys are not readable');
  }
  const names = [];
  let changed = 0;
  fs.mkdirSync(keyDir, { recursive: true, mode: 0o700 });
  for (const iface of interfaces) {
    const value = keys?.[iface];
    if (!KEY_RE.test(value || '')) continue;
    names.push(iface);
    const keyFile = path.join(keyDir, `${iface}.key`);
    let current = null;
    try { current = fs.readFileSync(keyFile, 'utf8').trim(); } catch (_) { /* none yet */ }
    if (current === value) continue;
    const part = `${keyFile}.part`;
    fs.writeFileSync(part, value, { mode: 0o600 });
    fs.renameSync(part, keyFile);
    fs.rmSync(path.join(keyDir, `${iface}.pub`), { force: true });
    changed += 1;
  }
  return { interfaces: names, changed };
}

module.exports = { createReceiver, seal, open, exportKeys, importKeys, KEY_RE };

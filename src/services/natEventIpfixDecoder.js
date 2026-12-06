'use strict';

// =============================================================================
// VigaBSS 5.0 — IPFIX decoder for NAT event records
// =============================================================================
// A router that shares public IPv4 addresses (CGNAT) can report every
// translation it makes as IPFIX (RFC 7011) with the NAT event fields of
// RFC 8158. MikroTik RouterOS 7 does so with
//   /ip traffic-flow ipfix set nat-events=yes
//
// IPFIX describes its own records: the exporter first sends a template (which
// fields, in which order, how long), then data records laid out that way. This
// decoder keeps the templates it has been sent and reads data records by them,
// so it follows whatever layout the router announces instead of assuming one.
// A data record whose template has not arrived yet cannot be read and is
// counted, never guessed at.
//
// Only what answers "which private address used this public address and port,
// and when" is kept. Destination addresses and ports are read past and dropped.
// =============================================================================

const IPFIX_VERSION = 10;
const SET_TEMPLATE = 2;
const SET_OPTIONS_TEMPLATE = 3;
const MIN_DATA_SET = 256;
const VARIABLE_LENGTH = 65535;

/** IANA information elements this decoder keeps. */
const FIELD = {
  4: 'protocol',                  // protocolIdentifier
  7: 'privatePort',               // sourceTransportPort
  8: 'privateIp',                 // sourceIPv4Address
  225: 'publicIp',                // postNATSourceIPv4Address
  227: 'publicPort',              // postNAPTSourceTransportPort
  230: 'natEvent',                // natEvent
  152: 'flowStartMs',             // flowStartMilliseconds
  153: 'flowEndMs',               // flowEndMilliseconds
  323: 'observedMs',              // observationTimeMilliseconds
  361: 'portRangeStart',          // portRangeStart (port block events)
  362: 'portRangeEnd',            // portRangeEnd
};

/** natEvent values (RFC 8158) and what they mean for a mapping. */
const NAT_EVENT = {
  1: 'create', 2: 'delete', 3: 'pool_exhausted',
  4: 'create', 5: 'delete',             // NAT44 session create / delete
  10: 'create', 11: 'delete',           // NAT44 BIB (address and port mapping) create / delete
  16: 'block_allocate', 17: 'block_release', // port block allocation / de-allocation
};

function ipv4(buffer, offset) {
  return `${buffer[offset]}.${buffer[offset + 1]}.${buffer[offset + 2]}.${buffer[offset + 3]}`;
}

/** An unsigned integer of 1 to 8 bytes; times in milliseconds fit a JS number. */
function uint(buffer, offset, length) {
  let value = 0;
  for (let i = 0; i < length; i += 1) value = (value * 256) + buffer[offset + i];
  return value;
}

/**
 * A decoder for one exporter. Templates are remembered per observation domain,
 * as RFC 7011 requires, and last until the exporter replaces them.
 */
function createDecoder() {
  /** `${domain}:${templateId}` → [{ id, length, enterprise }] */
  const templates = new Map();
  const counters = { messages: 0, records: 0, templates: 0, withoutTemplate: 0, malformed: 0, ignored: 0 };

  function readTemplateSet(buffer, start, end, domain, isOptions) {
    let offset = start;
    while (offset + 4 <= end) {
      const templateId = buffer.readUInt16BE(offset);
      const fieldCount = buffer.readUInt16BE(offset + 2);
      offset += 4;
      // An options template also carries a scope field count; its fields are read the same way.
      if (isOptions) offset += 2;
      if (fieldCount === 0) { templates.delete(`${domain}:${templateId}`); continue; } // withdrawal
      const fields = [];
      for (let i = 0; i < fieldCount; i += 1) {
        if (offset + 4 > end) return false;
        const rawId = buffer.readUInt16BE(offset);
        const length = buffer.readUInt16BE(offset + 2);
        offset += 4;
        const enterprise = (rawId & 0x8000) !== 0;
        if (enterprise) { if (offset + 4 > end) return false; offset += 4; }
        fields.push({ id: rawId & 0x7fff, length, enterprise });
      }
      // Options records describe the exporter, not a translation.
      if (!isOptions) { templates.set(`${domain}:${templateId}`, fields); counters.templates += 1; }
    }
    return true;
  }

  function readDataSet(buffer, start, end, fields, exportMs, out) {
    const fixedLength = fields.reduce((sum, f) => sum + (f.length === VARIABLE_LENGTH ? 1 : f.length), 0);
    if (fixedLength === 0) return;
    let offset = start;
    // What is left after the last whole record is padding.
    while (offset + fixedLength <= end) {
      const record = {};
      let ok = true;
      for (const field of fields) {
        let length = field.length;
        if (length === VARIABLE_LENGTH) {
          if (offset + 1 > end) { ok = false; break; }
          length = buffer[offset]; offset += 1;
          if (length === 255) { if (offset + 2 > end) { ok = false; break; } length = buffer.readUInt16BE(offset); offset += 2; }
        }
        if (offset + length > end) { ok = false; break; }
        const name = field.enterprise ? null : FIELD[field.id];
        if (name === 'privateIp' || name === 'publicIp') {
          if (length === 4) record[name] = ipv4(buffer, offset);
        } else if (name && length >= 1 && length <= 8) {
          record[name] = uint(buffer, offset, length);
        }
        offset += length;
      }
      if (!ok) { counters.malformed += 1; return; }
      const mapped = toMapping(record, exportMs);
      if (mapped) { out.push(mapped); counters.records += 1; } else { counters.ignored += 1; }
    }
  }

  /**
   * Read one IPFIX message (one UDP datagram).
   * @param {Buffer} buffer
   * @returns {object[]} the NAT mappings it carried
   */
  function decode(buffer) {
    const out = [];
    if (!Buffer.isBuffer(buffer) || buffer.length < 16 || buffer.readUInt16BE(0) !== IPFIX_VERSION) {
      counters.malformed += 1;
      return out;
    }
    const messageLength = Math.min(buffer.readUInt16BE(2), buffer.length);
    const exportMs = buffer.readUInt32BE(4) * 1000;
    const domain = buffer.readUInt32BE(12);
    counters.messages += 1;

    let offset = 16;
    while (offset + 4 <= messageLength) {
      const setId = buffer.readUInt16BE(offset);
      const setLength = buffer.readUInt16BE(offset + 2);
      if (setLength < 4 || offset + setLength > messageLength) { counters.malformed += 1; break; }
      const start = offset + 4;
      const end = offset + setLength;
      if (setId === SET_TEMPLATE || setId === SET_OPTIONS_TEMPLATE) {
        if (!readTemplateSet(buffer, start, end, domain, setId === SET_OPTIONS_TEMPLATE)) counters.malformed += 1;
      } else if (setId >= MIN_DATA_SET) {
        const fields = templates.get(`${domain}:${setId}`);
        if (fields) readDataSet(buffer, start, end, fields, exportMs, out);
        else counters.withoutTemplate += 1;
      }
      offset = end;
    }
    return out;
  }

  return { decode, counters, templateCount: () => templates.size };
}

/**
 * Keep a record only when it names a private address and the public address
 * and port (or port block) it was given. The time is the router's own time for
 * the event when it sent one, else the time the message was exported.
 */
function toMapping(record, exportMs) {
  const event = record.natEvent === undefined ? 'create' : NAT_EVENT[record.natEvent];
  if (!event || event === 'pool_exhausted') return null;
  if (!record.privateIp || !record.publicIp) return null;
  const isBlock = event === 'block_allocate' || event === 'block_release';
  const portStart = isBlock ? record.portRangeStart : record.publicPort;
  const portEnd = isBlock ? record.portRangeEnd : record.publicPort;
  if (!Number.isInteger(portStart) || !Number.isInteger(portEnd) || portStart < 1 || portEnd < portStart) return null;
  return {
    event,
    at: record.observedMs || (event === 'delete' ? record.flowEndMs : record.flowStartMs) || exportMs,
    protocol: record.protocol ?? null,
    privateIp: record.privateIp,
    privatePort: isBlock ? null : (record.privatePort ?? null),
    publicIp: record.publicIp,
    publicPortStart: portStart,
    publicPortEnd: portEnd,
  };
}

module.exports = { createDecoder, FIELD, NAT_EVENT };

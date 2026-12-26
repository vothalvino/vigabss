// =============================================================================
// VigaBSS 5.0 — Network throughput aggregation
// =============================================================================
// Turns raw SNMP interface octet-counter samples into an org-wide throughput
// series (in/out bit-rate per time bucket) plus peak/avg/p95 in Gbps.
//
// SNMP ifInOctets/ifOutOctets are CUMULATIVE counters, so throughput is the
// per-interface delta between consecutive polls divided by elapsed time. Deltas
// that go backwards (counter reset, device reboot, or 32-bit wrap) are dropped
// rather than guessed. Within a bucket each interface's rate samples are
// averaged, then interface averages are summed → the bucket's aggregate rate.
// =============================================================================

// The poller changed from 32-bit to 64-bit traffic counters: the first 64-bit
// value after a 32-bit one looks like years of traffic in one interval. A real
// counter passes 2^32 once after a reboot, so leaving that step out costs one
// sample at most.
const COUNTER32_SPAN = 2 ** 32;
const changedWidth = (before, after) => before < COUNTER32_SPAN && after >= COUNTER32_SPAN;

/**
 * @param {Array<{iface:string, t:number, inO:number, outO:number}>} samples
 *        t = epoch ms; inO/outO = raw counter bytes. Order-independent.
 * @param {{fromMs:number, toMs:number, buckets:number}} opts
 * @returns {{points:Array<{ts:string,in_bps:number,out_bps:number}>,
 *            peak_bps:number, avg_bps:number, p95_bps:number,
 *            peak_gbps:number, avg_gbps:number, p95_gbps:number, has_data:boolean}}
 */
function aggregateThroughput(samples, { fromMs, toMs, buckets }) {
  const nBuckets = Math.max(1, buckets | 0);
  const width = (toMs - fromMs) / nBuckets || 1;

  // Group samples by interface (device_id:ifIndex).
  const byIface = new Map();
  for (const s of samples || []) {
    if (!s || s.iface === null || s.iface === undefined) continue;
    if (!byIface.has(s.iface)) byIface.set(s.iface, []);
    byIface.get(s.iface).push(s);
  }

  // Per bucket, per interface: sum of rate samples + count (for averaging).
  const perBucketIface = Array.from({ length: nBuckets }, () => new Map());
  let hasData = false;

  for (const [iface, arr] of byIface) {
    arr.sort((a, b) => a.t - b.t);
    for (let i = 1; i < arr.length; i++) {
      const a = arr[i - 1];
      const b = arr[i];
      const dtSec = (b.t - a.t) / 1000;
      if (dtSec <= 0) continue;
      // Attribute the rate to the bucket of the interval's END sample.
      if (b.t < fromMs || b.t >= toMs) continue;
      const dIn = changedWidth(a.inO, b.inO) ? -1 : b.inO - a.inO;
      const dOut = changedWidth(a.outO, b.outO) ? -1 : b.outO - a.outO;
      // Both counters going backwards = full reset/wrap → nothing to learn.
      if (dIn < 0 && dOut < 0) continue;
      const bi = Math.min(nBuckets - 1, Math.floor((b.t - fromMs) / width));
      const m = perBucketIface[bi];
      let e = m.get(iface);
      if (!e) { e = { in: 0, inN: 0, out: 0, outN: 0 }; m.set(iface, e); }
      // Drop only the direction whose counter reset/wrapped (delta < 0), rather
      // than clamping it to a spurious 0 that would dent the average.
      if (dIn >= 0) { e.in += dIn * 8 / dtSec; e.inN += 1; hasData = true; }
      if (dOut >= 0) { e.out += dOut * 8 / dtSec; e.outN += 1; hasData = true; }
    }
  }

  const inTotals = new Array(nBuckets).fill(0);
  const outTotals = new Array(nBuckets).fill(0);
  const inActive = new Array(nBuckets).fill(false);
  for (let bi = 0; bi < nBuckets; bi++) {
    for (const e of perBucketIface[bi].values()) {
      if (e.inN > 0) { inTotals[bi] += e.in / e.inN; inActive[bi] = true; }
      if (e.outN > 0) { outTotals[bi] += e.out / e.outN; }
    }
  }

  const points = [];
  for (let bi = 0; bi < nBuckets; bi++) {
    points.push({
      ts: new Date(fromMs + bi * width + width / 2).toISOString(),
      in_bps: Math.round(inTotals[bi]),
      out_bps: Math.round(outTotals[bi]),
    });
  }

  // Stats over buckets that actually carry data (don't dilute avg with gaps).
  const active = [];
  for (let bi = 0; bi < nBuckets; bi++) {
    if (inActive[bi]) active.push(inTotals[bi]);
  }
  const toGbps = (bps) => Math.round((bps / 1e9) * 100) / 100;
  let peak = 0;
  let avg = 0;
  let p95 = 0;
  if (active.length > 0) {
    peak = Math.max(...active);
    avg = active.reduce((s, v) => s + v, 0) / active.length;
    const sorted = active.slice().sort((a, b) => a - b);
    p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  }

  return {
    points,
    // Raw bit-rates so the client can pick a display unit (Kbps/Mbps/Gbps);
    // the *_gbps fields lose everything below ~10 Mbps to rounding.
    peak_bps: Math.round(peak),
    avg_bps: Math.round(avg),
    p95_bps: Math.round(p95),
    peak_gbps: toGbps(peak),
    avg_gbps: toGbps(avg),
    p95_gbps: toGbps(p95),
    has_data: hasData,
  };
}

/**
 * Per-device throughput from raw SNMP octet samples. Groups samples by device,
 * runs the same interface-delta aggregation per device, and returns a compact
 * in+out bit-rate series + the most-recent rate for a device-table sparkline.
 *
 * @param {Array<{device:(number|string), iface:string, t:number, inO:number, outO:number}>} samples
 * @param {{fromMs:number, toMs:number, buckets:number}} opts
 * @returns {Object<string,{tp_bps:number, series:number[]}>} keyed by device (string)
 */
function deviceThroughput(samples, opts) {
  const byDevice = new Map();
  for (const s of samples || []) {
    if (!s || s.device === null || s.device === undefined) continue;
    const key = String(s.device);
    if (!byDevice.has(key)) byDevice.set(key, []);
    byDevice.get(key).push(s);
  }
  const out = {};
  for (const [device, arr] of byDevice) {
    const agg = aggregateThroughput(arr, opts);
    if (!agg.has_data) continue;
    // Total interface throughput (in+out summed across the device's interfaces).
    // For a transit router this counts forwarded traffic on both the ingress and
    // egress interface — a known interface-counter limitation (no WAN/LAN role
    // data), consistent with the org-wide throughput chart.
    const series = agg.points.map((p) => p.in_bps + p.out_bps);
    // "current" throughput = the most recent bucket that carries data.
    let tp = 0;
    for (let i = series.length - 1; i >= 0; i--) {
      if (series[i] > 0) { tp = series[i]; break; }
    }
    out[device] = { tp_bps: tp, series };
  }
  return out;
}

module.exports = { aggregateThroughput, deviceThroughput };

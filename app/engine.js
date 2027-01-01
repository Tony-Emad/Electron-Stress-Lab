'use strict';
// StressBench engine — single-endpoint HTTP load test.
// Ported from the Flyaix stress-test NestJS service and un-capped for a
// server you own. Runs in the Electron main process.

const http = require('http');
const https = require('https');
const { randomBytes } = require('crypto');
const { monitorEventLoopDelay, performance } = require('node:perf_hooks');
const { setTimeout: wait } = require('node:timers/promises');

const RESPONSE_PREVIEW_MAX_BYTES = 1200;

// High-load agents: unlimited sockets, keep-alive connection reuse.
// This is what lets the engine actually hammer a server instead of
// being throttled by Node's default socket pool.
const httpAgent = new http.Agent({ keepAlive: true, maxSockets: Infinity, maxFreeSockets: Infinity, scheduling: 'lifo' });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: Infinity, maxFreeSockets: Infinity, scheduling: 'lifo' });
const httpRequest = http.request;
const httpsRequest = https.request;

function makeRunId() {
  return `stress_${Date.now()}_${randomBytes(3).toString('hex')}`;
}

// --- Lenient cURL parser for the load engine.
// Tokenizes like a shell (single/double quotes, $'...', backslash-newline
// line continuations) so full "Copy as cURL" commands from the browser work,
// and ignores flags it does not use instead of failing. Handles any method
// (-X / --request), repeated -H headers, and bodies from
// -d/--data/--data-raw/--data-binary/--data-urlencode. Multiple -d values are
// joined with "&" exactly like curl.
function tokenizeCurl(input) {
  const text = String(input || '').replace(/\\\r?\n/g, ' ').trim();
  const tokens = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    while (i < n && /\s/.test(text[i])) i++;
    if (i >= n) break;
    let tok = '';
    while (i < n && !/\s/.test(text[i])) {
      const ch = text[i];
      if (ch === "'") { // single-quote: literal until next '
        i++;
        while (i < n && text[i] !== "'") tok += text[i++];
        i++; // closing '
      } else if (ch === '"') { // double-quote: allow \" \\ escapes
        i++;
        while (i < n && text[i] !== '"') {
          if (text[i] === '\\' && i + 1 < n) { tok += text[i + 1]; i += 2; }
          else tok += text[i++];
        }
        i++;
      } else if (ch === '$' && text[i + 1] === "'") { // $'...' ANSI-C quoting
        i += 2;
        while (i < n && text[i] !== "'") {
          if (text[i] === '\\' && i + 1 < n) {
            const e = text[i + 1];
            tok += e === 'n' ? '\n' : e === 't' ? '\t' : e === 'r' ? '\r' : e;
            i += 2;
          } else tok += text[i++];
        }
        i++;
      } else if (ch === '\\' && i + 1 < n) { tok += text[i + 1]; i += 2; }
      else tok += text[i++];
    }
    tokens.push(tok);
  }
  return tokens;
}

function parseCurl(curl) {
  const tokens = tokenizeCurl(curl);
  if (tokens[0] === 'curl') tokens.shift();
  let url = '';
  let method = '';
  let body;
  const headers = {};
  const take = (i) => (i + 1 < tokens.length ? tokens[i + 1] : '');
  for (let i = 0; i < tokens.length; i++) {
    const a = tokens[i];
    if (a === '-X' || a === '--request') { method = (take(i) || 'GET').toUpperCase(); i++; }
    else if (a === '-H' || a === '--header') {
      const h = take(i); i++;
      const c = h.indexOf(':');
      if (c > 0) headers[h.slice(0, c).trim().toLowerCase()] = h.slice(c + 1).trim();
    } else if (a === '--url') { url = take(i); i++; }
    else if (['-d', '--data', '--data-raw', '--data-binary', '--data-ascii', '--data-urlencode'].includes(a)) {
      let v = take(i); i++;
      if (v.startsWith('@')) v = ''; // file bodies not supported; skip
      body = body === undefined ? v : body + '&' + v;
    } else if (!a.startsWith('-') && /^https?:\/\//i.test(a) && !url) {
      url = a;
    }
    // any other flag (-A, -b, --compressed, -s, --location, ...) is ignored
  }
  if (!url) { // last resort: first http(s) token anywhere
    const m = String(curl || '').match(/https?:\/\/[^\s'"]+/);
    if (m) url = m[0];
  }
  if (!method) method = body !== undefined ? 'POST' : 'GET';
  // Default a content-type for bodies that lack one (matches curl's behavior).
  if (body !== undefined && !Object.prototype.hasOwnProperty.call(headers, 'content-type')) {
    const t = body.trim();
    headers['content-type'] = (t.startsWith('{') || t.startsWith('[')) ? 'application/json' : 'application/x-www-form-urlencoded';
  }
  return { url, method, headers, body };
}

// Parse the common browser "Copy as cURL" form without invoking a shell.
function parseLiveCurl(curl) {
  const input = String(curl).replace(/\\\r?\n/g, ' ').trim();
  const tokens = [];
  const words = /\s*((?:'[^']*'|"(?:(?:\\.)|[^"\\])*"|\\.|[^\s'"\\])+)/gy;
  let pos = 0;
  while (pos < input.length) {
    const match = words.exec(input);
    if (!match) throw new Error('Invalid quoting in cURL.');
    tokens.push(match[1].replace(/'([^']*)'|"((?:\\.|[^"\\])*)"|\\(.)/g,
      (_, single, double, escaped) => single ?? double?.replace(/\\(["\\$\x60])/g, '$1') ?? escaped));
    pos = words.lastIndex;
  }
  if (tokens.shift() !== 'curl') throw new Error('Paste a cURL command.');
  let url, method, body, head = false;
  const headers = {};
  for (let i = 0; i < tokens.length; i++) {
    const arg = tokens[i];
    function value() {
      if (++i >= tokens.length) throw new Error('Missing value for ' + arg);
      return tokens[i];
    }
    if (arg === '-X' || arg === '--request') method = value().toUpperCase();
    else if (arg === '-I' || arg === '--head') head = true;
    else if (arg === '-H' || arg === '--header') {
      const header = value();
      const split = header.indexOf(':');
      if (split < 1) throw new Error('Invalid header.');
      headers[header.slice(0, split).trim().toLowerCase()] = header.slice(split + 1).trim();
    } else if (['-d','--data','--data-raw','--data-binary'].includes(arg)) {
      const data = value();
      if (arg !== '--data-raw' && data.startsWith('@')) throw new Error('Paste the body inline.');
      body = body === undefined ? data : body + '&' + data;
    } else if (arg === '--url' || /^https?:\/\//i.test(arg)) {
      if (url) throw new Error('Choose one URL for the live check.');
      url = arg === '--url' ? value() : arg;
    } else if (!['--compressed','-s','--silent'].includes(arg)) {
      throw new Error('Unsupported live-check cURL option: ' + arg.split('=')[0].slice(0, 32));
    }
  }
  if (!/^https?:\/\//i.test(url || '')) throw new Error('Choose an HTTP(S) URL.');
  new URL(url);
  method ||= head ? 'HEAD' : body !== undefined ? 'POST' : 'GET';
  if (!http.METHODS.includes(method) || method === 'CONNECT' || headers.upgrade) throw new Error('Unsupported HTTP method or protocol upgrade.');
  if (body !== undefined && ['GET','HEAD'].includes(method)) throw new Error('Choose a read request without a body.');
  if (body !== undefined && !Object.hasOwn(headers,'content-type')) headers['content-type'] = 'application/x-www-form-urlencoded';
  return { url, method, headers, body };
}

function errorKind(message) {
  if (/cancelled by user/i.test(message)) return 'cancelled';
  return /timeout|timed out|aborted|abort/i.test(message) ? 'timeout' : 'network';
}

function failedRow(index, startedMs, err, timeoutMs, timing = {}) {
  const message = String(err?.message || err || 'Request failed').trim() || 'Request failed';
  const kind = errorKind(message);
  const intendedMs = Number.isFinite(timing.intendedMs) ? timing.intendedMs : startedMs;
  const queueDelayMs = Number.isFinite(timing.queueDelayMs) ? timing.queueDelayMs : 0;
  const requestDurationMs = Math.max(0, Date.now() - startedMs);
  return {
    index,
    started_at: new Date(intendedMs).toISOString(),
    request_started_at: new Date(startedMs).toISOString(),
    duration_ms: Math.max(0, Date.now() - intendedMs),
    request_duration_ms: requestDurationMs,
    queue_delay_ms: queueDelayMs,
    ...(timing.scheduled ? { scheduled_at: new Date(intendedMs).toISOString() } : {}),
    status: 0,
    status_text: '',
    ok: false,
    response_bytes: 0,
    content_type: '',
    error_kind: kind,
    error_message: kind === 'timeout' ? `request timed out after ${timeoutMs}ms` : message,
    response_preview: '',
  };
}

function sendOne(requestDef, timeoutMs, index, signal, timing = {}) {
  const startedMs = Date.now();
  const startedMono = performance.now();
  const intendedMono = Number.isFinite(timing.intendedMono) ? timing.intendedMono : startedMono;
  const intendedMs = Number.isFinite(timing.intendedMs) ? timing.intendedMs : startedMs;
  const queueDelayMs = Math.max(0, startedMono - intendedMono);
  const elapsedFromIntent = () => Math.max(0, performance.now() - intendedMono);
  const requestElapsed = () => Math.max(0, performance.now() - startedMono);
  const rowTiming = { intendedMs, queueDelayMs, scheduled: Number.isFinite(timing.intendedMono) };
  return new Promise((resolve) => {
    let target;
    try {
      target = new URL(String(requestDef.url || '').trim());
      if (!['http:', 'https:'].includes(target.protocol)) {
        return resolve(failedRow(index, startedMs, new Error(`Unsupported protocol: ${target.protocol}`), timeoutMs, rowTiming));
      }
    } catch (e) {
      return resolve(failedRow(index, startedMs, new Error('Invalid URL in cURL'), timeoutMs, rowTiming));
    }

    const isHttps = target.protocol === 'https:';
    const client = isHttps ? httpsRequest : httpRequest;
    const agent = isHttps ? httpsAgent : httpAgent;
    const method = String(requestDef.method || 'GET').toUpperCase();
    const headers = { ...(requestDef.headers || {}) };
    const body = requestDef.body != null && !['GET', 'HEAD'].includes(method) ? String(requestDef.body) : '';
    // Set Content-Length for bodies (some servers reject chunked POSTs).
    if (body) {
      const hasLen = Object.keys(headers).some((k) => k.toLowerCase() === 'content-length');
      if (!hasLen) headers['content-length'] = Buffer.byteLength(body);
    }

    let settled = false;
    let timer = null;
    const finish = (row) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(row);
    };

    const req = client(target, { method, headers, agent }, (res) => {
      const chunks = [];
      let previewBytes = 0;
      let responseBytes = 0;
      res.on('data', (chunk) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        responseBytes += buf.length;
        if (previewBytes < RESPONSE_PREVIEW_MAX_BYTES) {
          const sample = buf.subarray(0, RESPONSE_PREVIEW_MAX_BYTES - previewBytes);
          chunks.push(sample);
          previewBytes += sample.length;
        }
      });
      res.on('end', () => {
        const status = Number(res.statusCode || 0);
        finish({
          index,
          started_at: new Date(intendedMs).toISOString(),
          request_started_at: new Date(startedMs).toISOString(),
          duration_ms: Number(elapsedFromIntent().toFixed(2)),
          request_duration_ms: Number(requestElapsed().toFixed(2)),
          queue_delay_ms: Number(queueDelayMs.toFixed(2)),
          ...(rowTiming.scheduled ? { scheduled_at: new Date(intendedMs).toISOString() } : {}),
          status,
          status_text: String(res.statusMessage || ''),
          ok: status >= 200 && status < 400,
          response_bytes: Number(res.headers['content-length'] || responseBytes || 0),
          content_type: String(res.headers['content-type'] || ''),
          error_kind: '',
          error_message: '',
          response_preview: Buffer.concat(chunks).toString('utf8').slice(0, RESPONSE_PREVIEW_MAX_BYTES),
        });
      });
      res.on('error', (err) => finish(failedRow(index, startedMs, err, timeoutMs, rowTiming)));
    });

    timer = setTimeout(() => req.destroy(new Error('Request timed out')), timeoutMs);
    const abort = () => req.destroy(new Error('cancelled by user'));
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
    req.on('error', (err) => finish(failedRow(index, startedMs, err, timeoutMs, rowTiming)));
    if (body) req.write(body);
    req.end();
  });
}

function percentile(values, percent) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((percent / 100) * sorted.length) - 1));
  return Number(sorted[i].toFixed(2));
}

function summarize(rows, elapsedMs) {
  const durations = rows.map((r) => Number(r.duration_ms)).filter((v) => Number.isFinite(v) && v >= 0);
  const total = rows.length;
  const succeeded = rows.filter((r) => r.status >= 200 && r.status < 400).length;
  const statusCounts = {};
  const errorCounts = {};
  for (const r of rows) {
    const s = r.status > 0 ? String(r.status) : 'n/a';
    statusCounts[s] = (statusCounts[s] || 0) + 1;
    if (r.error_kind) errorCounts[r.error_kind] = (errorCounts[r.error_kind] || 0) + 1;
  }
  const avg = durations.length ? Number((durations.reduce((a, b) => a + b, 0) / durations.length).toFixed(2)) : 0;
  return {
    total_requests: total,
    succeeded_requests: succeeded,
    failed_requests: total - succeeded,
    success_rate: total ? Number(((succeeded / total) * 100).toFixed(2)) : 0,
    status_2xx: rows.filter((r) => r.status >= 200 && r.status < 300).length,
    status_3xx: rows.filter((r) => r.status >= 300 && r.status < 400).length,
    status_4xx: rows.filter((r) => r.status >= 400 && r.status < 500).length,
    status_5xx: rows.filter((r) => r.status >= 500 && r.status < 600).length,
    timeout_count: rows.filter((r) => r.error_kind === 'timeout').length,
    network_error_count: rows.filter((r) => r.error_kind === 'network').length,
    elapsed_ms: Number(elapsedMs || 0),
    throughput_rps: elapsedMs > 0 ? Number(((total * 1000) / elapsedMs).toFixed(2)) : 0,
    latency_ms: {
      min: durations.length ? Number(Math.min(...durations).toFixed(2)) : 0,
      avg,
      max: durations.length ? Number(Math.max(...durations).toFixed(2)) : 0,
      p50: percentile(durations, 50),
      p90: percentile(durations, 90),
      p95: percentile(durations, 95),
      p99: percentile(durations, 99),
    },
    status_counts: statusCounts,
    error_counts: errorCounts,
  };
}

function startEventLoopMonitor() {
  const monitor = monitorEventLoopDelay({ resolution: 20 });
  monitor.enable();
  return monitor;
}

function eventLoopSnapshot(monitor) {
  const toMs = (value) => Number.isFinite(value) ? Number((value / 1e6).toFixed(2)) : 0;
  return {
    resolution_ms: 20,
    samples: Number(monitor?.count || 0),
    min_ms: toMs(monitor?.min),
    mean_ms: toMs(monitor?.mean),
    max_ms: toMs(monitor?.max),
    p50_ms: toMs(monitor?.percentile(50)),
    p95_ms: toMs(monitor?.percentile(95)),
    p99_ms: toMs(monitor?.percentile(99)),
    exceeds: Number(monitor?.exceeds || 0),
  };
}

// Build the flat list of request definitions from one or more cURLs.
// targets: [{ curl, count }]  (count defaults to 1)
// Legacy single-cURL opts { curl, total_requests } are also accepted.
function buildPlan(opts) {
  let targets = [];
  if (Array.isArray(opts.targets) && opts.targets.length) {
    targets = opts.targets;
  } else if (opts.curl) {
    targets = [{ curl: opts.curl, count: opts.total_requests }];
  }
  const plan = [];
  const parsedTargets = [];
  targets.forEach((t, ti) => {
    const def = parseCurl(t.curl);
    if (!def.url) throw new Error(`cURL #${ti + 1}: could not extract a URL`);
    const count = Math.max(1, Math.floor(Number(t.count) || 1));
    parsedTargets.push({ method: def.method, url: def.url, count });
    for (let k = 0; k < count; k++) plan.push(def);
  });
  if (!plan.length) throw new Error('No cURL commands provided');
  return { plan, parsedTargets };
}

// Smart timeout: send a few warm-up requests one by one (no load),
// measure real latency, then set the per-request timeout from it.
// timeout = clamp(maxWarmupLatency * factor, floor, hardCap).
async function measureTimeout(plan, hardCapMs, signal, onProgress) {
  const probeCount = Math.min(3, plan.length);
  const samples = [];
  for (let i = 0; i < probeCount; i++) {
    if (signal?.aborted) break;
    onProgress?.({ phase: 'warmup', done: i, total: probeCount, percent: Math.round((i / probeCount) * 100) });
    const row = await sendOne(plan[i], hardCapMs, i + 1, signal);
    if (row.ok || row.status > 0) {
      samples.push(row.duration_ms);
    } else if (row.error_kind === 'timeout' || row.error_kind === 'cancelled') {
      // Do not waste 3x hardCapMs if the endpoint is timing out or streaming.
      break;
    }
  }
  if (!samples.length) {
    // Server never answered a single probe → keep the hard cap.
    return { timeoutMs: hardCapMs, baselineMs: 0, probed: probeCount, probeOk: 0 };
  }
  const maxSample = Math.max(...samples);
  const factor = 2.5; // headroom for load-induced slowdown
  const floor = 1000; // never below 1s
  const timeoutMs = Math.min(hardCapMs, Math.max(floor, Math.ceil(maxSample * factor)));
  return { timeoutMs, baselineMs: Math.round(maxSample), probed: probeCount, probeOk: samples.length };
}

// opts:
//   targets: [{ curl, count }]   (or legacy curl + total_requests)
//   mode: 'sequential' | 'bulk' | 'spike'
//   batch_size: N                (bulk mode; requests per wave)
//   request_timeout_ms           (hard cap / manual value)
//   auto_timeout: true           (smart: probe first, pick a lower timeout)
// No caps anywhere — use a server you own.
async function runStress(opts, { onProgress, signal } = {}) {
  if (opts.mode === 'live') {
    const request = parseLiveCurl(opts.curl);
    const read = ['GET', 'HEAD'].includes(request.method);
    if (!read && opts.confirmedWrite !== true) throw new Error('Confirm the single live request.');
    return runBaseline({ ...opts, samples: read ? 3 : 1 }, onProgress, signal, request);
  }
  if (opts.mode === 'baseline') return runBaseline(opts, onProgress, signal);
  if (opts.mode === 'url') return runUrlLoad(opts, onProgress, signal);
  const { plan, parsedTargets } = buildPlan(opts);
  const total = plan.length;
  const hardCapMs = Math.max(100, Math.floor(Number(opts.request_timeout_ms) || 30000));
  const mode = ['sequential', 'bulk', 'spike'].includes(opts.mode) ? opts.mode : 'spike';
  const batchSize = Math.max(1, Math.floor(Number(opts.batch_size) || 50));

  // Smart timeout decision.
  let timeoutMs = hardCapMs;
  let timeoutInfo = { auto: false, baselineMs: 0, hard_cap_ms: hardCapMs };
  if (opts.auto_timeout) {
    const m = await measureTimeout(plan, hardCapMs, signal, onProgress);
    timeoutMs = m.timeoutMs;
    timeoutInfo = { auto: true, baselineMs: m.baselineMs, hard_cap_ms: hardCapMs, probed: m.probed, probe_ok: m.probeOk };
  }

  // Effective concurrency per mode.
  let wave;
  if (mode === 'sequential') wave = 1;
  else if (mode === 'bulk') wave = Math.min(total, batchSize);
  else wave = total; // spike: everything at once

  const runId = makeRunId();
  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();
  const rows = new Array(total);
  let done = 0;
  let lastProgressMs = 0;
  const tick = () => {
    done += 1;
    const now = Date.now();
    if (onProgress && (done === total || total <= 100 || done % 10 === 0 || now - lastProgressMs >= 100)) {
      lastProgressMs = now;
      onProgress({ phase: 'running', done, total, percent: Math.round((done / total) * 100) });
    }
  };

  const fire = (i) =>
    (signal?.aborted
      ? Promise.resolve(failedRow(i + 1, Date.now(), new Error('cancelled by user'), timeoutMs))
      : sendOne(plan[i], timeoutMs, i + 1, signal)
    ).then((row) => {
      rows[i] = row;
      tick();
    });

  if (mode === 'spike') {
    // Every request launched in the same instant.
    await Promise.all(plan.map((_, i) => fire(i)));
  } else if (mode === 'bulk') {
    // Fixed-size waves: each wave fires together, wait, then next wave.
    for (let start = 0; start < total; start += wave) {
      if (signal?.aborted) {
        for (let i = start; i < total; i++) rows[i] = failedRow(i + 1, Date.now(), new Error('cancelled by user'), timeoutMs);
        break;
      }
      const end = Math.min(total, start + wave);
      const batch = [];
      for (let i = start; i < end; i++) batch.push(fire(i));
      await Promise.all(batch);
    }
  } else {
    // Sequential: strictly one at a time.
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) {
        for (let j = i; j < total; j++) rows[j] = failedRow(j + 1, Date.now(), new Error('cancelled by user'), timeoutMs);
        break;
      }
      await fire(i);
    }
  }

  const finishedAt = new Date().toISOString();
  const summary = summarize(rows, Date.now() - startedMs);
  let offset = 0;
  for (const target of parsedTargets) {
    const samples = rows.slice(offset, offset + target.count)
      .filter((row) => row.ok)
      .map((row) => row.duration_ms);
    if (samples.length) {
      const p95 = Math.max(1, percentile(samples, 95));
      target.timing = {
        samples: samples.length,
        p95_ms: p95,
        estimated_client_timeout_ms: Math.min(hardCapMs, Math.max(1000, Math.ceil(p95 * 2.5))),
      };
    }
    offset += target.count;
  }
  const keepRows = opts.keep_rows !== false;
  return {
    id: runId,
    started_at: startedAt,
    finished_at: finishedAt,
    cancelled: Boolean(signal?.aborted),
    config: {
      total_requests: total,
      request_timeout_ms: timeoutMs,
      timeout: timeoutInfo,
      mode,
      batch_size: mode === 'bulk' ? wave : null,
      max_parallel: wave,
      targets: parsedTargets,
      request: parsedTargets[0], // primary target, for compact history rows
    },
    summary,
    requests: keepRows ? rows.slice(0, 2000) : [],
  };
}

async function runBaseline(opts, onProgress, signal, request = parseCurl(opts.curl)) {
  const count = Number(opts.samples);
  const budget = Number(opts.budget_ms);
  if ((opts.mode !== 'live' && !['GET', 'HEAD'].includes(request.method)) || !/^https?:\/\//i.test(request.url)) {
    throw new Error('Choose an HTTP(S) GET or HEAD cURL for baseline sampling.');
  }
  if (![1, 3, 5, 10].includes(count) || !Number.isInteger(budget) || budget < 1 || budget > 60000) {
    throw new Error('Invalid baseline sample count or latency budget.');
  }
  const timeout = Math.min(60000, Math.max(100, Number(opts.request_timeout_ms) || 30000));
  const rows = [];
  const started = Date.now();
  let reason = '';
  while (rows.length < count && !signal?.aborted) {
    if (rows.length) {
      try {
        await wait(1000, undefined, { signal });
      } catch (error) {
        if (signal?.aborted) break;
        throw error;
      }
    }
    if (signal?.aborted) break;
    const row = await sendOne(request, timeout, rows.length + 1, signal);
    rows.push(row);
    onProgress?.({ phase: 'baseline', done: rows.length, total: count, percent: Math.round(100 * rows.length / count) });
    if ([429, 503].includes(row.status) || row.error_kind) {
      reason = row.status ? 'HTTP ' + row.status : row.error_kind;
      break;
    }
  }
  const summary = summarize(rows, Date.now() - started);
  const durations = rows.filter(row => row.ok).map(row => row.duration_ms);
  const target = { method: request.method, url: request.url, count: rows.length };
  if (durations.length) {
    const p95 = Math.max(1, percentile(durations, 95));
    target.timing = { samples: durations.length, p95_ms: p95, estimated_client_timeout_ms: Math.min(timeout, Math.max(1000, Math.ceil(p95 * 2.5))) };
  }
  return {
    id: makeRunId(), started_at: new Date(started).toISOString(), finished_at: new Date().toISOString(),
    cancelled: Boolean(signal?.aborted), requests: rows, summary,
    config: {
      mode: opts.mode, targets: [target], request: target, request_timeout_ms: timeout, max_parallel: 1,
      baseline: { planned: count, budget_ms: budget, within_budget: durations.filter(ms => ms <= budget).length, stop_reason: signal?.aborted ? 'cancelled' : reason },
    },
  };
}

// URL load mode: give a plain URL (or a cURL) and hammer it.
//   opts.url        the website/endpoint to hit (http/https)
//   opts.curl       optional, used instead of url (keeps headers/method/body)
//   opts.sub_mode   'fixed' | 'concurrency' | 'duration'
//   opts.total      requests to send (fixed, concurrency)
//   opts.concurrency  how many run at the same time (concurrency, duration)
//   opts.duration_ms  how long to keep going (duration)
//   opts.request_timeout_ms, opts.auto_timeout
async function runUrlLoad(opts, onProgress, signal) {
  // Build one request definition from a bare URL or a full cURL.
  let def;
  if (opts.curl && String(opts.curl).trim()) {
    def = parseCurl(opts.curl);
  } else {
    let url = String(opts.url || '').trim();
    if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url; // allow "example.com"
    def = { url, method: 'GET', headers: {}, body: undefined };
  }
  if (!/^https?:\/\//i.test(def.url || '')) throw new Error('Enter a valid http(s) website URL.');

  const subMode = ['fixed', 'concurrency', 'duration', 'arrival_rate'].includes(opts.sub_mode)
    ? opts.sub_mode : 'concurrency';
  const hardCapMs = Math.max(100, Math.floor(Number(opts.request_timeout_ms) || 30000));
  const concurrency = Math.max(1, Math.floor(Number(opts.concurrency) || 50));
  const total = Math.max(1, Math.floor(Number(opts.total) || 1000));
  const durationMs = Math.max(100, Math.floor(Number(opts.duration_ms) || 10000));
  const arrivalRateRps = Number(opts.arrival_rate_rps);
  if (subMode === 'arrival_rate' && (!Number.isFinite(arrivalRateRps) || arrivalRateRps <= 0)) {
    throw new Error('Enter an arrival rate greater than 0 requests per second.');
  }

  // Smart timeout (probe once, sequentially).
  let timeoutMs = hardCapMs;
  let timeoutInfo = { auto: false, baselineMs: 0, hard_cap_ms: hardCapMs };
  if (opts.auto_timeout) {
    const m = await measureTimeout([def], hardCapMs, signal, onProgress);
    timeoutMs = m.timeoutMs;
    timeoutInfo = { auto: true, baselineMs: m.baselineMs, hard_cap_ms: hardCapMs, probed: m.probed, probe_ok: m.probeOk };
  }

  const eventLoopMonitor = startEventLoopMonitor();
  try {
    const runId = makeRunId();
    const startedMs = Date.now();
    const startedMono = performance.now();
    const startedAt = new Date(startedMs).toISOString();
    const rows = [];
    const inFlight = new Set();
    let sent = 0;
    let maxParallel = 0;
    let active = 0;
    const plannedArrivalRequests = subMode === 'arrival_rate'
      ? Math.max(1, Math.ceil(arrivalRateRps * durationMs / 1000)) : null;

    const deadline = startedMs + durationMs;
    const limitReached = () => {
      if (signal?.aborted) return true;
      if (subMode === 'duration') return Date.now() >= deadline;
      return sent >= total; // fixed + concurrency
    };
    const reportTotal = subMode === 'arrival_rate' ? plannedArrivalRequests
      : subMode === 'duration' ? null : total;
    const progress = () => {
      if (!onProgress) return;
      const pct = reportTotal ? Math.min(100, Math.round((sent / reportTotal) * 100))
        : Math.min(99, Math.round(((Date.now() - startedMs) / durationMs) * 100));
      onProgress({ done: rows.length, total: reportTotal || sent, percent: pct });
    };

    const launch = (index, timing) => {
      active += 1;
      maxParallel = Math.max(maxParallel, active);
      const tracked = sendOne(def, timeoutMs, index, signal, timing).then((row) => {
        rows.push(row);
        active -= 1;
        progress();
        return row;
      });
      inFlight.add(tracked);
      tracked.then(() => inFlight.delete(tracked), () => inFlight.delete(tracked));
      return tracked;
    };

    if (subMode === 'arrival_rate') {
      // Open-loop scheduler: request starts are anchored to intended send times,
      // independent of response completion. If the main process falls behind,
      // queue_delay_ms and generator event-loop telemetry expose that explicitly.
      const intervalMs = 1000 / arrivalRateRps;
      for (let i = 0; i < plannedArrivalRequests; i += 1) {
        if (signal?.aborted) break;
        const intendedMono = startedMono + (i * intervalMs);
        const delayMs = intendedMono - performance.now();
        if (delayMs > 0) {
          try {
            await wait(delayMs, undefined, { signal });
          } catch (error) {
            if (signal?.aborted) break;
            throw error;
          }
        }
        if (signal?.aborted) break;
        sent += 1;
        launch(sent, {
          intendedMono,
          intendedMs: startedMs + (i * intervalMs),
        });
        progress();
      }
      await Promise.allSettled([...inFlight]);
    } else {
      // N workers pull work until the limit is hit — keeps `concurrency` in flight.
      const worker = async () => {
        while (!limitReached()) {
          const idx = ++sent;
          await launch(idx);
        }
      };
      await Promise.all(Array.from({ length: concurrency }, () => worker()));
    }
    progress();

    const elapsed = Date.now() - startedMs;
    const summary = summarize(rows, elapsed);
    summary.generator_event_loop = eventLoopSnapshot(eventLoopMonitor);
    if (subMode === 'arrival_rate') {
      summary.offered_rps = Number(arrivalRateRps.toFixed(2));
      summary.scheduled_requests = plannedArrivalRequests;
      summary.schedule_lag_ms = {
        avg: Number((rows.reduce((sum, row) => sum + Number(row.queue_delay_ms || 0), 0) / Math.max(1, rows.length)).toFixed(2)),
        p95: percentile(rows.map((row) => Number(row.queue_delay_ms || 0)), 95),
        max: rows.length ? Number(Math.max(...rows.map((row) => Number(row.queue_delay_ms || 0))).toFixed(2)) : 0,
      };
    }
    const keepRows = opts.keep_rows !== false;
    const target = { method: def.method, url: def.url, count: rows.length };
    return {
      id: runId,
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      cancelled: Boolean(signal?.aborted),
      config: {
        total_requests: rows.length,
        request_timeout_ms: timeoutMs,
        timeout: timeoutInfo,
        mode: 'url',
        sub_mode: subMode,
        concurrency: subMode === 'arrival_rate' ? null : concurrency,
        arrival_rate_rps: subMode === 'arrival_rate' ? arrivalRateRps : null,
        duration_ms: ['duration', 'arrival_rate'].includes(subMode) ? durationMs : null,
        planned_requests: plannedArrivalRequests,
        max_parallel: subMode === 'arrival_rate' ? maxParallel : concurrency,
        targets: [target],
        request: target,
      },
      summary,
      requests: keepRows ? rows.slice(0, 2000) : [],
    };
  } finally {
    eventLoopMonitor.disable();
  }
}

module.exports = { runStress, parseCurl, parseLiveCurl, buildPlan, runUrlLoad };

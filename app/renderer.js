'use strict';
const $ = (id) => document.getElementById(id);
const el = (tag, cls, html) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
};
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (n) => (Number(n) || 0).toLocaleString();
const fmtMs = (n) => Number.isFinite(Number(n)) ? Number(n).toFixed(2) : '—';

let running = false;
let activeId = null;
let repeatActive = false;
let repeatStop = false;
let currentTab = 'curl';
let toastTimer = null;

// ---- native toast (replaces browser alert) ---------------------------
function showToast(message, isError = false) {
  const node = $('toast');
  if (!node) return;
  node.textContent = message;
  node.className = 'native-toast show' + (isError ? ' error' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.classList.remove('show'); }, 3200);
}

// ---- cURL rows -------------------------------------------------------
function renumberCurlRows() {
  const rows = $('curlList').children;
  for (let i = 0; i < rows.length; i++) {
    const idx = rows[i].querySelector('.curl-index');
    if (idx) idx.textContent = `#${i + 1}`;
  }
}

function addCurlRow(curl = '', count = 100) {
  const row = el('div', 'curl-row');
  row.innerHTML = `
    <div class="curl-row-bar">
      <span class="curl-index">#1</span>
      <span class="curl-detect" aria-live="polite"></span>
      <span class="curl-bar-spacer"></span>
      <label class="curl-count-wrap">
        <span>Requests</span>
        <input type="number" min="1" value="${count}" class="cnt" />
      </label>
      <button class="rm" title="Remove target" aria-label="Remove target">×</button>
    </div>
    <textarea spellcheck="false" placeholder="curl 'https://api.example.com/endpoint' -H 'Authorization: Bearer ...'">${esc(curl)}</textarea>`;

  const ta = row.querySelector('textarea');
  const detect = row.querySelector('.curl-detect');

  const refreshDetect = async () => {
    const text = ta.value.trim();
    if (!text) {
      detect.textContent = '';
      detect.className = 'curl-detect';
      return;
    }
    try {
      const r = await window.api.inspectCurl(text);
      if (!r.ok) {
        detect.textContent = r.error;
        detect.className = 'curl-detect warn';
        return;
      }
      const bodyPart = r.hasBody
        ? ` · ${r.bodyBytes}B${r.contentType ? ' ' + r.contentType.split(';')[0] : ''}`
        : '';
      detect.textContent = `${r.method}${bodyPart}`;
      detect.className = 'curl-detect ' + (r.method === 'GET' || r.method === 'HEAD' ? 'read' : 'write');
    } catch {
      detect.textContent = '';
    }
  };

  row.querySelector('.rm').onclick = () => {
    if ($('curlList').children.length > 1) {
      row.remove();
      renumberCurlRows();
      recalcTotal();
    } else {
      ta.value = '';
      refreshDetect();
      recalcTotal();
    }
  };
  row.querySelector('.cnt').oninput = recalcTotal;
  ta.oninput = () => {
    recalcTotal();
    refreshDetect();
  };

  $('curlList').appendChild(row);
  renumberCurlRows();
  recalcTotal();
  refreshDetect();
}

function readTargets() {
  const out = [];
  for (const row of $('curlList').children) {
    const curl = row.querySelector('textarea').value.trim();
    const count = Math.max(1, parseInt(row.querySelector('.cnt').value, 10) || 1);
    if (curl) out.push({ curl, count });
  }
  return out;
}

function recalcTotal() {
  if (currentTab === 'url') {
    const sub = $('urlSubMode').value;
    if (sub === 'duration' || sub === 'arrival_rate') {
      const sec = parseInt($('urlDurationSec').value, 10) || 30;
      if (sub === 'arrival_rate') {
        const rate = Number($('urlArrivalRate').value) || 50;
        $('statusPlanned').textContent = `${rate} rps · ${sec}s · ${fmt(Math.ceil(rate * sec))} planned`;
      } else {
        const conc = parseInt($('urlConcurrency').value, 10) || 50;
        $('statusPlanned').textContent = `${conc} concurrent · ${sec}s`;
      }
    } else {
      const total = parseInt($('urlTotal').value, 10) || 0;
      $('statusPlanned').textContent = `${fmt(total)} planned`;
    }
    return;
  }
  const total = readTargets().reduce((a, t) => a + t.count, 0);
  $('totalCount').textContent = fmt(total);
  $('statusPlanned').textContent = `${fmt(total)} planned`;
}

// ---- state -----------------------------------------------------------
function setState(s, text) {
  const n = $('state');
  n.className = 'state ' + s;
  n.querySelector('.state-text').textContent = text || (s[0].toUpperCase() + s.slice(1));
}

function buildOpts() {
  const timeout = parseInt($('timeout').value, 10) || 30000;
  const auto = $('autoTimeout').checked;

  if (currentTab === 'url') {
    const url = $('urlInput').value.trim();
    if (!url) {
      showToast('Enter an endpoint URL first.', true);
      $('urlInput').focus();
      return null;
    }
    return {
      mode: 'url',
      url,
      sub_mode: $('urlSubMode').value,
      concurrency: parseInt($('urlConcurrency').value, 10) || 50,
      total: parseInt($('urlTotal').value, 10) || 1000,
      duration_ms: (parseInt($('urlDurationSec').value, 10) || 30) * 1000,
      arrival_rate_rps: Number($('urlArrivalRate').value) || 50,
      request_timeout_ms: timeout,
      auto_timeout: auto,
    };
  }

  const targets = readTargets();
  if (!targets.length) {
    showToast('Paste at least one cURL command to run.', true);
    const firstTa = $('curlList').querySelector('textarea');
    if (firstTa) firstTa.focus();
    return null;
  }
  return {
    targets,
    mode: $('mode').value,
    batch_size: parseInt($('batchSize').value, 10) || 50,
    request_timeout_ms: timeout,
    auto_timeout: auto,
  };
}

function resetButtons() {
  $('runBtn').disabled = false;
  $('stopBtn').disabled = true;
  $('progress').classList.remove('show');
}

async function startRun() {
  if (running) return;
  if ($('repeatRun').checked) {
    repeatActive = true;
    repeatStop = false;
    let n = 0;
    while (!repeatStop) {
      n += 1;
      await run(null, n);
      if (repeatStop) break;
      await new Promise((res) => setTimeout(res, 300));
    }
    repeatActive = false;
    setState('idle', 'Idle');
    resetButtons();
  } else {
    await run();
  }
}

let liveElapsedTimer = null;
let liveStartedMs = 0;

function renderRunningView(opts, repeatIndex) {
  const d = $('details');
  d.className = 'details-body empty';
  const targetLabel = opts.mode === 'url'
    ? opts.url
    : (opts.targets?.[0]?.curl || '').match(/https?:\/\/[^\s'"]+/)?.[0] || 'cURL target';
  const modeLabel = opts.mode === 'url' ? `URL · ${opts.sub_mode}` : opts.mode;

  $('detailsSubtitle').textContent = shortUrl(targetLabel);
  $('detailsMeta').innerHTML = `<span class="meta-chip accent">${esc(modeLabel)}</span><span class="meta-chip">Running</span>`;

  d.innerHTML = `
    <div class="live-run-view">
      <div class="live-run-top">
        <div class="live-spinner"></div>
        <div class="live-run-titles">
          <div id="livePhase" class="live-run-phase">${opts.auto_timeout ? 'Warm-up probe…' : 'Sending requests…'}${repeatIndex ? ` (#${repeatIndex})` : ''}</div>
          <div class="live-run-target">${esc(shortUrl(targetLabel))}</div>
        </div>
        <span id="liveElapsed" class="live-elapsed">0.0s</span>
      </div>
      <div class="live-bar-track"><div id="liveProgressBar" class="live-bar-fill indeterminate"></div></div>
      <div class="live-run-meta">
        <span id="liveProgressText">${opts.auto_timeout ? 'Measuring baseline latency…' : 'Launching requests…'}</span>
        <span>Press Esc or Stop to cancel</span>
      </div>
      <div id="liveHint" class="live-run-hint">Waiting on server response… If this is a streaming/SSE endpoint (like live-events), it stays open until the timeout (${fmt(opts.request_timeout_ms)}ms). You can lower Timeout or disable Auto-estimate.</div>
    </div>`;

  liveStartedMs = Date.now();
  clearInterval(liveElapsedTimer);
  liveElapsedTimer = setInterval(() => {
    const sec = (Date.now() - liveStartedMs) / 1000;
    const elTime = $('liveElapsed');
    if (elTime) elTime.textContent = sec.toFixed(1) + 's';
    if (sec >= 5) {
      const hint = $('liveHint');
      if (hint) hint.classList.add('show');
    }
  }, 100);
}

function stopLiveTimer() {
  clearInterval(liveElapsedTimer);
  liveElapsedTimer = null;
}

async function run(optsOverride, repeatIndex) {
  const opts = optsOverride || buildOpts();
  if (!opts || running) return;

  running = true;
  $('runBtn').disabled = true;
  $('stopBtn').disabled = false;
  const label = (opts.auto_timeout ? 'Probing…' : 'Running…') + (repeatIndex ? ` (#${repeatIndex})` : '');
  setState(opts.auto_timeout ? 'warmup' : 'running', label);
  $('progress').classList.add('show');
  $('progressBar').style.width = '0%';
  $('progressText').textContent = opts.auto_timeout ? 'Warm-up probe…' : '0%';
  renderRunningView(opts, repeatIndex);

  try {
    const r = await window.api.run(opts);
    stopLiveTimer();
    if (!r) {
      setState('idle', 'Idle');
      emptyDetails();
      return;
    }
    activeId = r.id;
    await refreshHistory();
    renderDetails(r);
    setState('done', repeatActive && !repeatStop ? `Run #${repeatIndex} done — repeating…` : 'Done');
  } catch (e) {
    stopLiveTimer();
    setState('idle', 'Idle');
    emptyDetails();
    if (!repeatActive) showToast('Run failed: ' + (e?.message || e), true);
  } finally {
    stopLiveTimer();
    running = false;
    const loopContinuing = repeatActive && !repeatStop;
    $('runBtn').disabled = loopContinuing;
    $('stopBtn').disabled = !loopContinuing;
    setTimeout(() => {
      if (!loopContinuing) $('progress').classList.remove('show');
    }, 900);
  }
}

// ---- history ---------------------------------------------------------
function rateClass(r) {
  return r >= 99 ? 'good' : r >= 80 ? 'mid' : 'bad';
}

function shortUrl(raw) {
  if (!raw) return '—';
  try {
    const u = new URL(raw);
    return u.host + (u.pathname === '/' ? '' : u.pathname);
  } catch {
    return raw;
  }
}

function shortTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function methodClass(m) {
  const u = String(m || 'GET').toUpperCase();
  if (u === 'GET' || u === 'HEAD') return 'm-get';
  if (u === 'POST') return 'm-post';
  if (u === 'PUT' || u === 'PATCH') return 'm-put';
  if (u === 'DELETE') return 'm-delete';
  return '';
}

async function refreshHistory() {
  const list = await window.api.historyList();
  const box = $('history');
  $('historyCount').textContent = String(list.length);
  box.innerHTML = '';

  if (!list.length) {
    box.innerHTML = '<div class="history-empty"><strong>No runs yet</strong>Completed runs appear here.</div>';
    return;
  }

  for (const r of list) {
    const s = r.summary || {};
    const c = r.config || {};
    const req = c.request || {};
    const m = req.method || 'GET';
    const row = el('div', 'hist-row' + (r.id === activeId ? ' active' : ''));
    row.innerHTML = `
      <div class="hist-top">
        <span class="hist-method"><span class="method-tag ${methodClass(m)}">${esc(m)}</span>${esc(shortUrl(req.url))}</span>
        <span class="rate ${rateClass(s.success_rate)}">${s.success_rate ?? 0}%</span>
      </div>
      <div class="hist-meta">
        <span>${fmt(s.total_requests)} req · p95 ${s.latency_ms?.p95 ?? 0}ms</span>
        <span>${s.throughput_rps ?? 0} rps</span>
      </div>
      <div class="hist-meta">
        <span class="hist-time">${shortTime(r.started_at)} · ${esc(c.mode || '')}</span>
        <button class="hist-del" title="Delete run">Delete</button>
      </div>`;

    row.onclick = (ev) => {
      if (ev.target.classList.contains('hist-del')) return;
      activeId = r.id;
      renderDetails(r);
      refreshHistory();
    };
    row.querySelector('.hist-del').onclick = async (ev) => {
      ev.stopPropagation();
      await window.api.historyDelete(r.id);
      if (activeId === r.id) {
        activeId = null;
        emptyDetails();
      }
      refreshHistory();
    };
    box.appendChild(row);
  }
}

function emptyDetails() {
  $('detailsSubtitle').textContent = '';
  $('detailsMeta').innerHTML = '';
  const d = $('details');
  d.className = 'details-body empty';
  d.innerHTML = `
    <div class="empty-state">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
        <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline>
      </svg>
      <div class="empty-title">No Run Selected</div>
      <div class="empty-sub">Press ⌘R to run a load test, or choose a run from History.</div>
    </div>`;
}

// ---- details ---------------------------------------------------------
function renderDetails(r) {
  const s = r.summary || {};
  const c = r.config || {};
  const lat = s.latency_ms || {};
  const t = c.timeout || {};
  const d = $('details');
  d.className = 'details-body';

  const targets = (c.targets || [c.request]).filter(Boolean);
  const firstTarget = targets[0];
  $('detailsSubtitle').textContent = firstTarget
    ? `${firstTarget.method || ''} ${shortUrl(firstTarget.url)}${targets.length > 1 ? ` (+${targets.length - 1})` : ''}`
    : '';

  const modeLabel = c.mode === 'url'
    ? `URL · ${c.sub_mode === 'arrival_rate' ? 'arrival rate' : (c.sub_mode || '')}` : (c.mode || '');
  const timeoutChip = t.auto
    ? `<span class="meta-chip accent" title="Baseline ${fmt(t.baselineMs)}ms · Cap ${fmt(t.hard_cap_ms)}ms">auto timeout ${fmt(c.request_timeout_ms)}ms</span>`
    : `<span class="meta-chip">timeout ${fmt(c.request_timeout_ms)}ms</span>`;
  const isArrivalRate = c.mode === 'url' && c.sub_mode === 'arrival_rate';
  const loop = s.generator_event_loop || {};
  const loopWarning = Number(loop.p95_ms) > 50 || Number(loop.max_ms) > 200;
  const loopSamples = Number(loop.samples) > 0;
  const scheduleLag = s.schedule_lag_ms || {};

  $('detailsMeta').innerHTML = `
    <span class="meta-chip accent">${esc(modeLabel)}</span>
    ${c.batch_size ? `<span class="meta-chip">batch ${c.batch_size}</span>` : ''}
    ${c.concurrency ? `<span class="meta-chip">conc ${fmt(c.concurrency)}</span>` : ''}
    ${isArrivalRate ? `<span class="meta-chip accent">${fmt(c.arrival_rate_rps)} rps offered</span>` : ''}
    ${c.duration_ms ? `<span class="meta-chip">${fmt(Math.round(c.duration_ms / 1000))}s</span>` : ''}
    ${timeoutChip}
    <span class="meta-chip">parallel ${c.max_parallel ?? '—'}</span>
    ${r.cancelled ? '<span class="meta-chip bad">Cancelled</span>' : ''}`;

  const targetLines = targets.length > 1
    ? `<div class="target-summary selectable">${targets.map((x) => `<div class="target-line">${esc(x.method || '')} ${esc(x.url || '')} × ${fmt(x.count)}</div>`).join('')}</div>`
    : '';

  const maxLat = Math.max(1, Number(lat.max) || 1);
  const latCells = ['min', 'avg', 'p50', 'p90', 'p95', 'p99', 'max'].map((k) => {
    const val = Number(lat[k]) || 0;
    const pct = Math.min(100, Math.round((val / maxLat) * 100));
    return `
      <div class="lat-cell">
        <span class="lat-k">${k}</span>
        <span class="lat-v">${fmt(val)}<span class="kpi-unit">ms</span></span>
        <div class="lat-bar"><span style="width:${pct}%"></span></div>
      </div>`;
  }).join('');

  const rows = (r.requests || []).slice(0, 500).map((x) => `
    <tr>
      <td>${x.index}</td>
      <td class="${x.ok ? 's-ok' : 's-bad'}">${x.status || (x.error_kind || 'err')}</td>
      <td>${x.duration_ms} ms</td>
      <td>${esc((x.content_type || '').split(';')[0])}</td>
      <td class="selectable">${x.error_message ? esc(x.error_message) : ''}</td>
    </tr>`).join('');

  const srClass = s.success_rate >= 99 ? 'ok' : s.success_rate >= 80 ? 'warn' : 'bad';

  d.innerHTML = `
    ${targetLines}
    <div class="kpi-strip${isArrivalRate ? ' arrival-kpis' : ''}">
      <div class="kpi-cell">
        <div class="kpi-label">Success Rate</div>
        <div class="kpi-val ${srClass}">${s.success_rate ?? 0}<span class="kpi-unit">%</span></div>
      </div>
      <div class="kpi-cell">
        <div class="kpi-label">Requests</div>
        <div class="kpi-val">${fmt(s.total_requests)}<span class="kpi-unit">${s.failed_requests ? ` (${fmt(s.failed_requests)} failed)` : ''}</span></div>
      </div>
      <div class="kpi-cell">
        <div class="kpi-label">Throughput</div>
        <div class="kpi-val">${s.throughput_rps ?? 0}<span class="kpi-unit">rps</span></div>
      </div>
      <div class="kpi-cell">
        <div class="kpi-label">Elapsed</div>
        <div class="kpi-val">${fmt(s.elapsed_ms ?? 0)}<span class="kpi-unit">ms</span></div>
      </div>
      ${isArrivalRate ? `<div class="kpi-cell">
        <div class="kpi-label">Offered rate</div>
        <div class="kpi-val">${fmt(s.offered_rps ?? c.arrival_rate_rps ?? 0)}<span class="kpi-unit">rps</span></div>
      </div>` : ''}
    </div>

    <div class="metrics-split">
      <div class="lat-strip">${latCells}</div>
      <div class="status-pills">
        <span class="code-pill ok">2xx <strong>${fmt(s.status_2xx ?? 0)}</strong></span>
        <span class="code-pill">3xx <strong>${fmt(s.status_3xx ?? 0)}</strong></span>
        <span class="code-pill ${s.status_4xx ? 'warn' : ''}">4xx <strong>${fmt(s.status_4xx ?? 0)}</strong></span>
        <span class="code-pill ${s.status_5xx ? 'bad' : ''}">5xx <strong>${fmt(s.status_5xx ?? 0)}</strong></span>
        <span class="code-pill ${s.timeout_count ? 'bad' : ''}">Timeouts <strong>${fmt(s.timeout_count ?? 0)}</strong></span>
        <span class="code-pill ${s.network_error_count ? 'bad' : ''}">Net Err <strong>${fmt(s.network_error_count ?? 0)}</strong></span>
      </div>
    </div>

    <div class="generator-telemetry ${loopWarning ? 'warn' : ''}">
      <div class="telemetry-head">
        <span class="section-label">Generator health</span>
        <span class="telemetry-badge ${loopWarning ? 'warn' : 'ok'}">${loopWarning ? 'Under pressure' : 'Main process'}</span>
      </div>
      <div class="telemetry-grid">
        <div><span>Event loop p95</span><strong>${loopSamples ? fmtMs(loop.p95_ms) + ' ms' : '—'}</strong></div>
        <div><span>Event loop max</span><strong>${loopSamples ? fmtMs(loop.max_ms) + ' ms' : '—'}</strong></div>
        ${isArrivalRate ? `<div><span>Schedule lag p95</span><strong>${fmtMs(scheduleLag.p95)} ms</strong></div>
        <div><span>Schedule lag max</span><strong>${fmtMs(scheduleLag.max)} ms</strong></div>` : ''}
      </div>
      <div class="telemetry-note">Latency is measured from the intended send time for arrival-rate runs. Event-loop delay shows when the local Electron generator may be contributing to the result.</div>
    </div>

    <div class="table-section">
      <div class="section-label">Requests (first 500)</div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>#</th><th>Status</th><th>Time</th><th>Content-Type</th><th>Error</th></tr>
          </thead>
          <tbody>${rows || '<tr><td colspan="5">No detail rows kept.</td></tr>'}</tbody>
        </table>
      </div>
    </div>`;
}

// ---- scheduler -------------------------------------------------------
let scheduleTimer = null;
let scheduleRunsLeft = 0;

function startSchedule() {
  const every = Math.max(1, parseInt($('schedEvery').value, 10) || 60);
  const unit = $('schedUnit').value;
  const times = parseInt($('schedTimes').value, 10) || 0;
  const intervalMs = every * (unit === 'min' ? 60000 : unit === 'hour' ? 3600000 : 1000);
  const opts = buildOpts();
  if (!opts) return;

  scheduleRunsLeft = times;
  const tick = async () => {
    if (!running) await run(buildOpts());
    if (scheduleRunsLeft > 0) {
      scheduleRunsLeft -= 1;
      if (scheduleRunsLeft <= 0) {
        stopSchedule();
        return;
      }
    }
  };
  stopSchedule(true);
  tick();
  scheduleTimer = setInterval(tick, intervalMs);
  $('schedStart').disabled = true;
  $('schedStop').disabled = false;
  const badge = $('schedStatus');
  badge.textContent = `Every ${every} ${unit}${times ? ` · ${times} runs` : ''}`;
  badge.classList.add('active');
}

function stopSchedule(silent) {
  if (scheduleTimer) {
    clearInterval(scheduleTimer);
    scheduleTimer = null;
  }
  $('schedStart').disabled = false;
  $('schedStop').disabled = true;
  const badge = $('schedStatus');
  badge.classList.remove('active');
  if (!silent) badge.textContent = 'Off';
}

// ---- sidebar & draggable vertical split ------------------------------
function toggleSidebar() {
  const collapsed = $('sidebar').classList.toggle('collapsed');
  try { localStorage.setItem('sl_sidebar_collapsed', collapsed ? '1' : '0'); } catch {}
}

function initSplitPane() {
  const handle = $('splitHandle');
  const topPane = $('setupSection');
  const container = $('mainSplit');

  try {
    const saved = parseFloat(localStorage.getItem('sl_split_pct'));
    if (saved >= 20 && saved <= 75) topPane.style.height = saved + '%';
  } catch {}

  let dragging = false;
  handle.addEventListener('mousedown', (e) => {
    e.preventDefault();
    dragging = true;
    handle.classList.add('dragging');
    document.body.style.cursor = 'row-resize';
  });

  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const rect = container.getBoundingClientRect();
    const pct = ((e.clientY - rect.top) / rect.height) * 100;
    const clamped = Math.max(22, Math.min(75, pct));
    topPane.style.height = clamped + '%';
  });

  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove('dragging');
    document.body.style.cursor = '';
    try { localStorage.setItem('sl_split_pct', parseFloat(topPane.style.height) || 46); } catch {}
  });

  handle.addEventListener('dblclick', () => {
    topPane.style.height = '46%';
    try { localStorage.setItem('sl_split_pct', '46'); } catch {}
  });
}

// ---- wire ------------------------------------------------------------
$('toggleSidebarBtn').onclick = toggleSidebar;
$('addCurl').onclick = () => addCurlRow('', 100);
$('runBtn').onclick = () => startRun();
$('stopBtn').onclick = () => {
  repeatStop = true;
  window.api.stop();
  setState('idle', 'Stopping…');
  if (!running) {
    repeatActive = false;
    resetButtons();
    setState('idle', 'Idle');
  }
};

function setTab(tab) {
  currentTab = tab;
  $('tabCurl').classList.toggle('active', tab === 'curl');
  $('tabUrl').classList.toggle('active', tab === 'url');
  $('tabCurl').setAttribute('aria-selected', String(tab === 'curl'));
  $('tabUrl').setAttribute('aria-selected', String(tab === 'url'));
  $('curlPane').style.display = tab === 'curl' ? '' : 'none';
  $('urlPane').style.display = tab === 'url' ? '' : 'none';
  const activePane = tab === 'curl' ? $('curlPane') : $('urlPane');
  activePane.classList.remove('pane-enter');
  void activePane.offsetWidth;
  activePane.classList.add('pane-enter');
  $('curlConfig').style.display = tab === 'curl' ? '' : 'none';
  $('inspectorDivider').style.display = tab === 'curl' ? '' : 'none';
  recalcTotal();
}
$('tabCurl').onclick = () => setTab('curl');
$('tabUrl').onclick = () => setTab('url');

$('urlSubMode').onchange = () => {
  const m = $('urlSubMode').value;
  $('urlConcurrencyWrap').style.display = (m === 'concurrency' || m === 'duration') ? '' : 'none';
  $('urlTotalWrap').style.display = (m === 'fixed' || m === 'concurrency') ? '' : 'none';
  $('urlDurationWrap').style.display = (m === 'duration' || m === 'arrival_rate') ? '' : 'none';
  $('urlArrivalRateWrap').style.display = m === 'arrival_rate' ? '' : 'none';
  recalcTotal();
};
$('urlTotal').oninput = recalcTotal;
$('urlConcurrency').oninput = recalcTotal;
$('urlDurationSec').oninput = recalcTotal;
$('urlArrivalRate').oninput = recalcTotal;

let clearConfirmTimer = null;
$('clearHistory').onclick = async () => {
  const btn = $('clearHistory');
  if (btn.dataset.confirm !== '1') {
    btn.dataset.confirm = '1';
    btn.textContent = 'Confirm?';
    clearTimeout(clearConfirmTimer);
    clearConfirmTimer = setTimeout(() => {
      btn.dataset.confirm = '';
      btn.textContent = 'Clear';
    }, 3000);
    return;
  }
  clearTimeout(clearConfirmTimer);
  btn.dataset.confirm = '';
  btn.textContent = 'Clear';
  await window.api.historyClear();
  activeId = null;
  emptyDetails();
  refreshHistory();
  showToast('History cleared');
};

$('mode').onchange = () => {
  $('batchWrap').style.display = $('mode').value === 'bulk' ? 'inline-flex' : 'none';
};
$('autoTimeout').onchange = () => {
  $('timeout').disabled = false;
};
if ($('schedStart')) {
  $('schedStart').onclick = startSchedule;
  $('schedStop').onclick = () => stopSchedule();
}

// Menu actions & keyboard shortcuts
function focusPane(section) {
  if (section === 'setup') {
    const elFocus = currentTab === 'curl' ? $('curlList').querySelector('textarea') : $('urlInput');
    if (elFocus) elFocus.focus();
  } else if (section === 'history') {
    if ($('sidebar').classList.contains('collapsed')) toggleSidebar();
    const firstRow = $('history').querySelector('.hist-row');
    if (firstRow) firstRow.scrollIntoView({ block: 'nearest' });
  } else if (section === 'details') {
    $('details').scrollTop = 0;
  }
}

window.api.onMenuAction?.((action) => {
  if (action === 'toggleSidebar') toggleSidebar();
  if (action === 'setup') focusPane('setup');
  if (action === 'history') focusPane('history');
  if (action === 'details') focusPane('details');
  if (action === 'run') startRun();
  if (action === 'stop') $('stopBtn').click();
});

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && running) $('stopBtn').click();
  if (!(event.metaKey || event.ctrlKey)) return;
  if (event.key === 'Enter') { event.preventDefault(); startRun(); }
  if (event.key === '\\') { event.preventDefault(); toggleSidebar(); }
  if (event.key === '1') { event.preventDefault(); focusPane('setup'); }
  if (event.key === '2') { event.preventDefault(); focusPane('history'); }
  if (event.key === '3') { event.preventDefault(); focusPane('details'); }
});

window.api.onProgress((p) => {
  const livePhase = $('livePhase');
  const liveBar = $('liveProgressBar');
  const liveText = $('liveProgressText');

  if (p.phase === 'warmup') {
    const msg = `Warm-up probe ${p.done + 1} / ${p.total || 3}…`;
    setState('warmup', 'Probing…');
    $('progressText').textContent = msg;
    if (livePhase) livePhase.textContent = msg;
    if (liveText) liveText.textContent = 'Measuring baseline server latency…';
    if (liveBar) liveBar.classList.add('indeterminate');
    return;
  }
  const text = `${fmt(p.done)} / ${fmt(p.total)} · ${p.percent}%`;
  setState('running', 'Running…');
  $('progressBar').style.width = p.percent + '%';
  $('progressText').textContent = text;
  if (livePhase) livePhase.textContent = 'Sending load test requests…';
  if (liveBar) {
    liveBar.classList.remove('indeterminate');
    liveBar.style.width = p.percent + '%';
  }
  if (liveText) liveText.textContent = text;
});

// Init
if (/Mac|Darwin/i.test(navigator.platform || navigator.userAgent)) {
  document.documentElement.classList.add('platform-mac');
}
try {
  if (localStorage.getItem('sl_sidebar_collapsed') === '1') {
    $('sidebar').classList.add('collapsed');
  }
} catch {}

// Cursor-reactive Liquid Glass specular highlight on floating panes
function initGlassSpecular() {
  document.querySelectorAll('.sidebar, .composer-pane, .results-pane').forEach((pane) => {
    pane.addEventListener('mousemove', (e) => {
      const rect = pane.getBoundingClientRect();
      pane.style.setProperty('--mx', (e.clientX - rect.left) + 'px');
      pane.style.setProperty('--my', (e.clientY - rect.top) + 'px');
    }, { passive: true });
  });
}

initSplitPane();
initGlassSpecular();
addCurlRow('', 100);
refreshHistory();

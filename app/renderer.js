'use strict';
const $ = (id) => document.getElementById(id);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (n) => (Number(n) || 0).toLocaleString();

let running = false;
let activeId = null;
let repeatActive = false;   // repeat-until-stopped loop is on
let repeatStop = false;     // user asked to stop the loop

// ---- cURL rows -------------------------------------------------------
function addCurlRow(curl = '', count = 100) {
  const row = el('div', 'curl-row');
  row.innerHTML = `
    <div class="row-top">
      <span class="curl-tag">cURL</span>
      <button class="rm">remove</button>
    </div>
    <textarea placeholder="curl 'https://your-server/endpoint' -H 'Authorization: ...'">${esc(curl)}</textarea>
    <div class="count">
      <span class="curl-tag">Requests</span>
      <input type="number" min="1" value="${count}" class="cnt" />
      <span class="curl-detect" aria-live="polite"></span>
    </div>`;
  const ta = row.querySelector('textarea');
  const detect = row.querySelector('.curl-detect');
  const refreshDetect = async () => {
    const text = ta.value.trim();
    if (!text) { detect.textContent = ''; detect.className = 'curl-detect'; return; }
    try {
      const r = await window.api.inspectCurl(text);
      if (!r.ok) { detect.textContent = '⚠ ' + r.error; detect.className = 'curl-detect warn'; return; }
      const bodyPart = r.hasBody ? ` · body ${r.bodyBytes}B${r.contentType ? ' (' + r.contentType.split(';')[0] + ')' : ''}` : '';
      detect.textContent = `${r.method}${bodyPart}`;
      detect.className = 'curl-detect ' + (r.method === 'GET' || r.method === 'HEAD' ? 'read' : 'write');
    } catch { detect.textContent = ''; }
  };
  row.querySelector('.rm').onclick = () => {
    if ($('curlList').children.length > 1) { row.remove(); recalcTotal(); }
  };
  row.querySelector('.cnt').oninput = recalcTotal;
  ta.oninput = () => { recalcTotal(); refreshDetect(); };
  $('curlList').appendChild(row);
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
  const total = readTargets().reduce((a, t) => a + t.count, 0);
  $('totalCount').textContent = fmt(total);
}

// ---- state -----------------------------------------------------------
function setState(s, text) {
  const n = $('state');
  n.className = 'state ' + s;
  n.querySelector('.state-text').textContent = text || (s[0].toUpperCase() + s.slice(1));
}

let currentTab = 'curl';

function buildOpts() {
  const timeout = parseInt($('timeout').value, 10) || 30000;
  const auto = $('autoTimeout').checked;

  if (currentTab === 'url') {
    const url = $('urlInput').value.trim();
    if (!url) { alert('Enter a website / endpoint URL'); return null; }
    return {
      mode: 'url',
      url,
      sub_mode: $('urlSubMode').value,
      concurrency: parseInt($('urlConcurrency').value, 10) || 50,
      total: parseInt($('urlTotal').value, 10) || 1000,
      duration_ms: (parseInt($('urlDurationSec').value, 10) || 30) * 1000,
      request_timeout_ms: timeout,
      auto_timeout: auto,
    };
  }

  const targets = readTargets();
  if (!targets.length) { alert('Add at least one cURL'); return null; }
  return {
    targets,
    mode: $('mode').value,
    batch_size: parseInt($('batchSize').value, 10) || 50,
    request_timeout_ms: timeout,
    auto_timeout: auto,
  };
}

// Put the controls back to the idle, ready-to-run state.
function resetButtons() {
  $('runBtn').disabled = false;
  $('stopBtn').disabled = true;
  $('progress').classList.remove('show');
}

// Click handler: start one run, or a repeat loop if the toggle is on.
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
      // tiny gap so the UI can breathe and Stop can register
      await new Promise((res) => setTimeout(res, 300));
    }
    repeatActive = false;
    setState('idle', 'Idle');
    resetButtons();   // loop ended → re-enable Run, disable Stop
  } else {
    await run();
  }
}

async function run(optsOverride, repeatIndex) {
  const opts = optsOverride || buildOpts();
  if (!opts || running) return;

  running = true;
  $('runBtn').disabled = true;
  $('stopBtn').disabled = false;
  const label = (opts.auto_timeout ? 'Probing…' : 'Running…') + (repeatIndex ? ` (run ${repeatIndex})` : '');
  setState(opts.auto_timeout ? 'warmup' : 'running', label);
  $('progress').classList.add('show');
  $('progressBar').style.width = '0%';
  $('progressText').textContent = opts.auto_timeout ? 'Measuring server latency…' : '0%';

  try {
    const r = await window.api.run(opts);
    if (!r) { setState('idle', 'Idle'); return; }
    activeId = r.id;
    await refreshHistory();
    renderDetails(r);
    setState('done', repeatActive && !repeatStop ? `Run ${repeatIndex} done — repeating…` : 'Done');
  } catch (e) {
    setState('idle', 'Idle');
    if (!repeatActive) alert('Run failed: ' + (e?.message || e));
  } finally {
    running = false;
    // Keep buttons locked only while a repeat loop is still going (not stopping).
    const loopContinuing = repeatActive && !repeatStop;
    $('runBtn').disabled = loopContinuing;
    $('stopBtn').disabled = !loopContinuing;
    setTimeout(() => { if (!loopContinuing) $('progress').classList.remove('show'); }, 900);
  }
}

// ---- history ---------------------------------------------------------
function rateClass(r) { return r >= 99 ? 'good' : r >= 80 ? 'mid' : 'bad'; }

async function refreshHistory() {
  const list = await window.api.historyList();
  const box = $('history');
  box.innerHTML = '';
  if (!list.length) {
    box.innerHTML = '<div class="history-empty"><div class="history-empty-icon">↗</div><strong>No runs yet</strong><span>Your completed load tests will appear here.</span></div>';
    return;
  }
  for (const r of list) {
    const s = r.summary || {};
    const c = r.config || {};
    const req = c.request || {};
    const row = el('div', 'hist-row' + (r.id === activeId ? ' active' : ''));
    row.innerHTML = `
      <div class="hist-top">
        <span class="hist-method">${esc(req.method || '')} ${esc((req.url || '').slice(0, 44))}</span>
        <span class="rate ${rateClass(s.success_rate)}">${s.success_rate ?? 0}%</span>
      </div>
      <div class="hist-meta">
        <span>${fmt(s.total_requests)} req · ${esc(c.mode || '')}</span>
        <span>p95 ${s.latency_ms?.p95 ?? 0}ms · ${s.throughput_rps ?? 0} rps</span>
      </div>
      <div class="hist-meta"><span>${new Date(r.started_at).toLocaleString()}</span><button class="hist-del">delete</button></div>`;
    row.onclick = (ev) => {
      if (ev.target.classList.contains('hist-del')) return;
      activeId = r.id; renderDetails(r); refreshHistory();
    };
    row.querySelector('.hist-del').onclick = async (ev) => {
      ev.stopPropagation();
      await window.api.historyDelete(r.id);
      if (activeId === r.id) { activeId = null; emptyDetails(); }
      refreshHistory();
    };
    box.appendChild(row);
  }
}

function emptyDetails() {
  const d = $('details');
  d.className = 'details empty';
  d.innerHTML = '<div class="empty-visual"><span>↗</span></div><strong>Nothing to inspect yet</strong><div>Run a test or select a snapshot from your history.</div>';
}

// ---- details ---------------------------------------------------------
function renderDetails(r) {
  const s = r.summary || {};
  const c = r.config || {};
  const lat = s.latency_ms || {};
  const t = c.timeout || {};
  const d = $('details');
  d.className = 'details';

  const timeoutBadge = t.auto
    ? `<span class="badge accent">timeout: auto ${fmt(c.request_timeout_ms)}ms (baseline ${fmt(t.baselineMs)}ms, cap ${fmt(t.hard_cap_ms)}ms)</span>`
    : `<span class="badge">timeout: ${fmt(c.request_timeout_ms)}ms</span>`;

  const targets = (c.targets || [c.request]).filter(Boolean);
  const targetLines = targets.map((x) =>
    `<div class="target-line">${esc(x.method || '')} ${esc(x.url || '')} × ${fmt(x.count)}</div>`).join('');

  const rows = (r.requests || []).slice(0, 500).map((x) => `
    <tr>
      <td>${x.index}</td>
      <td class="${x.ok ? 's-ok' : 's-bad'}">${x.status || (x.error_kind || 'err')}</td>
      <td>${x.duration_ms} ms</td>
      <td>${(x.content_type || '').split(';')[0]}</td>
      <td>${x.error_message ? esc(x.error_message) : ''}</td>
    </tr>`).join('');

  d.innerHTML = `
    <div class="badges">
      <span class="badge accent">mode: ${esc(c.mode === 'url' ? 'URL · ' + (c.sub_mode || '') : c.mode || '')}</span>
      ${c.batch_size ? `<span class="badge">batch: ${c.batch_size}</span>` : ''}
      ${c.concurrency ? `<span class="badge">concurrency: ${fmt(c.concurrency)}</span>` : ''}
      ${c.duration_ms ? `<span class="badge">duration: ${fmt(Math.round(c.duration_ms / 1000))}s</span>` : ''}
      ${timeoutBadge}
      <span class="badge">parallel: ${c.max_parallel ?? '—'}</span>
      ${r.cancelled ? '<span class="badge bad">cancelled</span>' : ''}
    </div>
    ${targetLines}
    <div class="stat-grid">
      <div class="stat"><div class="k">Success rate</div><div class="v ${s.success_rate >= 99 ? 'ok' : s.success_rate < 80 ? 'bad' : ''}">${s.success_rate ?? 0}%</div></div>
      <div class="stat"><div class="k">Total</div><div class="v">${fmt(s.total_requests)}</div></div>
      <div class="stat"><div class="k">Failed</div><div class="v ${s.failed_requests ? 'bad' : ''}">${fmt(s.failed_requests)}</div></div>
      <div class="stat"><div class="k">Throughput</div><div class="v">${s.throughput_rps ?? 0}<span class="unit"> rps</span></div></div>
    </div>
    <div class="section-title">Latency (ms)</div>
    <div class="lat-grid">
      ${['min', 'avg', 'p50', 'p90', 'p95', 'p99', 'max'].map((k) => `<div class="lat"><div class="k">${k}</div><div class="v">${lat[k] ?? 0}</div></div>`).join('')}
    </div>
    <div class="badges">
      <span class="badge">2xx: ${s.status_2xx ?? 0}</span>
      <span class="badge">3xx: ${s.status_3xx ?? 0}</span>
      <span class="badge">4xx: ${s.status_4xx ?? 0}</span>
      <span class="badge">5xx: ${s.status_5xx ?? 0}</span>
      <span class="badge">timeouts: ${s.timeout_count ?? 0}</span>
      <span class="badge">net err: ${s.network_error_count ?? 0}</span>
      <span class="badge">elapsed: ${s.elapsed_ms ?? 0}ms</span>
    </div>
    <div class="section-title">Requests (first 500)</div>
    <div class="rows">
      <table>
        <thead><tr><th>#</th><th>Status</th><th>Time</th><th>Type</th><th>Error</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="5">No detail rows kept.</td></tr>'}</tbody>
      </table>
    </div>`;
}

// ---- scheduler (cron-like repeat) ------------------------------------
let scheduleTimer = null;
let scheduleRunsLeft = 0;

function startSchedule() {
  const every = Math.max(1, parseInt($('schedEvery').value, 10) || 60);
  const unit = $('schedUnit').value;
  const times = parseInt($('schedTimes').value, 10) || 0; // 0 = forever
  const intervalMs = every * (unit === 'min' ? 60000 : unit === 'hour' ? 3600000 : 1000);
  const opts = buildOpts();
  if (!opts) return;

  scheduleRunsLeft = times;
  const tick = async () => {
    if (!running) await run(buildOpts());
    if (scheduleRunsLeft > 0) {
      scheduleRunsLeft -= 1;
      if (scheduleRunsLeft <= 0) { stopSchedule(); return; }
    }
  };
  stopSchedule(true);
  tick(); // fire immediately
  scheduleTimer = setInterval(tick, intervalMs);
  $('schedStart').disabled = true;
  $('schedStop').disabled = false;
  $('schedStatus').textContent = `Scheduled every ${every} ${unit}${times ? `, ${times} runs` : ', until stopped'}`;
}

function stopSchedule(silent) {
  if (scheduleTimer) { clearInterval(scheduleTimer); scheduleTimer = null; }
  $('schedStart').disabled = false;
  $('schedStop').disabled = true;
  if (!silent) $('schedStatus').textContent = 'Scheduler stopped';
}

// ---- wire ------------------------------------------------------------
$('addCurl').onclick = () => addCurlRow('', 100);
$('runBtn').onclick = () => startRun();
$('stopBtn').onclick = () => {
  repeatStop = true;
  window.api.stop();
  setState('idle', 'Stopping…');
  // If nothing is mid-flight (e.g. between loop runs), unlock now.
  if (!running) { repeatActive = false; resetButtons(); setState('idle', 'Idle'); }
};

// Tab switch: cURL targets vs. Website URL
function setTab(tab) {
  currentTab = tab;
  $('tabCurl').classList.toggle('active', tab === 'curl');
  $('tabUrl').classList.toggle('active', tab === 'url');
  $('curlPane').style.display = tab === 'curl' ? '' : 'none';
  $('urlPane').style.display = tab === 'url' ? '' : 'none';
  $('curlConfig').style.display = tab === 'curl' ? '' : 'none';
}
$('tabCurl').onclick = () => setTab('curl');
$('tabUrl').onclick = () => setTab('url');

// URL load-type toggles which inputs show
$('urlSubMode').onchange = () => {
  const m = $('urlSubMode').value;
  $('urlTotalWrap').style.display = (m === 'fixed' || m === 'concurrency') ? '' : 'none';
  $('urlDurationWrap').style.display = m === 'duration' ? '' : 'none';
};
$('clearHistory').onclick = async () => { if (confirm('Clear all history?')) { await window.api.historyClear(); activeId = null; emptyDetails(); refreshHistory(); } };
$('mode').onchange = () => { $('batchWrap').style.display = $('mode').value === 'bulk' ? 'flex' : 'none'; };
$('autoTimeout').onchange = () => { $('timeout').disabled = false; };
if ($('schedStart')) { $('schedStart').onclick = startSchedule; $('schedStop').onclick = () => stopSchedule(); }

// Native-feeling workspace navigation and menu shortcuts.
function focusSection(id, navId) {
  const section = $(id);
  if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
  document.querySelectorAll('.nav-item').forEach((item) => item.classList.toggle('active', item.id === navId));
}
document.querySelectorAll('.nav-item[data-scroll]').forEach((item) => {
  item.onclick = () => focusSection(item.dataset.scroll, item.id);
});
window.api.onMenuAction?.((action) => {
  if (action === 'setup') focusSection('setupSection', 'navSetup');
  if (action === 'history') focusSection('historySection', 'navHistory');
  if (action === 'details') focusSection('detailsSection', 'navDetails');
  if (action === 'run') startRun();
  if (action === 'stop') $('stopBtn').click();
});
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && running) $('stopBtn').click();
  if (!(event.metaKey || event.ctrlKey)) return;
  if (event.key === '1') focusSection('setupSection', 'navSetup');
  if (event.key === '2') focusSection('historySection', 'navHistory');
  if (event.key === '3') focusSection('detailsSection', 'navDetails');
});

window.api.onProgress((p) => {
  if (p.phase === 'warmup') {
    setState('warmup', 'Probing…');
    $('progressText').textContent = `Warm-up probe ${p.done + 1}…`;
    return;
  }
  setState('running', 'Running…');
  $('progressBar').style.width = p.percent + '%';
  $('progressText').textContent = `${fmt(p.done)} / ${fmt(p.total)} · ${p.percent}%`;
});

addCurlRow('', 100);
refreshHistory();

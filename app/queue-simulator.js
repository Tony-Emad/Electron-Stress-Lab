'use strict';

// Each wave enters one FIFO queue at t=0. Expiry removes waiting and active
// work. A new wave starts once both the wave and its follow-up have settled.
function queueSnapshot({ size, rounds, service, deadline }, elapsed) {
  const waveEnd = Math.min(size * service, deadline);
  const arrival = Math.floor(deadline * 0.9);
  const followStart = Math.max(arrival, waveEnd);
  const followEnd = Math.min(followStart + service, arrival + deadline);
  const period = Math.max(waveEnd, followEnd);
  const wave = Math.min(rounds, 1 + Math.floor(elapsed / period));
  const time = Math.min(period, elapsed - (wave - 1) * period);
  const successful = Math.min(size, Math.floor(deadline / service));
  const completed = Math.min(successful, Math.floor(time / service));
  const pending = time < waveEnd ? size - completed - 1 : 0;
  const followOk = followStart + service <= arrival + deadline;
  let follow = 'scheduled';
  if (time >= followEnd) follow = followOk ? 'completed' : 'timed out';
  else if (time >= followStart) follow = 'processing';
  else if (time >= arrival) follow = 'pending';
  const perWaveOk = successful + Number(followOk);
  return {
    wave, follow, done: elapsed >= rounds * period,
    pending: pending + Number(follow === 'pending'),
    completed: (wave - 1) * perWaveOk + completed + Number(follow === 'completed'),
    expired: (wave - 1) * (size + 1 - perWaveOk)
      + (time >= waveEnd ? size - successful : 0) + Number(follow === 'timed out'),
  };
}

const queueForm = document.getElementById('queueForm');
const queueStatus = document.getElementById('queueStats');
let simulationTimer;
const repeatToggle = document.getElementById('simRepeat');
let quickRepeatActive = false;
repeatToggle.onchange = () => {
  const profile = $('simProfile').value;
  const local = repeatToggle.checked || profile !== 'manual';
  $('runBtn').textContent = profile === 'live' ? '▶ Run live check' : local ? '▶ Run local simulation' : '▶ Run load test';
  $('repeatStatus').hidden = true;
};
$('simProfile').onchange = () => {
  const profile = $('simProfile').value;
  repeatToggle.checked = ['load', 'stress'].includes(profile);
  repeatToggle.disabled = profile === 'live';
  $('schedStart').disabled = profile === 'live' || Boolean(scheduleTimer);
  repeatToggle.onchange();
};
$('simProfile').onchange();
function startQuickRepeat() {
  if (running || simulationTimer || scheduleTimer) {
    alert('Stop the current run, simulation or schedule first.');
    return;
  }
  const targets = readTargets();
  let size = targets.reduce((sum, target) => sum + target.count, 0);
  if (!size) { alert('Enter a cURL and request count in Targets.'); return; }
  if (!$('timeout').value || !$('timeout').reportValidity()) return;
  const deadline = Number($('timeout').value);
  const fallback = Number(queueForm.elements.service.value) || 50;
  let service = fallback;
  let description = 'Manual';
  const profile = $('simProfile').value;
  if (profile !== 'manual') {
    const measured = targets.filter(target => lastTimingSamples.has(target.curl)).length;
    service = Math.max(1, Math.round(targets.reduce((sum, target) =>
      sum + target.count * (lastTimingSamples.get(target.curl) ?? fallback), 0) / size));
    const capacity = Math.max(1, Math.floor(deadline / service));
    const loadSize = Math.max(size, Math.ceil(capacity * 0.8));
    size = profile === 'stress' ? Math.max(loadSize * 2, Math.ceil(capacity * 1.5)) : loadSize;
    description = `${profile === 'stress' ? 'High stress' : 'High load'} · ${service} ms service · ${measured}/${targets.length} targets measured`;
  }
  quickRepeatActive = true;
  running = true;
  repeatToggle.disabled = true;
  $('simProfile').disabled = true;
  $('baselineStart').disabled = true;
  $('schedStart').disabled = true;
  $('runBtn').disabled = true;
  $('stopBtn').disabled = false;
  $('repeatStatus').hidden = false;
  setState('running', 'Simulating');
  startSimulation({ size, rounds: repeatToggle.checked ? Infinity : 1, service, deadline, description });
}
function finishSimulation() {
  clearInterval(simulationTimer);
  simulationTimer = null;
  if (quickRepeatActive) {
    quickRepeatActive = false;
    running = false;
    repeatToggle.disabled = false;
    $('simProfile').disabled = false;
    $('baselineStart').disabled = false;
    $('schedStart').disabled = false;
    $('runBtn').disabled = false;
    $('stopBtn').disabled = true;
    setState('idle', 'Idle');
  }
  for (const input of queueForm.querySelectorAll('input')) input.disabled = false;
  document.getElementById('simStart').disabled = false;
  document.getElementById('simStop').disabled = true;
}
queueForm.onsubmit = (event) => {
  event.preventDefault();
  const config = Object.fromEntries(Array.from(new FormData(queueForm), ([key, value]) => [key, Number(value)]));
  startSimulation(config);
};
function startSimulation(config) {
  for (const input of queueForm.querySelectorAll('input')) input.disabled = true;
  document.getElementById('simStart').disabled = true;
  document.getElementById('simStop').disabled = false;
  const start = performance.now();
  function render() {
    const s = queueSnapshot(config, (performance.now() - start) * 10);
    const waveLabel = Number.isFinite(config.rounds) ? `${s.wave}/${config.rounds}` : `${s.wave} · Until stopped`;
    queueStatus.textContent = `Wave ${waveLabel} · Pending ${s.pending} · Completed ${s.completed} · Timed out ${s.expired} · Follow-up ${s.follow}`;
    if (quickRepeatActive) $('repeatStatus').textContent = `${config.description} · ${config.size} per wave · ${queueStatus.textContent}`;
    if (s.done) finishSimulation();
  }
  simulationTimer = setInterval(render, 80);
  render();
}
document.getElementById('simStop').onclick = () => {
  if (quickRepeatActive) $('repeatStatus').textContent += ' · Stopped';
  finishSimulation();
  queueStatus.textContent += ' · Stopped';
};

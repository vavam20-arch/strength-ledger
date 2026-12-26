// Device-local timer survives navigation and reload. It does not claim background alarms on iOS.
import { h, toast } from './ui.js';
let end = 0, remaining = 0, interval                                        = null;
try { const saved = JSON.parse(localStorage.getItem('rest-timer') ?? '{}'); end = saved.end ?? 0; remaining = saved.remaining ?? 0; } catch { /* optional local state */ }
const left = () => end ? Math.max(0, Math.ceil((end - Date.now()) / 1000)) : remaining;
function persist() { try { localStorage.setItem('rest-timer', JSON.stringify({ end, remaining })); } catch { /* optional */ } }
function paint() {
  const n = left();
  document.querySelectorAll('[data-rest-readout]').forEach((el) => el.textContent = `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`);
  document.querySelectorAll('[data-rest-toggle]').forEach((el) => el.textContent = end ? 'Pause' : remaining ? 'Resume' : 'Start 90 sec');
  if (end && !n) { end = 0; remaining = 0; persist(); toast('Rest timer finished. Start your next set when ready.'); }
}
export function startRest(seconds = 90)       { end = Date.now() + seconds * 1000; remaining = 0; persist(); paint(); }
export function restTimer()              {
  if (!interval) interval = setInterval(paint, 500);
  const box = h('section', { class: 'rest-timer', 'aria-label': 'Rest timer' },
    h('span', { class: 'timer-label' }, 'Rest timer'), h('strong', { 'data-rest-readout': '' }, ''),
    h('button', { class: 'btn small', 'data-rest-toggle': '', onclick: () => {
      if (end) { remaining = left(); end = 0; } else if (remaining) { end = Date.now() + remaining * 1000; remaining = 0; } else startRest();
      persist(); paint();
    } }, 'Start 90 sec'),
    h('button', { class: 'btn small ghost', onclick: () => { end = 0; remaining = 0; persist(); paint(); } }, 'Skip'));
  requestAnimationFrame(paint);
  return box;
}

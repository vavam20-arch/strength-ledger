// Strength Ledger app entry: navigation, sync indicator, offline updates.

import { openDb } from './db.ts';
import { bus } from './store.ts';
import { getStatus, startSync, type SyncStatus } from './sync-client.ts';
import { maybeDailyBackup } from './backup.ts';
import { loadAppearance } from './theme.ts';
import { renderTrain } from './views/train.ts';
import { renderWorkout, startSession, prepareWorkoutVisit } from './views/workout.ts';
import { renderHistory } from './views/history.ts';
import { renderRecovery } from './views/recovery.ts';
import { recordingReviewCount } from './views/overview.ts';
import { renderRecap } from './views/recap.ts';
import { renderBody } from './views/body.ts';
import { renderMore } from './views/more.ts';
import { fill, h, icon, toast } from './ui.ts';

const main = document.getElementById('main')!;
const tabs = document.getElementById('tabs')!;
const pill = document.getElementById('sync-pill')!;

type Route = { name: 'train' | 'workout' | 'history' | 'recovery' | 'recap' | 'body' | 'more'; id?: string };

function route(): Route {
  const hash = location.hash.replace(/^#/, '');
  const [name, id] = hash.split('/');
  if (name === 'recap') return { name: 'recap', id };
  if (name === 'w' && id) return { name: 'workout', id };
  if (name === 'recovery' || name === 'history' || name === 'body' || name === 'more') return { name };
  return { name: 'train' };
}

let lastRoute = '';
let rendering = false;
let queued = false;
async function render(): Promise<void> {
  if (rendering) {
    queued = true;
    return;
  }
  rendering = true;
  try {
    const hash = location.hash.replace(/^#/, '');
    if (hash.startsWith('start/')) {
      const id = await startSession(hash.slice(6));
      location.replace(`#w/${id}`);
      return;
    }
    const r = route();
    for (const a of tabs.querySelectorAll('a')) a.setAttribute('aria-current', a.dataset['tab'] === (r.name === 'workout' ? 'train' : r.name === 'recap' ? 'history' : r.name) ? 'page' : 'false');
    const historyTab = tabs.querySelector<HTMLAnchorElement>('[data-tab=history]')!;
    historyTab.querySelector('.tab-badge')?.remove();
    const pending = await recordingReviewCount();
    historyTab.setAttribute('aria-label', pending ? `History, ${pending} recordings to review` : 'History');
    if (pending) historyTab.append(h('span', { class: 'tab-badge', 'aria-hidden': 'true' }, String(pending)));
    main.dataset['view'] = r.name;
    if (r.name === 'workout') {
      if (lastRoute !== `workout:${r.id}`) prepareWorkoutVisit(r.id!);
      await renderWorkout(main, r.id!);
    }
    else if (r.name === 'recap') await renderRecap(main, r.id ?? '');
    else if (r.name === 'recovery') await renderRecovery(main);
    else if (r.name === 'history') await renderHistory(main);
    else if (r.name === 'body') await renderBody(main);
    else if (r.name === 'more') await renderMore(main);
    else await renderTrain(main);
    const routeKey = `${r.name}:${r.id ?? ''}`;
    if (lastRoute !== routeKey && r.name !== 'workout') window.scrollTo({ top: 0, behavior: 'instant' });
    lastRoute = routeKey;
  } catch (e) {
    fill(main, h('div', { class: 'card' }, h('h2', null, 'This screen didn’t load'), h('p', null, (e as Error).message), h('p', { class: 'note' }, 'Your saved data is not affected. Try again, or reload the app.')));
    console.error(e);
  } finally {
    rendering = false;
    if (queued) {
      queued = false;
      void render();
    }
  }
}

function showSync(s: SyncStatus): void {
  const label =
    s.state === 'synced' ? 'Synced' : s.state === 'syncing' ? (s.pending ? `Syncing ${s.pending}` : 'Syncing') : s.state === 'offline' ? (s.pending ? `Offline, ${s.pending} saved here` : 'Offline, saved here') : s.state === 'error' ? 'Sync problem' : 'Sync off';
  pill.className = `pill ${s.state}`;
  pill.textContent = label;
  pill.setAttribute('aria-label', `Sync status: ${label}`);
}

let refreshTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleRefresh(): void {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => void render(), 250);
}

async function boot(): Promise<void> {
  await openDb();
  await loadAppearance();
  // Ask the browser not to clear this app's storage (granted to Home Screen apps by WebKit heuristics).
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* not supported */
  }
  window.addEventListener('hashchange', () => void render());
  bus.addEventListener('change', (e) => {
    const detail = (e as CustomEvent).detail as { remote?: boolean } | undefined;
    // The workout screen updates itself for its own edits; refresh it only for changes from another device.
    if (route().name !== 'workout' || detail?.remote) scheduleRefresh();
    // The other device may have changed the appearance.
    if (detail?.remote) void loadAppearance();
  });
  let backedUp = false;
  bus.addEventListener('sync', (e) => {
    const s = (e as CustomEvent).detail as SyncStatus;
    showSync(s);
    // Keep the More page's sync status current, unless the user is typing there.
    if (route().name === 'more' && !(document.activeElement instanceof HTMLInputElement)) scheduleRefresh();
    if (s.state === 'synced' && !backedUp) {
      backedUp = true;
      void maybeDailyBackup().catch(() => undefined);
    }
  });
  showSync(getStatus());
  pill.addEventListener('click', () => {
    location.hash = '#more';
  });
  await render();
  await startSync();
  registerServiceWorker();
}

function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;
  // A new version activates by itself (the service worker skips waiting). The first install
  // just takes control quietly; a later update offers a reload so the new code is used.
  const hadController = navigator.serviceWorker.controller != null;
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => toast('Offline mode is unavailable in this browser.'));
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || document.querySelector('.update-bar')) return;
    document.body.append(h('div', { class: 'update-bar', role: 'status' }, 'A new version is ready.', h('button', { type: 'button', class: 'btn small', onclick: () => location.reload() }, 'Update')));
  });
}

void boot();
export { icon };

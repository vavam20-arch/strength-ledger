// More tab: sync setup, import, backups and export, storage status, the program.

import { fill, h, icon, sheet, toast } from '../ui.ts';
import { currentKey, getStatus, setUpSync, syncNow, useSyncKey } from '../sync-client.ts';
import { importFile } from '../importer.ts';
import { exportFile, maybeDailyBackup, restoreBackup } from '../backup.ts';
import { count, getLocal } from '../db.ts';
import { programSection } from './program.ts';
import { getAppearance, setAppearance, type Appearance } from '../theme.ts';
import { shortDate } from '../dates.ts';
import { backupCounts, parseBackup } from '../../../src/backup-format.ts';
import { APP_VERSION } from '../version.ts';
import { healthSection } from './watch.ts';

/** Show the key in full right after setup, so the user can copy it to the other device. */
let revealKey = false;

export async function renderMore(root: HTMLElement): Promise<void> {
  const key = await currentKey();
  const st = getStatus();
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
  const counts = await Promise.all((['sessions', 'sets', 'cardio', 'measurements'] as const).map(async (t) => [t, await count(t)] as const));
  const lastBackup = await getLocal<string | null>('lastBackup', null);
  const lastExport = await getLocal<string | null>('lastExport', null);

  fill(
    root,
    h('header', { class: 'page-head' }, h('h1', null, 'Settings')),
    await programSection(() => void renderMore(root)),
    appearanceSection(await getAppearance(), root),
    syncSection(key, st, root),
    await healthSection(key, () => void renderMore(root)),
    importSection(root),
    h('section', { class: 'card' },
      h('h2', null, 'Backups'),
      h('p', null, `Daily snapshot on the server: ${lastBackup ? `last ${shortDate(lastBackup)}` : 'not yet'} (kept 90 days).`),
      h('p', null, `Export file: ${lastExport ? `last ${shortDate(lastExport)}` : 'not yet'}. Save it to iCloud Drive once a week.`),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn', onclick: async () => {
          const r = await exportFile();
          toast(`Exported ${r.records.toLocaleString()} records to ${r.name}.`);
        } }, 'Export file'),
        restoreControl(root),
        key ? h('button', { type: 'button', class: 'btn ghost', onclick: async () => {
          const d = await maybeDailyBackup();
          toast(d ? `Backed up for ${shortDate(d)}.` : 'Today is already backed up, or sync is not finished yet.');
        } }, 'Back up now') : null)),
    h('section', { class: 'card' },
      h('h2', null, 'This device'),
      h('p', null, persisted ? 'Storage is marked persistent: iOS should not clear it.' : 'Storage is best-effort. Opening the app from the Home Screen and syncing keep your data safe.'),
      h('ul', { class: 'plain-list' }, counts.map(([t, n]) => h('li', null, h('span', null, t[0]!.toUpperCase() + t.slice(1)), h('span', { class: 'mono' }, n.toLocaleString()))))),
    h('p', { class: 'note center' }, `Strength Ledger ${APP_VERSION}`),
  );
}

function syncSection(key: string | null, st: ReturnType<typeof getStatus>, root: HTMLElement): HTMLElement {
  if (key) {
    const shown = h('code', { class: 'key' }, revealKey ? key : '•••••-•••••-•••••-•••••-•••••-•••••');
    return h('section', { class: 'card' },
      h('h2', null, 'Sync'),
      h('p', null, describe(st)),
      st.message ? h('p', { class: 'note warn' }, st.message) : null,
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn', onclick: async () => {
          await syncNow();
          void renderMore(root);
        } }, 'Sync now'),
        h('button', { type: 'button', class: 'btn ghost', onclick: () => {
          shown.textContent = key;
        } }, 'Show key'),
        h('button', { type: 'button', class: 'btn ghost', onclick: () => copy(key) }, 'Copy key')),
      shown,
      h('p', { class: 'note' }, 'To add another device, copy this key here and paste it there (More › Sync › I have a sync key). Keep it private; it unlocks your data.'));
  }
  const code = h('input', { type: 'text', autocapitalize: 'characters', autocomplete: 'off', placeholder: 'Setup code', 'aria-label': 'Setup code', class: 'text-input' });
  const keyIn = h('input', { type: 'text', autocapitalize: 'characters', autocomplete: 'off', placeholder: 'XXXXX-XXXXX-…', 'aria-label': 'Sync key', class: 'text-input' });
  return h('section', { class: 'card' },
    h('h2', null, 'Sync'),
    h('p', null, 'Your workouts are saved on this device. Turn on sync to share them with your other device and keep a copy in your Cloudflare account.'),
    h('form', { class: 'stack', onsubmit: async (e: Event) => {
      e.preventDefault();
      try {
        await setUpSync((code as HTMLInputElement).value);
        revealKey = true;
        toast('Sync is on. Copy the key below to your other device.', 4000);
        (document.activeElement as HTMLElement | null)?.blur();
        await renderMore(root);
      } catch (err) {
        toast((err as Error).message, 4000);
      }
    } }, h('h3', null, 'First device'), code, h('button', { class: 'btn primary', type: 'submit' }, 'Turn on sync')),
    h('form', { class: 'stack', onsubmit: async (e: Event) => {
      e.preventDefault();
      try {
        await useSyncKey((keyIn as HTMLInputElement).value);
        toast('Sync is on. Pulling your history…');
        void renderMore(root);
      } catch (err) {
        toast((err as Error).message, 4000);
      }
    } }, h('h3', null, 'I have a sync key'), keyIn, h('button', { class: 'btn', type: 'submit' }, 'Connect this device')));
}

// Import results live outside the page so they survive the page refreshing while records save.
let importLog: string[] = [];
let importNow = '';
const drawImportLog = (): void => {
  const el = document.getElementById('import-log');
  if (el) fill(el, ...importLog.map((line) => h('li', null, line)), importNow ? h('li', { class: 'muted' }, importNow) : null);
};

function importSection(root: HTMLElement): HTMLElement {
  const file = h('input', { type: 'file', accept: '.xlsx,.json', multiple: true, 'aria-label': 'Choose export files', onchange: async (e: Event) => {
    const files = [...((e.target as HTMLInputElement).files ?? [])];
    importLog = [];
    for (const f of files) {
      try {
        const r = await importFile(f, (m) => {
          importNow = `${f.name}: ${m}`;
          drawImportLog();
        });
        importLog.push(`${f.name}: ${r.added.toLocaleString()} new records. ${Object.entries(r.totals).map(([k, v]) => `${k} ${v.toLocaleString()}`).join(', ')}.`);
      } catch (err) {
        importLog.push(`${f.name}: ${(err as Error).message}`);
      }
      importNow = '';
      drawImportLog();
    }
    void syncNow();
    void renderMore(root);
  } });
  const log = h('ul', { id: 'import-log', class: 'note import-log', role: 'status' });
  queueMicrotask(drawImportLog);
  return h('section', { class: 'card' },
    h('h2', null, 'Import history'),
    h('p', null, 'Choose your Fitbod export (.xlsx) and your earlier app log (.json). Importing twice adds nothing. Do this once, on your Mac; your iPhone gets the history through sync.'),
    h('label', { class: 'btn file' }, icon('plus'), 'Choose files', file),
    log);
}

function describe(st: ReturnType<typeof getStatus>): string {
  const when = st.lastSync ? new Date(st.lastSync).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null;
  switch (st.state) {
    case 'synced':
      return `Up to date${when ? `, ${when}` : ''}.`;
    case 'syncing':
      return st.pending ? `Syncing ${st.pending.toLocaleString()} changes.` : 'Syncing…';
    case 'offline':
      return `Offline. ${st.pending ? `${st.pending} changes are saved here and will send when you are back online.` : 'Everything is saved on this device.'}`;
    case 'error':
      return `Sync problem. ${st.pending ? `${st.pending} changes are waiting, safely saved here.` : ''}`;
    default:
      return 'Not set up.';
  }
}

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied.');
  } catch {
    toast('Copy did not work here. Select the key and copy it manually.');
  }
}

function appearanceSection(current: Appearance, root: HTMLElement): HTMLElement {
  const options: Array<[Appearance, string]> = [['auto', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']];
  return h('section', { class: 'card appearance' },
    h('h2', null, 'Appearance'),
    h('div', { class: 'segs wide', role: 'radiogroup', 'aria-label': 'Appearance' },
      options.map(([mode, label]) =>
        h('button', {
          type: 'button',
          role: 'radio',
          'aria-checked': String(mode === current),
          class: `seg wide${mode === current ? ' on' : ''}`,
          onclick: async () => {
            await setAppearance(mode);
            void syncNow();
            void renderMore(root);
          },
        }, label))),
    h('p', { class: 'note' }, current === 'auto' ? 'Follows your iPhone or Mac setting, including automatic switching at sunset.' : `Always ${current}, whatever your device is set to. Your other device follows after it syncs.`));
}

function restoreControl(root: HTMLElement): HTMLElement {
  const input = h('input', { type: 'file', accept: '.json,application/json', 'aria-label': 'Choose Strength Ledger backup', onchange: async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      if (file.size > 50 * 1024 * 1024) throw new Error('Choose a backup smaller than 50 MB.');
      const backup = parseBackup(await file.text());
      const counts = backupCounts(backup);
      const body = h('div', { class: 'stack' }, h('p', null, `Exported ${backup.exportedAt.slice(0, 10)}.`),
        h('p', null, 'Restore missing records only. Existing records, edits and deletions on this device are kept. This does not roll back your history or settings.'),
        h('ul', { class: 'plain-list' }, counts.map((x) => h('li', null, x.table, String(x.count)))),
        h('p', { class: 'note' }, 'A safety copy of this device is kept locally before restoring.'),
        h('button', { class: 'btn primary', onclick: async (event: Event) => {
          const button = event.currentTarget as HTMLButtonElement;
          button.disabled = true;
          try { const n = await restoreBackup(backup); confirm.close(); toast(`Restored ${n.toLocaleString()} missing records.`); await renderMore(root); }
          catch (e) { toast((e as Error).message); button.disabled = false; }
        } }, 'Restore missing records'));
      const confirm = sheet('Review backup recovery', body);
    } catch (e) { toast((e as Error).message); }
    input.value = '';
  } });
  return h('label', { class: 'btn file' }, 'Restore from file', input);
}


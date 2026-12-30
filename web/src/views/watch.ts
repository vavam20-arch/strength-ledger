import { get, getAll } from '../db.ts';
import { h, sheet, toast } from '../ui.ts';
import { syncNow } from '../sync-client.ts';
import { WATCH_STATUS_ID, watchWorkoutsBetween, type WatchConnection, type WatchWorkout } from '../../../src/watch.ts';
import type { SyncedRecord } from '../../../src/sync/merge.ts';

export const healthWorkouts = async (first: string, last: string): Promise<WatchWorkout[]> => watchWorkoutsBetween(await getAll<SyncedRecord>('settings'), first, last);

export async function healthSection(key: string | null, refresh: () => void): Promise<HTMLElement> {
  const status = await get<WatchConnection>('settings', WATCH_STATUS_ID);
  const request = async (method: string): Promise<Record<string, unknown>> => {
    const response = await fetch('/api/watch/connection', { method, headers: { authorization: `Bearer ${key}` }, cache: 'no-store' });
    const data = await response.json() as Record<string, unknown>;
    if (!response.ok) throw new Error(response.status === 404 ? 'The Health connection service is not available yet.' : String(data['error'] ?? 'Could not update the Health connection.'));
    return data;
  };
  const action = async (button: HTMLButtonElement, work: () => Promise<void>) => {
    button.disabled = true;
    try { await work(); } catch (error) { toast((error as Error).message, 5000); }
    finally { button.disabled = false; }
  };
  return h('section', { class: 'card', 'aria-labelledby': 'health-heading' },
    h('h2', { id: 'health-heading' }, 'Apple Health'),
    h('p', null, status?.connected ? 'iPhone helper connected.' : 'Connect the Ledger Health helper on your iPhone to sync saved workout summaries.'),
    h('p', { class: 'note' }, status?.lastSyncAt ? `Last helper check: ${new Date(status.lastSyncAt).toLocaleString()}.` : 'No successful helper check yet.'),
    h('p', { class: 'note' }, status?.connected ? 'Initial sync covers 30 days. Update the helper and review Health access to add sleep. iOS can delay background updates.' : 'Install Ledger Health first, then allow the Health data you choose. Initial sync covers 30 days.'),
    h('p', { class: 'note' }, 'Daily recaps bring logged sets, Watch sessions and available sleep together. Review possible manual/Watch matches to avoid counting cardio twice. Planned sets stay unchanged.'),
    h('button', { type: 'button', class: 'btn', disabled: !key || !navigator.onLine, onclick: (event: Event) => void action(event.currentTarget as HTMLButtonElement, async () => {
      const data = await request('POST');
      const modal = sheet('Connect your iPhone', h('div', { class: 'stack' },
        h('p', null, 'Paste this one-time code into the Ledger Health helper. It expires in 10 minutes. Connecting a new helper replaces the previous helper connection.'),
        h('code', { class: 'key', 'aria-label': 'Health connection code' }, String(data['code'])),
        h('button', { class: 'btn primary', onclick: async () => {
          try { await navigator.clipboard.writeText(String(data['code'])); toast('Connection code copied.'); }
          catch { toast('Select the code and copy it manually.'); }
        } }, 'Copy connection code'),
        h('button', { class: 'btn', onclick: () => modal.close() }, 'Done')));
    }) }, status?.connected ? 'Create replacement connection code' : 'Create connection code'),
    !key ? h('p', { class: 'note' }, 'Set up Strength Ledger sync first.') : null,
    status?.connected ? h('button', { type: 'button', class: 'btn ghost danger-text', disabled: !key || !navigator.onLine, onclick: () => {
      const modal = sheet('Disconnect the Health helper?', h('div', { class: 'stack' },
        h('p', null, 'This stops future uploads from the connected helper and invalidates waiting connection codes. Imported workout history stays saved.'),
        h('button', { class: 'btn danger', onclick: (event: Event) => void action(event.currentTarget as HTMLButtonElement, async () => {
          await request('DELETE'); await syncNow(); modal.close(); refresh(); toast('Health helper disconnected.');
        }) }, 'Disconnect helper')));
    } }, 'Disconnect helper') : null);
}

export function healthDaySection(workouts: WatchWorkout[]): HTMLElement | null {
  if (!workouts.length) return null;
  return h('section', { class: 'card health-sessions', 'aria-label': 'Apple Health sessions' },
    h('h3', null, 'Apple Health sessions'),
    h('p', { class: 'note' }, 'Saved session summaries. Shown separately from logged sets and manual cardio to avoid counting them twice.'),
    workouts.map((workout) => {
      const time = new Intl.DateTimeFormat(undefined, { timeZone: workout.timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(workout.startTime));
      const items = [`${Math.round(workout.durationSec / 60)} min`,
        workout.avgHeartRate != null ? `average ${Math.round(workout.avgHeartRate)} bpm` : 'heart rate unavailable',
        workout.maxHeartRate != null ? `peak ${Math.round(workout.maxHeartRate)} bpm` : null].filter(Boolean);
      return h('div', { class: 'health-session' },
        h('div', { class: 'row between' }, h('strong', null, workout.activity), h('time', { datetime: workout.startTime }, time)),
        h('p', null, items.join(', ')),
        h('p', { class: 'note' }, `${workout.sourceName}, ${workout.timeZone}`));
    }));
}

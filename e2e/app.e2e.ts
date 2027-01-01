// End-to-end tests in Chromium at iPhone 17 Pro size (and a Mac window for the second device),
// against the built app and the real Worker running on SQLite.
// Usage: node scripts/build-web.ts && node --test e2e/app.e2e.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { startServer } from '../scripts/serve.ts';
import { importFitbod } from '../src/import/fitbod.ts';
import { importEarlierApp } from '../src/import/earlier-app.ts';
import { USER_DECISIONS as UD } from '../src/decisions.ts';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright') as typeof import('playwright');
type Browser = import('playwright').Browser;
type BrowserContext = import('playwright').BrowserContext;
type Page = import('playwright').Page;

const SETUP = 'E2E-SETUP-CODE';
const SHOTS = process.env['SHOTS'] ?? '';
const FITBOD = 'data/private/FitBod workouts history.xlsx';
const EARLIER = 'data/private/fit-build-log-2026-10-27.json';
const MON = '2026-11-02T10:00:00-05:00';

let server: Awaited<ReturnType<typeof startServer>>;
let browser: Browser;
let phoneCtx: BrowserContext;
let macCtx: BrowserContext;
let phone: Page;
let mac: Page;
const errors: string[] = [];

async function newDevice(kind: 'phone' | 'mac'): Promise<[BrowserContext, Page]> {
  const ctx = await browser.newContext(
    kind === 'phone'
      ? { viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, timezoneId: 'America/New_York', locale: 'en-US' }
      : { viewport: { width: 1280, height: 820 }, timezoneId: 'America/New_York', locale: 'en-US' },
  );
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${kind}: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`${kind} console: ${m.text()}`);
  });
  await page.clock.setFixedTime(new Date(MON));
  await page.goto(server.url + '/');
  await page.waitForSelector('h1');
  return [ctx, page];
}

const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  try {
    await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, scale: 'css', timeout: 15_000 });
  } catch (e) {
    console.log(`screenshot ${name} skipped: ${(e as Error).message.split('\n')[0]}`);
  }
};

/** Count records in a store of the app's IndexedDB (deleted ones excluded). */
const countIn = (page: Page, store: string) =>
  page.evaluate(
    (s) =>
      new Promise<number>((res, rej) => {
        const r = indexedDB.open('strength-ledger');
        r.onsuccess = () => {
          const q = r.result.transaction(s).objectStore(s).getAll();
          q.onsuccess = () => res((q.result as Array<{ deleted?: boolean }>).filter((x) => !x.deleted).length);
          q.onerror = () => rej(q.error);
        };
      }),
    store,
  );

const allIn = <T>(page: Page, store: string) =>
  page.evaluate(
    (s) =>
      new Promise<unknown[]>((res) => {
        const r = indexedDB.open('strength-ledger');
        r.onsuccess = () => {
          const q = r.result.transaction(s).objectStore(s).getAll();
          q.onsuccess = () => res(q.result as unknown[]);
        };
      }),
    store,
  ) as Promise<T[]>;

const syncNow = (page: Page) => page.evaluate(async () => (await import('/web/src/sync-client.js')).syncNow());
const pill = (page: Page) => page.locator('#sync-pill').textContent();
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

before(async () => {
  server = await startServer(8791, SETUP);
  browser = await chromium.launch();
  [phoneCtx, phone] = await newDevice('phone');
});

after(async () => {
  await browser?.close();
  await server?.close();
});

test('the week board loads with a suggested workout and fits the iPhone screen', async () => {
  assert.match((await phone.locator('h1').textContent()) ?? '', /Your training week/);
  await phone.locator('.hero-card').waitFor();
  assert.equal(await phone.locator('.week-row').count(), 6);
  assert.ok(await noSideScroll(phone), 'no sideways scrolling');
  await shot(phone, '01-train');
});

test('logging sets: one tap, done as planned, edited reps, extra set; saved through a reload', async () => {
  await phone.locator('.hero-card').click();
  await phone.waitForSelector('.slot:visible');
  const first = phone.locator('.slot').first();
  const firstName = await first.locator('h2').textContent();
  // No history on this device yet: the chest press asks for a baseline weight.
  const w1 = first.getByRole('textbox', { name: 'Set 1 weight' });
  await w1.fill('150');
  await w1.press('Enter');
  await first.getByRole('button', { name: 'Log set 1' }).click();
  await first.getByRole('button', { name: 'Set 1 logged; tap to undo' }).waitFor();
  assert.equal(await first.getByRole('textbox', { name: 'Set 2 weight' }).inputValue(), '150', 'later sets start from the weight used');
  await first.getByRole('button', { name: 'Log set 2' }).click();
  await first.getByRole('button', { name: 'Log set 3' }).click();
  await phone.waitForFunction(() => document.querySelectorAll('.slot')[0]?.querySelectorAll('.check.on').length === 3);
  await phone.locator('.completed-lift').first().locator(':scope > summary').click();
  await first.getByRole('button', { name: 'Extra set' }).click();
  await first.getByRole('button', { name: 'Log set +1' }).click();
  await phone.waitForFunction(() => document.querySelectorAll('.slot')[0]?.querySelectorAll('.check.on').length === 4);

  const second = phone.locator('.slot').nth(1);
  const reps = second.getByRole('textbox', { name: 'Set 1 reps' });
  await reps.fill('6');
  await reps.press('Enter');
  await second.getByRole('button', { name: 'Log set 1' }).click();
  await second.getByRole('button', { name: 'Set 1 logged; tap to undo' }).waitFor();
  assert.ok(await noSideScroll(phone), 'workout screen has no sideways scrolling');
  await shot(phone, '02-workout');

  await phone.reload();
  await phone.waitForSelector('.slot:visible');
  assert.equal(await phone.locator('.slot').first().locator('h2').textContent(), firstName);
  assert.equal(await phone.locator('.slot').first().locator('.check.on').count(), 4);
  const sets = await allIn<{ kind: string; reps: number; slotKey: string }>(phone, 'sets');
  assert.equal(sets.length, 5);
  assert.equal(sets.filter((s) => s.kind === 'extra').length, 1);
  assert.ok(sets.some((s) => s.reps === 6), 'edited reps were saved');
  assert.match((await pill(phone)) ?? '', /Sync off/);
});

test('works with no signal: the app reopens from the offline cache and still saves sets', async () => {
  await phone.waitForFunction(() => navigator.serviceWorker?.controller != null || navigator.serviceWorker.ready.then(() => true));
  await phone.evaluate(() => navigator.serviceWorker.ready);
  await phone.reload(); // now controlled by the service worker
  await phone.waitForSelector('.slot:visible');
  await phoneCtx.setOffline(true);
  await phone.reload();
  await phone.waitForSelector('.slot:visible');
  const third = phone.locator('.slot').nth(2);
  await third.getByRole('button', { name: 'Log set 1' }).click();
  await third.getByRole('button', { name: 'Set 1 logged; tap to undo' }).waitFor();
  assert.equal(await countIn(phone, 'sets'), 6);
  await phoneCtx.setOffline(false);
});

test('catch-up logging dates new sets on the day they were done', async () => {
  const fourth = phone.locator('.slot').nth(3);
  await phone.getByLabel('Date these sets were performed').fill('2026-11-01');
  await phone.getByText('Catch-up mode').waitFor();
  await fourth.getByRole('button', { name: 'Log set 1' }).click();
  await fourth.getByRole('button', { name: 'Set 1 logged; tap to undo' }).waitFor();
  const sets = await allIn<{ performedDate: string; slotKey: string }>(phone, 'sets');
  assert.equal(sets.filter((s) => s.performedDate === '2026-11-01').length, 1);
  assert.equal(sets.filter((s) => s.performedDate === '2026-11-02').length, 6);
});

test('weigh-in saves from Progress', async () => {
  await phone.goto(server.url + '/#train');
  await phone.getByRole('link', { name: 'Progress', exact: true }).click();
  await phone.getByRole('button', { name: 'Log weigh-in', exact: true }).click();
  await phone.getByLabel('Bodyweight in pounds').fill('217.4');
  await phone.getByRole('button', { name: 'Save' }).click();
  await phone.getByText('217.4 lb', { exact: true }).last().waitFor();
  const m = await allIn<{ bodyWeight: number; date: string }>(phone, 'measurements');
  assert.deepEqual(m.map((x) => [x.date, x.bodyWeight]), [['2026-11-02', 217.4]]);
});

let syncKey = '';
test('sync: the iPhone turns sync on and uploads everything it saved offline', async () => {
  await phone.goto(server.url + '/#more');
  await phone.getByLabel('Setup code').fill(SETUP.toLowerCase());
  const setupResponse = phone.waitForResponse((r) => r.url().endsWith('/api/setup'));
  await phone.getByRole('button', { name: 'Turn on sync' }).click();
  const response = await setupResponse;
  assert.equal(response.status(), 200, 'test-only pairing request succeeds');
  await phone.waitForTimeout(300);
  await phone.reload();
  await phone.getByRole('button', { name: 'Show key', exact: true }).click();
  syncKey = ((await phone.locator('code.key').first().textContent()) ?? '').trim();
  assert.match(syncKey, /^[A-Z0-9]{5}(-[A-Z0-9]{5}){5}$/);
  await syncNow(phone);
  await phone.waitForFunction(() => document.querySelector('#sync-pill')?.textContent === 'Synced');
  assert.equal(await countIn(phone, 'outbox'), 0);
  const rows = server.env.DB as unknown as { raw: { prepare: (s: string) => { all: () => Array<{ tbl: string; n: number }> } } };
  const byTable = Object.fromEntries(rows.raw.prepare('SELECT tbl, count(*) n FROM records GROUP BY tbl').all().map((r) => [r.tbl, r.n]));
  assert.equal(byTable['sets'], 7);
  assert.equal(byTable['sessions'], 1);
  assert.equal(byTable['measurements'], 1);
  await shot(phone, '03-more-synced');
});

test('sync: the Mac connects with the key and receives the workout', async () => {
  [macCtx, mac] = await newDevice('mac');
  await mac.goto(server.url + '/#more');
  await mac.getByLabel('Sync key').fill(syncKey.toLowerCase());
  await mac.getByRole('button', { name: 'Connect this device' }).click();
  await mac.waitForFunction(() => document.querySelector('#sync-pill')?.textContent === 'Synced');
  assert.equal(await countIn(mac, 'sets'), 7);
  assert.equal(await countIn(mac, 'sessions'), 1);
  await mac.goto(server.url + '/#history');
  await mac.waitForSelector('.calendar');
  await shot(mac, '04-mac-history');
});

test('sync conflict: edits to different fields on two offline devices both survive; the later edit wins a clash', async () => {
  const sets = await allIn<{ id: string; weight: number; reps: number; kind: string }>(phone, 'sets');
  const target = sets.find((s) => s.kind === 'work')!;
  const edit = (page: Page, changes: Record<string, unknown>) =>
    page.evaluate(async ([id, ch]) => {
      const store = await import('/web/src/store.js');
      await store.update('sets', id as string, ch as Record<string, unknown>);
    }, [target.id, changes] as const);
  await phoneCtx.setOffline(true);
  await macCtx.setOffline(true);
  await phone.clock.setFixedTime(new Date('2026-11-02T18:00:00-05:00'));
  await edit(phone, { reps: 11, note: 'from phone' });
  await mac.clock.setFixedTime(new Date('2026-11-02T18:05:00-05:00'));
  await edit(mac, { weight: target.weight + 5, reps: 9 });
  await phoneCtx.setOffline(false);
  await macCtx.setOffline(false);
  await syncNow(phone);
  await syncNow(mac);
  await syncNow(phone);
  for (const page of [phone, mac]) {
    const s = (await allIn<{ id: string; weight: number; reps: number; note: string }>(page, 'sets')).find((x) => x.id === target.id)!;
    assert.equal(s.weight, target.weight + 5);
    assert.equal(s.reps, 9, 'the later reps edit wins');
    assert.equal(s.note, 'from phone', 'the note from the other device is kept');
  }
});

test('import on the Mac: totals match the files, a second import adds nothing, and the iPhone receives it all', { timeout: 600_000 }, async (t) => {
  if (!existsSync(FITBOD) || !existsSync(EARLIER)) return t.skip('private exports not present');
  const fb = await importFitbod(new Uint8Array(readFileSync(FITBOD)), 'fitbod.xlsx', { mergeSplitSessions: UD.mergeFitbodSplitSessions, renames: UD.fitbodRenames });
  const ea = await importEarlierApp(new Uint8Array(readFileSync(EARLIER)), 'log.json', { dedupePushups: UD.dedupePushups, openLatestSession: UD.openSessions === 'finish' });
  const expected = {
    sessions: fb.sessions.length + ea.sessions.length + 1,
    sets: fb.sets.length + ea.sets.length + 7,
    cardio: fb.cardio.length + ea.cardio.length,
    pushups: fb.pushups.length + ea.pushups.length,
    measurements: fb.measurements.length + ea.measurements.length + 1,
  };
  await mac.goto(server.url + '/#more');
  const input = mac.getByLabel('Choose export files');
  await input.setInputFiles([FITBOD, EARLIER]);
  await mac.getByText(/fit-build-log-2026-10-27\.json: [\d,]+ new records/).waitFor({ timeout: 300_000 });
  for (const [store, n] of Object.entries(expected)) assert.equal(await countIn(mac, store), n, `${store} on the Mac`);

  await mac.goto(server.url + '/#more');
  await mac.getByLabel('Choose export files').setInputFiles([FITBOD, EARLIER]);
  await mac.getByText(/fit-build-log-2026-10-27\.json: 0 new records/).waitFor({ timeout: 300_000 });
  await mac.getByText(/FitBod workouts history\.xlsx: 0 new records/).waitFor();

  const started = Date.now();
  await syncNow(mac);
  assert.equal(await countIn(mac, 'outbox'), 0);
  const pushSeconds = (Date.now() - started) / 1000;
  await syncNow(phone);
  for (const [store, n] of Object.entries(expected)) assert.equal(await countIn(phone, store), n, `${store} on the iPhone`);
  t.diagnostic(`Mac upload of ${Object.values(expected).reduce((a, b) => a + b, 0).toLocaleString()} records: ${pushSeconds.toFixed(1)} s`);

  await phone.goto(server.url + '/#history');
  await phone.waitForSelector('.calendar');
  await shot(phone, '05-phone-history');
  await phone.goto(server.url + '/#body');
  await phone.waitForSelector('h1');
  assert.ok(await noSideScroll(phone));
  await shot(phone, '06-phone-body');
});

test('the earlier app’s open Upper B is listed so it can be finished', async (t) => {
  // Needs the import test above, which needs both exports.
  if (!existsSync(FITBOD) || !existsSync(EARLIER)) return t.skip('private exports not present');
  await phone.goto(server.url + '/#train');
  await phone.getByText('Open from your previous plan').waitFor();
  await phone.locator('.week-row', { hasText: 'Open' }).first().click();
  await phone.waitForSelector('.slot:visible');
  await shot(phone, '07-legacy-open');
  // Imported weights make the chest press a loaded exercise, even if it was first shown before the import arrived.
  assert.equal(await phone.locator('.slot', { hasText: 'Seated Chest Press' }).getByText('Bodyweight').count(), 0);
  assert.equal(await phone.locator('.slot', { hasText: 'Seated Chest Press' }).getByRole('textbox', { name: 'Set 1 weight' }).inputValue(), '170');
  await phone.getByRole('button', { name: 'Finish workout' }).click();
  await phone.waitForFunction(() => location.hash === '#train');
  assert.equal(await phone.getByText('Open from your previous plan').count(), 0);
});

test('targets on a new workout use the imported history', async (t) => {
  if (!existsSync(FITBOD)) return t.skip('private exports not present');
  await phone.goto(server.url + '/#train');
  await phone.locator('.week-line').waitFor();
  await shot(phone, '07b-train-progress');
  await phone.emulateMedia({ colorScheme: 'dark' });
  await shot(phone, '07c-train-dark');
  await phone.emulateMedia({ colorScheme: 'light' });
  const row = phone.locator('.week-row').filter({ hasNotText: /Done|\d+\/\d+/ }).first();
  await row.click();
  await phone.waitForSelector('.slot:visible');
  const withTargets = await phone.locator('.slot .target').count();
  assert.ok(withTargets >= 3, `expected targets, found ${withTargets}`);
  await phone.locator('.why summary').first().click();
  await shot(phone, '08-new-workout-targets');
});

test('a new week starts empty on Monday', async () => {
  await phone.clock.setFixedTime(new Date('2026-11-09T07:00:00-05:00'));
  await phone.goto(server.url + '/#train');
  await phone.reload();
  await phone.waitForSelector('h1');
  assert.match((await phone.locator('h1').textContent()) ?? '', /Your training week/);
  assert.equal(await phone.locator('.week-pct').textContent(), '0%');
  assert.match((await phone.locator('.week-line').textContent()) ?? '', /^0 of 83 sets0 of 6 workouts7 days left/);
  assert.match((await phone.locator('.week-pace').textContent()) ?? '', /83 planned sets remaining in your full program/);
});

test('cardio: log a stair climber session from Train, see it in History, then fix it', async () => {
  await phone.goto(server.url + '/#train');
  await phone.locator('.hero-card').waitFor();
  await phone.getByRole('button', { name: 'Log cardio' }).click();
  const sheet = phone.getByRole('dialog', { name: 'Log cardio' });
  await sheet.getByRole('button', { name: 'Stair climber' }).click();
  await sheet.getByText('steps', { exact: true }).waitFor();
  const minutes = sheet.getByRole('textbox', { name: 'Minutes' });
  await minutes.fill('20');
  await minutes.press('Tab');
  await sheet.getByRole('textbox', { name: 'Distance' }).fill('1,250');
  assert.ok(await noSideScroll(phone), 'cardio sheet fits the screen');
  await shot(phone, '09-cardio-sheet');
  await sheet.getByRole('button', { name: 'Log cardio' }).click();
  await phone.getByRole('dialog').waitFor({ state: 'hidden' });
  const saved = (await allIn<{ activity: string; durationMin: number; distance: number; distanceUnit: string; date: string; source: string }>(phone, 'cardio')).filter((c) => c.source === 'app');
  assert.deepEqual(saved.map((c) => [c.activity, c.durationMin, c.distance, c.distanceUnit, c.date]), [['Stair climber', 20, 1250, 'steps', '2026-11-09']]);

  await phone.goto(server.url + '/#history');
  const row = phone.getByRole('button', { name: /Edit Stair climber, 20 min, 1,250 steps/ });
  await row.click();
  const edit = phone.getByRole('dialog', { name: 'Edit cardio' });
  const m2 = edit.getByRole('textbox', { name: 'Minutes' });
  await m2.fill('25');
  await m2.press('Tab');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await phone.getByRole('button', { name: /Edit Stair climber, 25 min/ }).waitFor();
  const after = (await allIn<{ durationMin: number; source: string }>(phone, 'cardio')).filter((c) => c.source === 'app');
  assert.deepEqual(after.map((c) => c.durationMin), [25]);
});

test('body tab shows a strength trend for each muscle group, priorities first', async (t) => {
  if (!existsSync(FITBOD)) return t.skip('private exports not present');
  await phone.goto(server.url + '/#body');
  await phone.locator('.group-card').first().waitFor();
  const names = await phone.locator('.group-card h3').allTextContents();
  assert.deepEqual(names.map((n) => n.replace('Priority', '').trim()), ['Back', 'Delts', 'Chest', 'Arms', 'Legs']);
  const changes = await phone.locator('.group-card .big').allTextContents();
  assert.ok(changes.slice(0, 3).every((c) => /^[+-]?\d+\.\d%$/.test(c)), `changes: ${changes}`);
  assert.ok(await noSideScroll(phone), 'body tab fits the screen');
  // Each group breaks down by muscle; Arms shows biceps and triceps separately.
  const arms = phone.locator('.group-card', { hasText: 'Arms' });
  assert.deepEqual(await arms.locator('.mr-name').allTextContents(), ['Biceps', 'Triceps']);
  assert.deepEqual(await phone.locator('.group-card', { hasText: 'Back' }).first().locator('.mr-name').allTextContents(), ['Lats & upper back', 'Traps', 'Lower back']);
  await shot(phone, '10-strength-6mo');
  await arms.getByRole('button', { name: /^Biceps:/ }).click();
  const biceps = phone.getByRole('dialog', { name: 'Biceps' });
  await biceps.getByRole('heading', { name: 'Weekly sets' }).waitFor();
  assert.ok((await biceps.locator('.ex-table').last().locator('tbody tr').count()) >= 2, 'biceps exercises listed');
  assert.match((await biceps.locator('.ex-table').last().locator('tbody tr').first().locator('td').first().textContent()) ?? '', /\d+ × \d+est\. \d+/);
  const bars = await biceps.locator('.vol svg').boundingBox();
  await phone.mouse.click(bars!.x + bars!.width * 0.3, bars!.y + bars!.height / 2);
  assert.match((await biceps.locator('.readout').last().textContent()) ?? '', /sets\/wk/);
  assert.ok(await noSideScroll(phone), 'muscle page fits the screen');
  await shot(phone, '10b-biceps');
  await biceps.getByRole('button', { name: 'Done' }).click();
  await phone.getByRole('button', { name: '1 yr' }).click();
  await phone.getByText(/A relative performance index since Nov/).waitFor();
  await phone.getByRole('button', { name: '3 mo' }).click();
  await phone.waitForFunction(() => document.querySelector('.strength-head .seg.on')?.textContent === '3 mo');
  const box = await phone.locator('.trend svg').first().boundingBox();
  await phone.mouse.click(box!.x + box!.width * 0.5, box!.y + box!.height / 2);
  assert.match((await phone.locator('.readout').first().textContent()) ?? '', /–.*: \d+\.\d/);
});

test('legs: swap leg press for a back squat; the target comes from the old Fitbod back squats, restarted lighter', async (t) => {
  if (!existsSync(FITBOD)) return t.skip('private exports not present');
  await phone.goto(server.url + '/#train');
  await phone.locator('.week-row', { hasText: 'Legs A' }).click();
  await phone.waitForSelector('.slot:visible');
  await phone.getByRole('button', { name: 'Options for Leg Press' }).click();
  await phone.getByRole('button', { name: 'Swap equipment', exact: true }).click();
  const picker = phone.getByRole('dialog', { name: 'Swap Leg Press' });
  const first = picker.locator('.pick').first();
  assert.match((await first.textContent()) ?? '', /Quads, same main muscle/);
  await picker.getByRole('button', { name: /Barbell Back Squat/ }).click();
  const card = phone.locator('.slot', { hasText: 'Barbell Back Squat' });
  await card.waitFor();
  assert.match((await card.locator('.target').textContent()) ?? '', /^1[4-6]\d lb × 10$/);
  await card.locator('.why summary').click();
  assert.match((await card.locator('.why').textContent()) ?? '', /weeks since you last did this.*restart about 10% lighter/s);
  assert.match((await phone.locator('.workout-progress').textContent()) ?? '', /0\/13 this workout.*% of the week/s);
  await shot(phone, '11-squat-swap');
  // Adding an exercise: compound lifts get 8–12 reps, and its sets don't count toward the planned week.
  await phone.getByRole('button', { name: 'Add an exercise' }).click();
  await phone.getByRole('dialog', { name: 'Add an exercise' }).getByRole('button', { name: /Dumbbell Goblet Squat/ }).click();
  const added = phone.locator('.slot', { hasText: 'Dumbbell Goblet Squat' });
  await added.waitFor();
  assert.match((await added.locator('.slot-plan').textContent()) ?? '', /3 sets of 8–12/);
  await added.getByRole('button', { name: 'Log remaining sets' }).click();
  await phone.getByRole('button', { name: 'Confirm logged sets' }).click();
  await phone.waitForFunction(() => [...document.querySelectorAll('.slot')].some((s) => s.textContent?.includes('Goblet') && s.querySelectorAll('.check.on').length === 3));
  assert.match((await phone.locator('.workout-progress').textContent()) ?? '', /0\/13 this workout/);
});

test('programs: deload week is lighter and leaves no mark on later targets', async (t) => {
  if (!existsSync(FITBOD)) return t.skip('private exports not present');
  // Normal Pull A target for the lat pulldown, as of the deload Monday.
  await phone.clock.setFixedTime(new Date('2026-11-23T08:00:00-05:00'));
  await phone.goto(server.url + '/#train');
  await phone.reload();
  await phone.locator('.program-line', { hasText: 'Deload week, lighter on purpose' }).waitFor();
  assert.equal(await phone.locator('.week-list').first().locator('.week-row').count(), 6);
  await phone.locator('.week-row', { hasText: 'Pull A' }).click();
  await phone.waitForSelector('.slot:visible');
  const lat = phone.locator('.slot', { hasText: 'Lat Pulldown' });
  assert.match((await lat.locator('.slot-plan').textContent()) ?? '', /2 sets of 6–10/);
  assert.match((await lat.textContent()) ?? '', /Deload/);
  const deloadWeight = Number(await lat.getByRole('textbox', { name: 'Set 1 weight' }).inputValue());
  await lat.locator('.why summary').click();
  const normal = Number(/than this week's target \((\d+(?:\.\d+)?) lb\)/.exec((await lat.locator('.why').textContent()) ?? '')?.[1]);
  assert.ok(deloadWeight < normal && deloadWeight >= normal * 0.85, `deload ${deloadWeight} vs normal ${normal}`);
  await lat.getByRole('button', { name: 'Log remaining sets' }).click();
  await phone.getByRole('button', { name: 'Confirm logged sets' }).click();
  await phone.waitForFunction(() => [...document.querySelectorAll('.slot')].some((s) => s.textContent?.includes('Lat Pulldown') && s.querySelectorAll('.check.on').length === 2));
  await shot(phone, '12-deload');

  // Next block: Upper / Lower. The lat pulldown target builds on the pre-deload history, not the light week.
  await phone.clock.setFixedTime(new Date('2026-11-30T08:00:00-05:00'));
  await phone.goto(server.url + '/#train');
  await phone.reload();
  await phone.locator('.program-line', { hasText: 'Upper / Lower Strength, week 1 of 4' }).waitFor();
  assert.deepEqual(await phone.locator('.week-list').first().locator('.wr-name').allTextContents(), ['Upper Heavy', 'Lower Heavy', 'Upper Volume', 'Lower Volume']);
  await phone.getByText('Optional this week').waitFor();
  assert.match((await phone.locator('.week-line').textContent()) ?? '', /0 of 4 workouts/);
  assert.equal(await phone.locator('.week-list').first().locator('.week-row').count(), 4);
  await shot(phone, '13-upper-lower');
  await phone.locator('.week-row', { hasText: 'Upper Heavy' }).click();
  await phone.waitForSelector('.slot:visible');
  const lat2 = phone.locator('.slot', { hasText: 'Lat Pulldown' });
  const w2 = Number(await lat2.getByRole('textbox', { name: 'Set 1 weight' }).inputValue());
  assert.ok(w2 > deloadWeight, `after deload: ${w2} should be above the deload weight ${deloadWeight}`);
  // A machine with no history yet: weight field shown, baseline asked for.
  const row = phone.locator('.slot', { hasText: 'Plate-Loaded Incline Chest-Supported Row' });
  await row.getByText('Find your baseline').waitFor();
  assert.equal(await row.getByRole('textbox', { name: 'Set 1 weight' }).count(), 1);
  assert.match((await row.locator('.slot-plan').textContent()) ?? '', /3 sets of 5–8/);
  await shot(phone, '14-upper-heavy');
});

test('programs: switch to Full Body this week from More; the Mac follows after sync', async (t) => {
  if (!existsSync(FITBOD)) return t.skip('private exports not present');
  await phone.goto(server.url + '/#more');
  await phone.getByText('Upper / Lower Strength', { exact: true }).first().waitFor();
  await phone.getByText('Coming up').waitFor();
  await phone.getByRole('button', { name: 'Change program' }).click();
  const sheet = phone.getByRole('dialog', { name: 'Change program' });
  await sheet.getByRole('radio', { name: /Full Body × 3/ }).click();
  await sheet.getByRole('radio', { name: 'This week' }).click();
  await shot(phone, '15-change-program');
  await sheet.getByRole('button', { name: 'Switch to Full Body × 3' }).click();
  await phone.goto(server.url + '/#train');
  await phone.locator('.program-line', { hasText: 'Full Body × 3, week 1 of 4' }).waitFor();
  assert.deepEqual(await phone.locator('.week-list').first().locator('.wr-name').allTextContents(), ['Full Body A', 'Full Body B', 'Full Body C']);
  await syncNow(phone);
  await mac.clock.setFixedTime(new Date('2026-11-30T09:00:00-05:00'));
  await syncNow(mac);
  await mac.goto(server.url + '/#train');
  await mac.reload();
  await mac.locator('.program-line', { hasText: 'Full Body × 3, week 1 of 4' }).waitFor();
});

test('appearance: choose Dark on the phone; it sticks after a reload and the Mac follows', async () => {
  await phone.emulateMedia({ colorScheme: 'light' });
  await phone.goto(server.url + '/#more');
  const group = phone.getByRole('radiogroup', { name: 'Appearance' });
  assert.equal(await group.getByRole('radio', { name: 'Automatic' }).getAttribute('aria-checked'), 'true');
  await group.getByRole('radio', { name: 'Dark' }).click();
  const bg = () => phone.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.equal(await phone.evaluate(() => document.documentElement.dataset['theme']), 'dark');
  assert.equal(await bg(), 'rgb(13, 16, 19)', 'dark floor even though the device is in light mode');
  await phone.reload();
  await phone.waitForSelector('h1');
  assert.equal(await bg(), 'rgb(13, 16, 19)');
  await shot(phone, '16-appearance-dark');
  await syncNow(phone);
  await syncNow(mac);
  await mac.waitForFunction(() => document.documentElement.dataset['theme'] === 'dark');
  // Back to Automatic: follows the device again.
  await phone.goto(server.url + '/#more');
  await phone.getByRole('radiogroup', { name: 'Appearance' }).getByRole('radio', { name: 'Automatic' }).click();
  assert.equal(await phone.evaluate(() => document.documentElement.dataset['theme'] ?? null), null);
  assert.equal(await bg(), 'rgb(244, 245, 246)');
});

test('how to: the RDL card shows cues offline-ready and plays the demo inside the app on tap', async () => {
  await phoneCtx.setOffline(false);
  assert.equal(await phone.evaluate(() => navigator.onLine), true, 'tutorial test is online');
  // Stand in for YouTube so the test never leaves this machine.
  await phone.route(/ytimg\.com|youtube-nocookie\.com/, (r) =>
    r.request().resourceType() === 'image'
      ? r.fulfill({ status: 200, contentType: 'image/gif', body: Buffer.from('R0lGODlhAQABAAAAACw=', 'base64') })
      : r.fulfill({ status: 200, contentType: 'text/html', body: '<p>player</p>' }));
  await phone.goto(server.url + '/#train');
  await phone.locator('.week-row', { hasText: 'Legs B' }).click();
  await phone.waitForSelector('.slot:visible');
  assert.equal(await phone.locator('.slot .howto-link').count(), await phone.locator('.slot').count(), 'every exercise has a How to button');
  await phone.getByRole('button', { name: 'How to do Romanian Deadlift' }).click();
  const dialog = phone.getByRole('dialog', { name: 'Romanian Deadlift' });
  await dialog.waitFor();
  assert.deepEqual(await dialog.locator('h3').allTextContents(), ['Set up', 'Each rep', 'Watch out for']);
  assert.match((await dialog.locator('.howto-credit').textContent()) ?? '', /Quick demo by KevTheTrainer/);
  assert.equal(await dialog.locator('iframe').count(), 0, 'nothing loads from YouTube until you tap play');
  await phone.waitForTimeout(300);
  await shot(phone, '17-howto');
  // The quick demo: a Short that starts muted and loops.
  await dialog.getByRole('button', { name: /Play the quick demo/ }).click();
  assert.equal(await dialog.locator('.howto-offline').count(), 0, 'online tutorial uses the player');
  assert.match((await dialog.locator('iframe').getAttribute('src')) ?? '', /\/embed\/OVd1pq1cAvE\?autoplay=1&mute=1&loop=1&playlist=OVd1pq1cAvE&playsinline=1/);
  // The full tutorial is one tap away.
  await dialog.getByRole('button', { name: 'Watch the full tutorial' }).click();
  assert.match((await dialog.locator('iframe').getAttribute('src')) ?? '', /^https:\/\/www\.youtube-nocookie\.com\/embed\/_oyxCn2iSjU\?autoplay=1&playsinline=1/);
  assert.match((await dialog.locator('.howto-credit').textContent()) ?? '', /Jeff Nippard.*Back to the quick demo.*Open in YouTube/);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await phone.waitForFunction(() => !document.querySelector('.howto iframe'), null, { timeout: 2000 });
  assert.ok(await noSideScroll(phone));
  await phone.unroute(/ytimg\.com|youtube-nocookie\.com/);
});

test('muscles up next is read-only and follows the swapped, remaining plan offline', async () => {
  const [ctx, previewPhone] = await newDevice('phone');
  try {
    const opener = previewPhone.getByRole('button', { name: 'View muscles' });
    const dialog = previewPhone.getByRole('dialog', { name: 'Muscles up next' });
    await opener.waitFor();
    assert.ok(await opener.evaluate((el) => el.getBoundingClientRect().height >= 48), 'the preview has a thumb-sized target');
    await opener.click();
    await dialog.waitFor();
    assert.equal(await countIn(previewPhone, 'sessions'), 0, 'previewing does not start a workout');
    assert.ok(await noSideScroll(previewPhone));
    await previewPhone.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });

    await previewPhone.goto(server.url + '/#start/pull-a');
    await previewPhone.getByRole('button', { name: 'Options for Machine Rear Delt Fly' }).click();
    await previewPhone.getByRole('button', { name: 'Swap equipment', exact: true }).click();
    await previewPhone.getByRole('dialog', { name: 'Swap Machine Rear Delt Fly' }).getByRole('button', { name: /^Cable Face Pull/ }).click();
    await previewPhone.getByRole('heading', { name: 'Cable Face Pull' }).waitFor();
    const first = previewPhone.locator('.slot').first();
    const weight = first.getByRole('textbox', { name: 'Set 1 weight' });
    await weight.fill('150');
    await weight.press('Enter');
    await first.getByRole('button', { name: 'Log set 1' }).click();
    await first.getByRole('button', { name: 'Set 1 logged; tap to undo' }).waitFor();
    await previewPhone.goto(server.url + '/#train');
    await opener.waitFor();
    await previewPhone.waitForFunction(() => !!navigator.serviceWorker.controller);
    await ctx.setOffline(true);
    await previewPhone.reload();
    await opener.click();
    await dialog.getByText('Pull A, 12 sets still planned').waitFor();
    await dialog.locator('summary', { hasText: 'Traps' }).click();
    const traps = dialog.locator('details', { hasText: 'Traps' });
    await traps.getByText('Cable Face Pull', { exact: true }).waitFor();
    assert.match((await traps.textContent()) ?? '', /1\.5 set credits.*3 sets, supporting/);
    assert.equal(await dialog.getByText('Machine Rear Delt Fly', { exact: true }).count(), 0);
    assert.equal(await countIn(previewPhone, 'sets'), 1, 'the preview does not log any sets');
  } finally {
    await ctx.close();
  }
});

test('focused workout: drafts survive reload, equipment locks after logging, sticky navigation stays reachable', async () => {
  const [ctx, page] = await newDevice('phone');
  try {
    await page.goto(server.url + '/#start/pull-a');
    const first = page.locator('.slot').first();
    const weight = first.getByRole('textbox', { name: 'Set 2 weight' });
    await weight.fill('145'); await weight.press('Tab');
    await page.waitForTimeout(200);
    await page.reload(); await page.waitForSelector('.slot:visible');
    assert.equal(await first.getByRole('textbox', { name: 'Set 2 weight' }).inputValue(), '145');
    await first.getByRole('textbox', { name: 'Set 1 weight' }).fill('150');
    await first.getByRole('textbox', { name: 'Set 1 weight' }).press('Tab');
    await first.getByRole('button', { name: 'Log set 1', exact: true }).click();
    await first.getByRole('button', { name: 'Set 1 logged; tap to undo' }).waitFor();
    await page.getByRole('button', { name: /^Options for / }).first().click();
    assert.equal(await page.getByRole('button', { name: 'Swap equipment', exact: true }).isDisabled(), true);
    await page.getByRole('dialog').getByRole('button', { name: 'Done', exact: true }).click();
    await page.locator('.slot').last().scrollIntoViewIfNeeded();
    const back = page.getByRole('navigation', { name: 'Workout navigation' }).getByRole('link', { name: 'Training week' });
    const box = await back.boundingBox();
    assert.ok(box && box.y >= 0 && box.y < 180, 'sticky return remains in the viewport');
    await back.click(); await page.locator('.hero-card').waitFor();
    assert.equal(await page.evaluate(() => window.scrollY), 0, 'returning to the week opens at the top');
    assert.ok(await noSideScroll(page));
  } finally { await ctx.close(); }
});

test('the original weekly plan stays accountable and ignores legacy adjustment settings', async () => {
  const [ctx, page] = await newDevice('phone');
  try {
    await page.evaluate(async () => {
      const store = await import('/web/src/store.js');
      await store.save('settings', { id: 'week-adjustment:2026-11-02', skipped: ['push-a', 'pull-a', 'legs-a', 'push-b', 'pull-b', 'legs-b'] });
    });
    await page.goto(server.url + '/#train'); await page.reload();
    await page.locator('.hero-card').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Adjust week', exact: true }).count(), 0);
    assert.equal(await page.locator('.week-row').count(), 6);
    assert.match((await page.locator('.week-line').textContent()) ?? '', /0 of 83 sets0 of 6 workouts/);
    assert.equal(await page.getByText('Skipped', { exact: true }).count(), 0);
  } finally { await ctx.close(); }
});

test('Apple Health summaries appear in History without changing planned sets or manual cardio', async () => {
  const [ctx, page] = await newDevice('phone');
  try {
    await page.evaluate(async () => {
      const store = await import('/web/src/store.js');
      const common = { startTime: '2026-11-02T15:00:00.000Z', endTime: '2026-11-02T15:25:00.000Z', localDate: '2026-11-02', timeZone: 'America/New_York', durationSec: 1500, sourceName: 'Test Watch', sourceBundleId: 'example.watch', distanceM: null, activeEnergyKcal: null, avgHeartRate: 135, maxHeartRate: 155 };
      for (const [id, activity, category] of [['00000000-0000-4000-8000-000000000001', 'Stair climber', 'cardio'], ['00000000-0000-4000-8000-000000000002', 'Strength training', 'strength']]) {
        await store.save('settings', { id: 'watch-workout:' + id, kind: 'watch-workout', workout: { ...common, id, activity, category } });
      }
    });
    await page.goto(server.url + '/#history');
    const summaries = page.getByRole('region', { name: 'Apple Health sessions' });
    await summaries.waitFor();
    assert.match(await summaries.textContent() ?? '', /Stair climber/);
    assert.match(await summaries.textContent() ?? '', /Strength training/);
    assert.match(await summaries.textContent() ?? '', /average 135 bpm/);
    assert.equal(await page.getByText('Nothing logged on this day.', { exact: false }).count(), 0);
    await shot(page, 'health-history');
    await page.goto(server.url + '/#train'); await page.locator('.hero-card').waitFor();
    assert.match(await page.locator('.week-line').textContent() ?? '', /0 of 83 sets0 of 6 workouts/);
    await page.goto(server.url + '/#history'); await page.locator('.t-cardio').waitFor();
    assert.match(await page.locator('.t-cardio').textContent() ?? '', /25 min this week/);
    assert.equal(await countIn(page, 'cardio'), 0, 'Watch context does not create manual cardio entries');
    await page.goto(server.url + '/#more'); await page.getByRole('heading', { name: 'Apple Health', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Create connection code', exact: true }).isDisabled(), true);
    assert.ok(await noSideScroll(page));
  } finally { await ctx.close(); }
});

test('daily recap reconciles Watch cardio and shows sleep without duplicate hours or program changes', async () => {
  const [ctx, page] = await newDevice('phone');
  try {
    await page.evaluate(async () => {
      const store = await import('/web/src/store.js');
      const id = '00000000-0000-4000-8000-000000000031';
      await store.save('cardio', { id: 'recap-cardio', date: '2026-11-02', activity: 'Stair climber', durationMin: 20, intensity: null, source: 'app', distance: null, distanceUnit: null, incline: null, avgHeartRate: null });
      await store.save('settings', { id: 'watch-workout:' + id, kind: 'watch-workout', workout: { id, activity: 'Stair climber', category: 'cardio', startTime: '2026-11-02T15:00:00Z', endTime: '2026-11-02T15:25:00Z', localDate: '2026-11-02', timeZone: 'America/New_York', durationSec: 1500, sourceName: 'Test Watch', sourceBundleId: 'test.watch', distanceM: null, activeEnergyKcal: null, avgHeartRate: 130, maxHeartRate: 150 } });
      for (const [n, stage, source, isWatch] of [[1, 'core', 'test.watch', true], [2, 'inBed', 'test.phone', false], [3, 'asleep', 'test.other', false]]) {
        const id = `00000000-0000-4000-8000-${String(n + 50).padStart(12, '0')}`;
        await store.save('settings', { id: 'watch-sleep:' + id, kind: 'watch-sleep', sleep: { id, stage, startTime: '2026-11-02T04:00:00Z', endTime: '2026-11-02T11:00:00Z', timeZone: 'America/New_York', sourceName: 'Test source', sourceBundleId: source, isWatch } });
      }
    });
    await page.goto(server.url + '/#history'); await page.reload(); await page.locator('.activity-details > summary').click(); await page.getByRole('region', { name: 'Weekly training overview' }).waitFor();
    assert.match(await page.getByRole('region', { name: 'Weekly training overview' }).textContent() ?? '', /20 min/);
    await page.getByRole('link', { name: 'Recovery', exact: true }).click();
    await page.getByRole('region', { name: 'Sleep and recovery' }).waitFor();
    assert.match(await page.getByRole('region', { name: 'Sleep and recovery' }).textContent() ?? '', /7 h 0 min/);
    await page.getByRole('button', { name: 'Quick check-in', exact: true }).click();
    const check = page.getByRole('dialog'); await check.getByRole('combobox', { name: 'Energy, 1–5' }).selectOption('3'); await check.getByRole('combobox', { name: 'Muscle soreness, 1–5' }).selectOption('2'); await check.getByRole('button', { name: 'Save check-in' }).click();
    await page.goto(server.url + '/#recap/2026-11-02'); await page.getByRole('heading', { name: 'Cardio', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Review matching entry', exact: true }).click();
    const dialog = page.getByRole('dialog'); await dialog.getByRole('combobox', { name: 'Matching logged entry' }).selectOption('recap-cardio'); await dialog.getByRole('button', { name: 'Save connection' }).click();
    await page.getByText('Linked log and Watch recording, counted once.', { exact: true }).waitFor();
    assert.equal(await countIn(page, 'cardio'), 1);
    assert.equal(await page.locator('.recap-activity').filter({ hasText: 'Stair climber' }).count(), 1);
    await page.getByRole('button', { name: 'Add session effort', exact: true }).click();
    await page.getByRole('dialog').getByRole('combobox', { name: 'Session effort, 1–10' }).selectOption('7'); await page.getByRole('dialog').getByRole('button', { name: 'Save check-in' }).click();
    await page.getByText('Your session effort: 7/10. Self-reported.', { exact: true }).waitFor();
    await shot(page, 'sleep-daily-recap'); assert.ok(await noSideScroll(page));
    await page.goto(server.url + '/#train'); await page.locator('.week-line').waitFor();
    assert.match(await page.locator('.week-line').textContent() ?? '', /0 of 83 sets0 of 6 workouts/);
    assert.equal(await page.locator('.latest-visit, .sleep-week, .overview-metrics, .weigh').count(), 0, 'Train stays focused');
    await page.getByRole('link', { name: 'Open Recovery', exact: true }).click(); await page.getByRole('region', { name: 'Sleep and recovery' }).waitFor();
    assert.match(await page.getByRole('region', { name: 'Sleep and recovery' }).textContent() ?? '', /Energy 3\/5, soreness 2\/5/);
  } finally { await ctx.close(); }
});

test('five tabs keep Train focused and Recovery reachable on a narrow phone', async () => {
  const [ctx, page] = await newDevice('phone');
  try {
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto(server.url + '/#train'); await page.locator('.hero-card').waitFor();
    assert.equal(await page.locator('#tabs a').count(), 5);
    assert.equal(await page.locator('.latest-visit, .sleep-week, .overview-metrics, .weigh').count(), 0);
    assert.equal(await page.locator('#tabs [aria-current="page"]').textContent(), 'Train');
    const hero = await page.locator('.hero-card').boundingBox();
    assert.ok(hero && hero.y + hero.height < 600, 'start workout is visible without scrolling');
    await page.getByRole('link', { name: 'Open Recovery', exact: true }).click();
    await page.getByRole('heading', { name: 'Recovery', exact: true }).waitFor();
    assert.equal(await page.locator('#tabs [aria-current="page"]').textContent(), 'Recovery');
    await page.getByLabel('Recovery date').fill('2026-11-01');
    await page.getByLabel('Recovery date').press('Tab');
    await page.getByRole('button', { name: 'Quick check-in', exact: true }).click();
    await page.getByRole('dialog').getByText('Nov 1. Optional, self-reported.', { exact: false }).waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'Done', exact: true }).click();
    for (const mode of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: mode });
      assert.ok(await noSideScroll(page), `${mode}: no horizontal overflow at 320px`);
      for (const tab of await page.locator('#tabs a').all()) {
        const box = await tab.boundingBox(); assert.ok(box && box.width >= 48 && box.height >= 48, 'thumb-sized navigation');
      }
    }
  } finally { await ctx.close(); }
});

test('hip measurements persist offline and partial saves preserve other tape readings', async () => {
  const [ctx, page] = await newDevice('phone');
  try {
    await page.goto(server.url + '/#body'); await page.getByRole('button', { name: 'Body', exact: true }).click();
    // These are synthetic test measurements, not the owner's readings.
    await page.locator('.tape > summary').click();
    await page.getByLabel('Waist in inches', { exact: true }).fill('32.1');
    await page.getByLabel('Chest in inches', { exact: true }).fill('41.6');
    await page.getByRole('button', { name: 'Measurement guide', exact: true }).click();
    const guide = page.getByRole('dialog', { name: 'Body measurement guide' });
    await guide.locator('canvas[data-site=hips]').waitFor();
    assert.equal(await countIn(page, 'measurements'), 0, 'opening the guide is read-only');
    await guide.getByRole('button', { name: 'Back', exact: true }).click();
    await guide.locator('canvas[data-angle="180"]').waitFor();
    await guide.locator('.measurement-site[data-site=waist]').click();
    await guide.getByText('1. Waist', { exact: true }).waitFor();
    assert.match(await guide.locator('.measurement-explanation').textContent() ?? '', /lowest rib.*hip bone/);
    assert.ok(await noSideScroll(page));
    await guide.getByRole('button', { name: 'Done', exact: true }).click();
    await guide.waitFor({ state: 'hidden' });
    assert.equal(await page.getByLabel('Waist in inches', { exact: true }).inputValue(), '32.1', 'draft survives the guide');
    await page.getByRole('button', { name: 'Save measurements', exact: true }).click();
    await page.getByText('Measurements saved.', { exact: true }).waitFor();
    await page.locator('.tape:not([open])').waitFor(); await page.locator('.tape > summary').click();
    assert.equal(await page.getByLabel('Hips in inches', { exact: true }).inputValue(), '');
    await page.getByLabel('Hips in inches', { exact: true }).fill('39,7');
    await page.getByRole('button', { name: 'Save measurements', exact: true }).click();
    await page.locator('.tape:not([open])').waitFor(); await page.locator('.tape > summary').click();
    const records = await allIn<{ id: string; waist: number; chest: number; hips: number }>(page, 'measurements');
    const record = records.find((m) => m.id === 'tape-2026-11-02')!;
    assert.deepEqual([record.waist, record.chest, record.hips], [32.1, 41.6, 39.7]);
    await page.getByLabel('Waist in inches', { exact: true }).fill('32.3');
    await page.getByRole('button', { name: 'Save measurements', exact: true }).click();
    await page.locator('.tape:not([open])').waitFor();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await ctx.setOffline(true); await page.reload();
    await page.getByRole('button', { name: 'Body', exact: true }).click(); await page.locator('.tape > summary').click();
    assert.equal(await page.getByLabel('Hips in inches', { exact: true }).getAttribute('placeholder'), '39.7');
    assert.equal(await page.getByLabel('Waist in inches', { exact: true }).getAttribute('placeholder'), '32.3');
    assert.equal(await page.getByLabel('Chest in inches', { exact: true }).getAttribute('placeholder'), '41.6');
    assert.ok(await noSideScroll(page)); await shot(page, 'hips-measurements');
    await page.getByRole('button', { name: 'Measurement guide', exact: true }).click();
    const offlineGuide = page.getByRole('dialog', { name: 'Body measurement guide' });
    await offlineGuide.locator('canvas[data-site=hips]').waitFor();
    await offlineGuide.getByRole('button', { name: 'Front', exact: true }).click();
    await offlineGuide.locator('canvas[data-angle="0"]').waitFor();
    await offlineGuide.getByLabel('Rotate body model').focus();
    await page.keyboard.press('ArrowRight'); await offlineGuide.locator('canvas[data-angle="1"]').waitFor();
    assert.equal(await offlineGuide.locator('.measurement-site').count(), 6);
    await offlineGuide.getByRole('button', { name: 'Done', exact: true }).click(); await offlineGuide.waitFor({ state: 'hidden' });
    await page.getByLabel('Hips in inches', { exact: true }).fill('-1');
    await page.getByRole('button', { name: 'Save measurements', exact: true }).click();
    await page.getByText('Hips: enter a positive measurement in inches.', { exact: true }).waitFor();
    const after = await allIn<{ hips: number }>(page, 'measurements'); assert.equal(after[0]!.hips, 39.7);
  } finally { await ctx.close(); }
});

test('tape history preserves raw units and compares matching relaxed and flexed arms offline', async () => {
  const [ctx, page] = await newDevice('phone');
  try {
    await page.evaluate(async () => {
      const store = await import('/web/src/store.js');
      const common = { bodyWeight: null, waist: null, chest: null, shoulders: null, leftArm: null, rightArm: null, leftCalf: null, rightCalf: null };
      await store.save('measurements', { ...common, id: 'fixture-old-tape', date: '2026-09-15', source: 'earlier-app', bodyWeight: 180, waist: 28.1, leftArm: 10.4, rightArm: 10.5 });
      await store.save('measurements', { ...common, id: 'fixture-relaxed-tape', date: '2026-10-15', source: 'app', leftArmRelaxed: 12.1, rightArmRelaxed: 12.2 });
    });
    await page.goto(server.url + '/#body'); await page.getByRole('button', { name: 'Body', exact: true }).click();
    await page.locator('.tape > summary').click();
    for (const [name, value] of [['Left arm, relaxed in inches', '12.5'], ['Right arm, relaxed in inches', '12.6'], ['Left arm, flexed in inches', '14.8'], ['Right arm, flexed in inches', '14.9']]) await page.getByLabel(name, { exact: true }).fill(value);
    await page.getByRole('button', { name: 'Save measurements', exact: true }).click();
    await page.locator('.tape:not([open])').waitFor(); await page.locator('.tape > summary').click(); await page.locator('.tape-history > summary').click();
    assert.match(await page.locator('.tape-comparison-table tr[data-field=leftArmFlexed]').textContent() ?? '', /No match/);
    await page.getByRole('button', { name: 'Review measurement units and arm position for 2026-09-15', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Review measurement record' });
    await dialog.getByLabel('Original tape unit', { exact: true }).selectOption('cun');
    await dialog.getByLabel('Original arm position', { exact: true }).selectOption('flexed');
    await dialog.getByLabel('Unit is an assumption', { exact: true }).check();
    await dialog.getByRole('button', { name: 'Save measurement review', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
    await page.locator('.tape:not([open])').waitFor(); await page.locator('.tape > summary').click(); await page.locator('.tape-history > summary').click();
    const flexed = page.locator('.tape-comparison-table tr[data-field=leftArmFlexed]');
    assert.match(await flexed.textContent() ?? '', /Unit assumption.*14.8 in.*13.6 in.*\+1.2 in/);
    const relaxed = page.locator('.tape-comparison-table tr[data-field=leftArmRelaxed]');
    assert.match(await relaxed.textContent() ?? '', /12.5 in.*12.1 in.*\+0.4 in/);
    const raw = (await allIn<{ id: string; leftArm: number; bodyWeight: number }>(page, 'measurements')).find((m) => m.id === 'fixture-old-tape')!;
    assert.equal(raw.leftArm, 10.4); assert.equal(raw.bodyWeight, 180);
    await shot(page, 'tape-position-comparisons'); assert.ok(await noSideScroll(page));
    await page.waitForFunction(() => !!navigator.serviceWorker.controller); await ctx.setOffline(true); await page.reload();
    await page.getByRole('button', { name: 'Body', exact: true }).click(); await page.locator('.tape > summary').click(); await page.locator('.tape-history > summary').click();
    assert.match(await page.locator('.tape-comparison-table tr[data-field=leftArmFlexed]').textContent() ?? '', /13.6 in/);
    await page.getByRole('button', { name: 'Review measurement units and arm position for 2026-09-15', exact: true }).click();
    const saved = page.getByRole('dialog', { name: 'Review measurement record' });
    assert.equal(await saved.getByLabel('Original tape unit', { exact: true }).inputValue(), 'cun');
    assert.equal(await saved.getByLabel('Original arm position', { exact: true }).inputValue(), 'flexed');
  } finally { await ctx.close(); }
});

test('no errors in the browser console', () => {
  assert.deepEqual(errors, []);
});


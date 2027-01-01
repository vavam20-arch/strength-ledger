// Reproducible, non-private visual review fixtures. No user exports are required.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { startServer } from './serve.ts';
const { chromium } = createRequire(import.meta.url)('playwright');
const out = process.argv[2] ?? 'out/design';
const requested = process.argv[3] ?? 'both';
const modes = requested === 'both' ? ['light', 'dark'] : [requested];
mkdirSync(out, { recursive: true });
const srv = await startServer(8798, 'DESIGN-SHOTS');
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, timezoneId: 'America/New_York', locale: 'en-US' });
const p = await ctx.newPage();
const errors: string[] = [];
p.on('pageerror', (error: Error) => errors.push(error.message));
try {
  await p.clock.setFixedTime(new Date('2026-11-19T18:30:00-05:00'));
  await p.goto(srv.url + '/');
  await p.waitForSelector('.hero-card');
  await p.evaluate(async () => {
    const store = await import('/web/src/store.js');
    const schedule = await import('/src/program/programs.js');
    const coach = await import('/web/src/coach.js');
    // Weekly synthetic logs support comparable exercise charts; they are not a user's records.
    for (let week = 0; week < 12; week++) {
      const date = new Date(Date.UTC(2026, 7, 27 + week * 7)).toISOString().slice(0, 10);
      const id = 'fixture-' + week;
      await store.save('sessions', { id, date, weekKey: date, template: 'pull-a', programId: null, source: 'app', status: 'finished', targets: {}, order: null, swaps: {}, added: [], knee: null, extra: {} });
      for (const [i, name] of ['lat-pulldown', 'dumbbell-bench-press', 'dumbbell-lateral-raise', 'barbell-back-squat', 'dumbbell-curl'].entries()) {
        await store.save('sets', { id: `${id}-${i}`, sessionId: id, exerciseId: name, slotKey: null, kind: 'work', weight: 40 + i * 10 + week * 2, reps: 10, completed: true, performedDate: date, enteredAt: null, order: i, rir: null, note: null, source: 'app' });
      }
      await store.save('measurements', { id: `bw-${date}`, date, bodyWeight: 220 - week * .2, source: 'app' });
      await store.save('cardio', { id: `cardio-${date}`, date, activity: 'Bike', activityOriginal: 'Bike', durationMin: 25, intensity: week % 2 ? 'Easy' : null, source: 'app', distance: null, distanceUnit: null, incline: null, avgHeartRate: null });
    }
    for (const [id, activity, category, minute] of [['00000000-0000-4000-8000-000000000001', 'Stair climber', 'cardio', '00'], ['00000000-0000-4000-8000-000000000002', 'Strength training', 'strength', '30']]) {
      await store.save('settings', { id: 'watch-workout:' + id, kind: 'watch-workout', workout: { id, activity, category, startTime: `2026-11-19T15:${minute}:00.000Z`, endTime: `2026-11-19T15:${minute === '00' ? '25' : '55'}:00.000Z`, localDate: '2026-11-19', timeZone: 'America/New_York', durationSec: 1500, sourceName: 'Sample Watch', sourceBundleId: 'example.watch', distanceM: null, activeEnergyKcal: null, avgHeartRate: 135, maxHeartRate: 155 } });
    }
    for (let day = 13; day <= 19; day++) {
      const id = `00000000-0000-4000-8000-${String(day + 100).padStart(12, '0')}`;
      await store.save('settings', { id: 'watch-sleep:' + id, kind: 'watch-sleep', sleep: { id, stage: 'core', startTime: `2026-11-${day}T04:00:00Z`, endTime: `2026-11-${day}T11:00:00Z`, timeZone: 'America/New_York', sourceName: 'Sample Watch', sourceBundleId: 'example.watch', isWatch: true } });
    }
    const commonTape = { bodyWeight: null, waist: null, chest: null, shoulders: null, leftArm: null, rightArm: null, leftCalf: null, rightCalf: null };
    await store.save('measurements', { ...commonTape, id: 'fixture-tape-old', date: '2026-09-15', source: 'earlier-app', waist: 28.1, leftArm: 10.4, rightArm: 10.5 });
    await store.save('settings', { id: 'tape-review:fixture-tape-old', kind: 'tape-review', measurementId: 'fixture-tape-old', unit: 'cun', armMethod: 'flexed', unitAssumed: true });
    await store.save('measurements', { ...commonTape, id: 'fixture-tape-current', date: '2026-11-19', source: 'app', waist: 32.3, leftArmRelaxed: 12.5, rightArmRelaxed: 12.6, leftArmFlexed: 14.8, rightArmFlexed: 14.9 });
    void schedule; void coach;
  });
  await p.goto(srv.url + '/#start/pull-a');
  await p.waitForSelector('.slot');
  for (let n = 0; n < 3; n++) {
    await p.locator('.slot').first().getByRole('button', { name: `Log set ${n + 1}`, exact: true }).click();
    await p.waitForTimeout(100);
  }
  const workoutUrl = p.url();
  for (const [label, width, height] of [['phone', 402, 874], ['mac', 1440, 900]] as const) {
    await p.setViewportSize({ width, height });
    for (const mode of modes) {
      await p.emulateMedia({ colorScheme: mode });
      const shot = async (name: string) => { await p.waitForTimeout(250); await p.screenshot({ path: `${out}/${label}-${mode}-${name}.png` }); };
      await p.goto(srv.url + '/#train'); await p.locator('.hero-card').waitFor(); await p.screenshot({ path: `${out}/${label}-${mode}-train.png`, fullPage: true });
      await p.goto(srv.url + '/#recovery'); await p.locator('.sleep-week').waitFor(); await p.screenshot({ path: `${out}/${label}-${mode}-recovery.png`, fullPage: true });
      await p.goto(workoutUrl); await p.waitForSelector('.slot:visible'); await shot('workout');
      await p.locator('.slot').last().scrollIntoViewIfNeeded(); await shot('workout-scrolled');
      await p.getByRole('navigation', { name: 'Workout navigation' }).getByRole('button', { name: 'Exercises' }).click(); await shot('overview');
      await p.getByRole('dialog').getByRole('button', { name: 'Done', exact: true }).click();
      await p.goto(srv.url + '/#body'); await p.getByRole('button', { name: 'Strength', exact: true }).click(); await p.locator('.group-card').first().waitFor(); await shot('strength');
      await p.getByRole('button', { name: 'Body', exact: true }).click(); await p.locator('.body-content').waitFor(); await shot('body');
      await p.locator('.tape > summary').click(); await p.locator('.tape').scrollIntoViewIfNeeded(); await shot('tape');
      await p.locator('.tape-history > summary').click(); await p.locator('.tape-comparison-table').scrollIntoViewIfNeeded(); await shot('tape-comparisons');
      await p.getByRole('button', { name: 'Review measurement units and arm position for 2026-09-15', exact: true }).click(); await shot('tape-review');
      await p.getByRole('dialog', { name: 'Review measurement record' }).getByRole('button', { name: 'Done', exact: true }).click(); await p.getByRole('dialog').waitFor({ state: 'hidden' });
      await p.getByRole('button', { name: 'Measurement guide', exact: true }).click();
      const guide = p.getByRole('dialog', { name: 'Body measurement guide' }); await guide.locator('canvas[data-site=hips]').waitFor(); await shot('measurement-guide');
      await guide.getByRole('button', { name: 'Back', exact: true }).click(); await guide.locator('canvas[data-angle="180"]').waitFor(); await shot('measurement-guide-back');
      await guide.getByRole('button', { name: 'Done', exact: true }).click(); await guide.waitFor({ state: 'hidden' });
      await p.getByRole('button', { name: 'Cardio', exact: true }).click(); await p.locator('.cardio-progress').waitFor(); await shot('cardio');
      await p.goto(srv.url + '/#history'); await p.locator('.calendar').waitFor(); await shot('history');
      await p.goto(srv.url + '/#recap/2026-11-19'); await p.locator('.recap-layout').waitFor(); await p.screenshot({ path: `${out}/${label}-${mode}-recap.png`, fullPage: true });
      await p.goto(srv.url + '/#more'); await p.getByRole('button', { name: 'Change program' }).waitFor(); await shot('settings');
      if (await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) throw new Error(`${label} ${mode}: horizontal overflow`);
    }
  }
  if (errors.length) throw new Error(errors.join('\n'));
  console.log('Captured phone and Mac, light and dark. No page errors.');
} finally { await browser.close(); await srv.close(); }


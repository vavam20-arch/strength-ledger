// Train tab: this week's workouts, today's suggestion, open sessions from the previous plan, morning weigh-in.

import { fill, h, icon, sheet, toast } from '../ui.ts';
import { exerciseName, plateOf, sessionSlots, weekBoard, weekProgress, workoutName, type WeekItem } from '../coach.ts';
import { plannedMuscles } from '../../../src/muscle-preview.ts';
import { DELOAD_ID, programById, type Block, type WeekPlan } from '../../../src/program/programs.ts';
import { allSessions, measurements, save, setsForSession, type AppMeasurement } from '../store.ts';
import { addDays, daysBetween, shortDate, today, weekKey } from '../dates.ts';
import { syncSoon } from '../sync-client.ts';
import { get } from '../db.ts';
import type { SyncedRecord } from '../../../src/sync/merge.ts';
import { cardioSheet, cardioThisWeek } from './cardio.ts';
import { musclePreviewRow } from './muscle-preview.ts';

export async function renderTrain(root: HTMLElement): Promise<void> {
  const { week, items: all, suggestion, plan } = await weekBoard();
  const items = all.filter((i) => !i.template.optional);
  const optional = all.filter((i) => i.template.optional);
  const end = addDays(week, 6);
  const daysLeft = daysBetween(today(), end) + 1;
  const activeItems = items.filter((i) => !i.skipped);
  const doneCount = activeItems.filter((i) => i.status === 'done').length;
  const sugg = all.find((i) => i.template.key === suggestion);
  const upcomingMuscles = sugg ? plannedMuscles(
    sugg.session ? sessionSlots(sugg.session) : sugg.template.slots,
    sugg.session ? await setsForSession(sugg.session.id) : [],
    exerciseName,
  ) : null;
  const sizes = items.map((i) => i.planned);
  const legacyOpen = (await allSessions()).filter((s) => s.status === 'open' && s.programId == null).sort((a, b) => b.date.localeCompare(a.date));
  const todayIso = today();
  const weighedToday = (await measurements()).some((m) => m.date === todayIso && m.bodyWeight != null);
  const cardio = await cardioThisWeek();

  const wp = weekProgress(items, week);
  const pace = wp.left === 0
    ? 'Every planned set is done. Nice week.'
    : wp.daysLeft === 1
      ? `${wp.left} planned sets remain. You can adjust the week rather than rush to finish tonight.`
      : `${wp.left} planned sets remain across ${wp.daysLeft} days including today. Adapt the plan to your recovery and available time.`;
  const hero = sugg
    ? h('a', {
        class: 'hero-card t-next',
        'data-plate': plateOf(sugg.template.key),
        href: sugg.session ? `#w/${sugg.session.id}` : `#start/${sugg.template.key}`,
        'aria-label': `${sugg.status === 'in-progress' ? 'Continue' : 'Start'} ${sugg.template.name}`,
      },
        plateEdge(sugg.planned ? sugg.done / sugg.planned : 0, sugg.status === 'done'),
        h('span', { class: 'hero-kicker' }, sugg.status === 'in-progress' ? 'Pick up where you left off' : 'Up next'),
        h('span', { class: 'hero-title' }, sugg.template.name),
        h('span', { class: 'hero-sub' }, `${sugg.template.focus}, ${sugg.planned} sets${sugg.done ? `, ${sugg.done} done` : ''}`),
        h('span', { class: 'hero-go', 'aria-hidden': 'true' }, sugg.status === 'in-progress' ? 'Continue' : 'Start'))
    : h('div', { class: 'card done-card t-next' }, h('strong', null, activeItems.length ? `All ${activeItems.length} planned workouts are done this week.` : 'Your planned week is closed.'), h('p', { class: 'muted' }, 'Use the rest of the week for cardio, core or recovery.'));

  fill(root,
    h('header', { class: 'page-head train-head' },
      h('a', { class: 'program-line', href: '#more' }, programLine(plan).flatMap((t, i) => (i ? [' ', h('span', null, t)] : [h('span', null, t)]))),
      h('div', { class: 'week-title' },
        h('div', null, h('h1', null, 'Your training week'), h('p', { class: 'muted' }, `Week of ${shortDate(week)}`)),
        h('p', { class: 'week-pct', 'aria-label': `${wp.pct}% of this week's sets done` }, `${wp.pct}`, h('span', null, '%')))),
    h('button', { class: 'btn week-adjust', onclick: () => adjustWeek(week, items, () => void renderTrain(root)) }, 'Adjust week'),
    // Phone: one column in priority order. Mac: the work on the left, the week's status on the right.
    h('div', { class: 'cols train' },
      h('div', { class: 'col' },
        hero,
        sugg && upcomingMuscles ? musclePreviewRow(sugg.template.name, upcomingMuscles, !!sugg.session) : null,
        h('section', { class: 't-list', 'aria-labelledby': 'week-list-title' },
          h('h2', { class: 'section-title', id: 'week-list-title' }, 'This week'),
          h('ul', { class: 'week-list' }, items.map((i) => weekRow(i, i.template.key === suggestion)))),
        optional.length
          ? h('section', { class: 't-optional stack' },
              h('h2', { class: 'section-title' }, 'Optional this week'),
              h('p', { class: 'note' }, 'Extra pump days for when you have the energy. They don’t count toward the week.'),
              h('ul', { class: 'week-list' }, optional.map((i) => weekRow(i, i.template.key === suggestion))))
          : null,
        legacyOpen.length
          ? h('section', { class: 't-legacy' },
              h('h2', { class: 'section-title' }, 'Open from your previous plan'),
              h('ul', { class: 'week-list' },
                legacyOpen.map((s) =>
                  h('li', null, h('a', { class: 'week-row', 'data-plate': 'steel', href: `#w/${s.id}` }, plateEdge(0.5, false), h('span', { class: 'wr-main' }, h('strong', { class: 'wr-name' }, workoutName(s.template)), h('span', { class: 'muted' }, `Started ${shortDate(s.date)}. Finish it here.`)), h('span', { class: 'chip warn' }, 'Open'))))))
          : null),
      h('div', { class: 'col' },
        h('section', { class: 'week-block t-week', 'aria-label': 'Week progress' },
          barbell(activeItems),
          h('p', { class: 'week-line' },
            h('span', { class: 'ws' }, h('strong', null, `${wp.done}`), ` of ${wp.planned} sets`),
            h('span', { class: 'ws' }, h('strong', null, `${doneCount}`), ` of ${activeItems.length} workouts`),
            h('span', { class: 'ws' }, daysLeft === 0 ? h('strong', null, 'Last') : h('strong', null, `${daysLeft}`), daysLeft === 0 ? ' day, ends tonight' : ` day${daysLeft === 1 ? '' : 's'} left`)),
          h('p', { class: `week-pace${wp.left && wp.perDay > Math.max(...sizes) ? ' hard' : ''}` }, pace)),
        blockNotice(plan),
        weighedToday ? null : weighInCard(todayIso),
        h('section', { class: 't-cardio', 'aria-labelledby': 'cardio-title' },
          h('h2', { class: 'section-title', id: 'cardio-title' }, 'Cardio'),
          h('div', { class: 'cardio-card', 'data-plate': 'cardio' },
            plateEdge(cardio.count ? 1 : 0, cardio.count > 0),
            h('div', { class: 'wr-main' },
              h('strong', null, cardio.count ? `${cardio.count} session${cardio.count === 1 ? '' : 's'}, ${cardio.minutes} min this week` : 'No cardio logged this week'),
              h('span', { class: 'muted' }, 'Incline walk, stair climber, bike and more')),
            h('button', { type: 'button', class: 'btn primary small', onclick: () => void cardioSheet({ onSaved: () => void renderTrain(root) }) }, icon('plus'), 'Log cardio'))))),
  );
}

/** A bumper plate seen edge-on: empty, filling from the bottom, or full. */
export function plateEdge(frac: number, full: boolean): HTMLElement {
  const pct = Math.round(Math.max(0, Math.min(1, frac)) * 100);
  return h('span', { class: `plate-edge${full ? ' full' : ''}`, style: `--fill:${full ? 100 : pct}%`, 'aria-hidden': 'true' });
}

const blockName = (b: Block): string => (b.programId === DELOAD_ID ? 'Deload week' : programById(b.programId)?.name ?? b.programId);

function programLine(plan: WeekPlan): string[] {
  if (plan.program.id === DELOAD_ID) return ['Deload week,', 'lighter on purpose'];
  return plan.overrun ? [`${plan.program.name},`, 'block finished'] : [`${plan.program.name},`, `week ${plan.week} of ${plan.block.weeks}`];
}

/** In a block's last week, say what comes next; once it has run out, ask what's next. */
function blockNotice(plan: WeekPlan): HTMLElement | null {
  if (plan.overrun) {
    return h('a', { class: 'block-note t-note', href: '#more' },
      h('strong', null, `Your ${plan.program.name} block is done.`),
      h('span', { class: 'muted' }, 'You can keep going with it, or choose the next program in More.'));
  }
  if (plan.week === plan.block.weeks && plan.next) {
    return h('a', { class: 'block-note t-note', href: '#more' },
      h('strong', null, `Last week of this block. Next up: ${blockName(plan.next)}.`),
      h('span', { class: 'muted' }, `Starts Monday ${shortDate(plan.next.start)}. Change it in Settings.`));
  }
  return null;
}

/**
 * The week as a loaded barbell: the first half of the workouts on the left sleeve, the rest on the right, each plate in its
 * workout's color. A finished workout is a solid plate; one in progress fills from the bottom.
 */
function barbell(items: WeekItem[]): HTMLElement {
  // Bumper plates seen edge-on, loaded symmetrically: the first half of the week's workouts on the
  // left sleeve, the rest on the right, innermost first. Empty plates are faint; logged sets fill
  // a plate from the bottom; a finished workout is a solid plate.
  const W = 360, H = 112, mid = H / 2;
  const plateW = 24, gap = 3, plateH = 100;
  const half = Math.ceil(items.length / 2);
  const leftSide = items.slice(0, half);
  const rightSide = items.slice(half);
  const collarW = 12, collarL = 98, collarR = 250;
  const plate = (i: WeekItem, x: number): string => {
    const frac = i.status === 'done' ? 1 : Math.min(1, i.done / i.planned);
    const p = plateOf(i.template.key);
    const y = mid - plateH / 2;
    const fillH = plateH * frac;
    return `<g class="plate ${p}${i.status === 'done' ? ' full' : ''}">
      <rect x="${x}" y="${y}" width="${plateW}" height="${plateH}" rx="6" class="plate-slot"/>
      ${frac > 0 ? `<clipPath id="pc-${i.template.key}"><rect x="${x}" y="${y}" width="${plateW}" height="${plateH}" rx="6"/></clipPath><rect x="${x}" y="${y + plateH - fillH}" width="${plateW}" height="${fillH}" class="plate-fill" clip-path="url(#pc-${i.template.key})"/>` : ''}
      <rect x="${x + plateW / 2 - 1}" y="${y + 10}" width="2" height="${plateH - 20}" rx="1" class="plate-rib"/>
      <title>${i.template.name}: ${i.status === 'done' ? 'done' : i.done ? `${i.done} of ${i.planned} sets` : 'not started'}</title>
    </g>`;
  };
  const leftPlates = leftSide.map((i, k) => plate(i, collarL - gap - plateW - k * (plateW + gap))).join('');
  const rightPlates = rightSide.map((i, k) => plate(i, collarR + collarW + gap + k * (plateW + gap))).join('');
  const loaded = items.filter((i) => i.status === 'done').length;
  return h('figure', {
    class: 'barbell',
    html: `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="This week: ${loaded} of ${items.length} workouts done">
      <defs><pattern id="knurl" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2" height="4" class="knurl"/></pattern></defs>
      <rect x="4" y="${mid - 8}" width="${collarL}" height="16" rx="4" class="sleeve"/>
      <rect x="${collarR + collarW - 4}" y="${mid - 8}" width="${W - 4 - (collarR + collarW - 4)}" height="16" rx="4" class="sleeve"/>
      <rect x="${collarL}" y="${mid - 5}" width="${collarR - collarL + collarW}" height="10" rx="3" class="shaft"/>
      <rect x="${collarL + 22}" y="${mid - 5}" width="${(collarR - collarL - 44 - 20) / 2}" height="10" fill="url(#knurl)"/>
      <rect x="${(collarL + collarR + collarW) / 2 + 10}" y="${mid - 5}" width="${(collarR - collarL - 44 - 20) / 2}" height="10" fill="url(#knurl)"/>
      <rect x="${collarL}" y="${mid - 17}" width="${collarW}" height="34" rx="3" class="collar"/>
      <rect x="${collarR}" y="${mid - 17}" width="${collarW}" height="34" rx="3" class="collar"/>
      ${leftPlates}${rightPlates}
    </svg>`,
  });
}

function weekRow(i: WeekItem, suggested: boolean): HTMLLIElement {
  const pct = Math.round((Math.min(i.done, i.planned) / i.planned) * 100);
  const status = i.skipped ? h('span', { class: 'wr-status' }, 'Skipped') : i.status === 'done'
    ? h('span', { class: 'wr-status done' }, icon('check'), 'Done')
    : i.status === 'in-progress'
      ? h('span', { class: 'wr-status count' }, `${i.done}/${i.planned}`)
      : suggested ? h('span', { class: 'wr-status next' }, 'Next') : null;
  return h('li', null,
    h('a', { class: `week-row${i.status === 'done' ? ' is-done' : i.status === 'in-progress' ? ' is-progress' : ''}`, 'data-plate': plateOf(i.template.key), href: i.session ? `#w/${i.session.id}` : `#start/${i.template.key}` },
      plateEdge(pct / 100, i.status === 'done'),
      h('span', { class: 'wr-main' },
        h('strong', { class: 'wr-name' }, i.template.name),
        h('span', { class: 'muted' }, `${i.template.focus}, ${i.planned} sets`)),
      status));
}

function weighInCard(date: string): HTMLElement {
  const input = h('input', { type: 'text', inputmode: 'decimal', placeholder: 'lb', 'aria-label': 'Bodyweight in pounds', class: 'num-input wide' });
  const form = h(
    'form',
    {
      class: 'weigh stack t-weigh',
      onsubmit: async (e: Event) => {
        e.preventDefault();
        const v = Number(input.value.replace(',', '.'));
        if (!Number.isFinite(v) || v < 70 || v > 600) return toast('Enter your weight in pounds, for example 210.5.');
        await save<AppMeasurement>('measurements', { id: `bw-${date}`, date, bodyWeight: v, waist: null, chest: null, shoulders: null, leftArm: null, rightArm: null, leftCalf: null, rightCalf: null, source: 'app' });
        toast(`Saved ${v} lb for today.`);
      },
    },
    h('label', { class: 'weigh-label' }, h('strong', null, 'Morning weigh-in'), h('span', { class: 'muted' }, 'Before eating, after the bathroom')),
    h('div', { class: 'weigh-row' }, input, h('button', { class: 'btn primary', type: 'submit' }, icon('check'), 'Save')),
  );
  return form;
}

export const weekOf = (d: string): string => weekKey(d);

async function adjustWeek(week: string, items: WeekItem[], refresh: () => void): Promise<void> {
  const choices = items.map((item) => ({ item, input: h('input', { type: 'checkbox', checked: !item.skipped, 'aria-label': `Keep ${item.template.name}` }) }));
  const form = h('form', { class: 'stack', onsubmit: async (event: Event) => {
    event.preventDefault();
    const skipped = choices.filter((x) => !x.input.checked).map((x) => x.item.template.key);
    await save<SyncedRecord>('settings', { id: `week-adjustment:${week}`, skipped });
    syncSoon(); modal.close(); refresh(); toast('Week adjusted. Logged sets are preserved.');
  } }, h('p', null, 'Keep the workouts you want in this week’s plan. Unchecked workouts stay accessible but are excluded from the planned-week score. Logged sets and history are preserved.'),
    choices.map(({ item, input }) => h('label', { class: 'adjust-choice' }, input, h('span', null, item.template.name, h('span', { class: 'muted' }, `${item.done}/${item.planned} sets logged`)))),
    h('button', { class: 'btn primary', type: 'submit' }, 'Save this week'));
  const modal = sheet('Adjust this week', form);
}

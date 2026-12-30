// Train stays focused on starting a workout and the full weekly program.

import { fill, h, icon } from '../ui.js';
import { exerciseName, sessionSlots, plateOf, weekBoard, weekProgress, workoutName,               } from '../coach.js';
import { DELOAD_ID, programById,                           } from '../../../src/program/programs.js';
import { allSessions, setsForSession } from '../store.js';
import { addDays, daysBetween, shortDate, today, weekKey } from '../dates.js';
import { cardioSheet } from './cardio.js';
import { plannedMuscles } from '../../../src/muscle-preview.js';
import { musclePreviewRow } from './muscle-preview.js';
import { recoveryPreview } from './recovery.js';

export async function renderTrain(root             )                {
  const { week, items: all, suggestion, plan } = await weekBoard();
  const items = all.filter((i) => !i.template.optional);
  const optional = all.filter((i) => i.template.optional);
  const end = addDays(week, 6);
  const daysLeft = daysBetween(today(), end) + 1;
  const activeItems = items;
  const doneCount = activeItems.filter((i) => i.status === 'done').length;
  const sugg = all.find((i) => i.template.key === suggestion);
  const legacyOpen = (await allSessions()).filter((s) => s.status === 'open' && s.programId == null).sort((a, b) => b.date.localeCompare(a.date));
  const wp = weekProgress(items, week);
  const recovery = await recoveryPreview();
  const muscles = sugg ? musclePreviewRow(sugg.template.name, plannedMuscles(sugg.session ? sessionSlots(sugg.session) : sugg.template.slots, sugg.session ? await setsForSession(sugg.session.id) : [], exerciseName), !!sugg.session)?.querySelector('button') ?? null : null;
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
      h('div', { class: 'week-title' }, h('div', null, h('h1', null, 'Your training week'), h('p', { class: 'muted' }, `Week of ${shortDate(week)}`)), h('p', { class: 'week-pct', 'aria-label': `${wp.pct}% of this week's sets done` }, `${wp.pct}`, h('span', null, '%')))),
    h('div', { class: 'cols train focused-train' },
      h('div', { class: 'col training-primary' },
        hero,
        h('div', { class: 'row train-actions' }, muscles, h('button', { type: 'button', class: 'btn ghost', onclick: () => void cardioSheet({ onSaved: () => void renderTrain(root) }) }, icon('plus'), 'Log cardio')),
        h('section', { class: 'week-block t-week', 'aria-label': 'Week progress' },
          h('h2', { class: 'section-title' }, 'Week progress'),
          h('p', { class: 'week-line' }, h('span', { class: 'ws' }, h('strong', null, `${wp.done}`), ` of ${wp.planned} sets`), h('span', { class: 'ws' }, h('strong', null, `${doneCount}`), ` of ${activeItems.length} workouts`), h('span', { class: 'ws' }, h('strong', null, `${daysLeft}`), ` days left`)), h('p', { class: 'week-pace' }, `${wp.left} planned sets remaining in your full program.`)),
        h('section', { class: 't-list', 'aria-labelledby': 'week-list-title' }, h('h2', { class: 'section-title', id: 'week-list-title' }, 'This week'), h('ul', { class: 'week-list' }, items.map((i) => weekRow(i, i.template.key === suggestion)))),
        optional.length ? h('section', { class: 't-optional stack' }, h('h2', { class: 'section-title' }, 'Optional this week'), h('p', { class: 'note' }, 'Extra days do not change planned completion.'), h('ul', { class: 'week-list' }, optional.map((i) => weekRow(i, i.template.key === suggestion)))) : null,
        legacyOpen.length ? h('section', { class: 't-legacy' }, h('h2', { class: 'section-title' }, 'Open from your previous plan'), h('ul', { class: 'week-list' }, legacyOpen.map((s) => h('li', null, h('a', { class: 'week-row', 'data-plate': 'steel', href: `#w/${s.id}` }, h('span', { class: 'wr-main' }, h('strong', { class: 'wr-name' }, workoutName(s.template)), h('span', { class: 'muted' }, `Started ${shortDate(s.date)}.`)), h('span', { class: 'chip warn' }, 'Open')))))) : null,
        ),
      h('aside', { class: 'col training-context' },
        recovery, blockNotice(plan))));

}

/** A bumper plate seen edge-on: empty, filling from the bottom, or full. */
export function plateEdge(frac        , full         )              {
  const pct = Math.round(Math.max(0, Math.min(1, frac)) * 100);
  return h('span', { class: `plate-edge${full ? ' full' : ''}`, style: `--fill:${full ? 100 : pct}%`, 'aria-hidden': 'true' });
}

const blockName = (b       )         => (b.programId === DELOAD_ID ? 'Deload week' : programById(b.programId)?.name ?? b.programId);

function programLine(plan          )           {
  if (plan.program.id === DELOAD_ID) return ['Deload week,', 'lighter on purpose'];
  return plan.overrun ? [`${plan.program.name},`, 'block finished'] : [`${plan.program.name},`, `week ${plan.week} of ${plan.block.weeks}`];
}

/** In a block's last week, say what comes next; once it has run out, ask what's next. */
function blockNotice(plan          )                     {
  if (plan.overrun) {
    return h('a', { class: 'block-note t-note', href: '#more' },
      h('strong', null, `Your ${plan.program.name} block is done.`),
      h('span', { class: 'muted' }, 'You can keep going with it, or choose the next program in Settings.'));
  }
  if (plan.week === plan.block.weeks && plan.next) {
    return h('a', { class: 'block-note t-note', href: '#more' },
      h('strong', null, `Last week of this block. Next up: ${blockName(plan.next)}.`),
      h('span', { class: 'muted' }, `Starts Monday ${shortDate(plan.next.start)}. Change it in Settings.`));
  }
  return null;
}

function weekRow(i          , suggested         )                {
  const pct = Math.round((Math.min(i.done, i.planned) / i.planned) * 100);
  const status = i.status === 'done'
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

export const weekOf = (d        )         => weekKey(d);

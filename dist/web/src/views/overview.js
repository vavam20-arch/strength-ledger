import { getAll } from '../db.js';
import { cardioBetween, setsBetween } from '../store.js';
import { addDays, shortDate, today } from '../dates.js';
import { h } from '../ui.js';
import { healthWorkouts } from './watch.js';
import { activeTrainingLinks, cardioActivities, cardioActivityMinutes, liftingMinutes } from '../../../src/recap.js';


export async function trainingOverview(first        , last        , planned        , done        )                                                                                                                         {
  const start = addDays(today(), -30);
  const [manual, watches, allSets, settings] = await Promise.all([cardioBetween(start, today()), healthWorkouts(start, today()), setsBetween(start, today()), getAll              ('settings')]);
  const sets = allSets.filter((s) => s.completed && s.kind !== 'warmup'), links = activeTrainingLinks(settings);
  const weeklyManual = manual.filter((m) => m.date >= first && m.date <= last), weeklyWatch = watches.filter((w) => w.localDate >= first && w.localDate <= last);
  const activities = cardioActivities(weeklyManual, weeklyWatch, links), cardioMin = cardioActivityMinutes(activities);
  const pendingActivities = cardioActivities(manual, watches, links).filter((a) => a.pending), pending = pendingActivities.length;
  const stat = (label        , value        , note        ) => h('div', { class: 'overview-metric' }, h('span', { class: 'note' }, label), h('strong', null, value), h('span', { class: 'note' }, note));
  const metrics = h('section', { class: 'overview-metrics', 'aria-label': 'Weekly training overview' }, stat('Program', `${done} / ${planned}`, 'Planned sets'), stat('Cardio', `${Math.round(cardioMin)} min`, activities.some((a) => a.pending) ? `${activities.filter((a) => a.pending).length} recordings to review` : 'Linked activities counted once'), stat('Lifting time', `${Math.round(liftingMinutes(weeklyWatch))} min`, 'Watch recordings, including rest'));
  const dates = [...new Set([...sets.map((s) => s.performedDate), ...manual.map((c) => c.date), ...watches.map((w) => w.localDate)])].filter((d) => d <= today()).sort();
  const date = dates.at(-1);
  const latest = h('section', { class: 'latest-visit' }, h('h2', null, 'Latest gym visit'));
  if (date) {
    const ownWatch = watches.filter((w) => w.localDate === date), ownCardio = cardioActivities(manual.filter((m) => m.date === date), ownWatch, links), ownSets = sets.filter((s) => s.performedDate === date);
    latest.append(h('p', { class: 'note' }, shortDate(date)),
      h('div', { class: 'overview-metrics compact' }, stat('Sets logged', String(ownSets.length), 'Working and extra'), stat('Cardio', `${Math.round(cardioActivityMinutes(ownCardio))} min`, 'Combined after linking'), stat('Lifting', `${Math.round(liftingMinutes(ownWatch))} min`, 'Watch recording')),
      h('a', { class: 'link', href: `#recap/${date}` }, 'Open daily recap'));
  } else latest.append(h('p', { class: 'note' }, 'No training recorded in the last 30 days. Your next session will appear here.'));
  if (pending) {
    const day = pendingActivities[0] .watch .localDate;
    latest.append(h('div', { class: 'recording-review' }, h('h3', null, `${pending} possible recording match${pending === 1 ? '' : 'es'}`), h('p', { class: 'note' }, 'Possible manual/Watch duplicates stay out of the combined cardio total until reviewed.'), h('a', { class: 'link', href: `#recap/${day}` }, 'Review recording connections')));
  }
  const chart = h('section', { class: 'training-time' }, h('h2', null, 'Time recorded this week'), h('p', { class: 'note' }, 'Cardio and Watch lifting time, minutes. Future and unrecorded days stay empty.'));
  const bars = h('div', { class: 'training-bars', 'aria-label': 'Recorded activity by day' });
  const values = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(first, i), w = weeklyWatch.filter((w) => w.localDate === day);
    return { day, cardio: cardioActivityMinutes(cardioActivities(weeklyManual.filter((m) => m.date === day), w, links)), lifting: liftingMinutes(w) };
  });
  const max = Math.max(60, ...values.map((v) => v.cardio + v.lifting));
  for (const value of values) bars.append(h(value.day > today() ? 'span' : 'a', { class: 'training-day', ...(value.day > today() ? {} : { href: `#recap/${value.day}` }), 'aria-label': `${shortDate(value.day)}: ${Math.round(value.cardio)} cardio minutes, ${Math.round(value.lifting)} Watch lifting minutes` },
    h('span', { class: 'note' }, value.cardio + value.lifting ? String(Math.round(value.cardio + value.lifting)) : '—'),
    h('span', { class: 'training-bar-stack' }, h('i', { class: 'cardio-time-bar', style: `height:${value.cardio / max * 100}%` }), h('i', { class: 'lifting-time-bar', style: `height:${value.lifting / max * 100}%` })),
    h('span', { class: 'note' }, new Date(`${value.day}T12:00:00`).toLocaleDateString(undefined, { weekday: 'narrow' }))));
  chart.append(bars, h('p', { class: 'note training-legend' }, h('span', { class: 'cardio-key' }, 'Cardio'), h('span', { class: 'lifting-key' }, 'Lifting')));
  return { metrics, latest, chart, cardioMinutes: cardioMin, cardioCount: activities.filter((a) => !a.pending).length };
}

export async function recordingReviewCount()                  {
  const first = addDays(today(), -30);
  const [manual, watches, settings] = await Promise.all([cardioBetween(first, today()), healthWorkouts(first, today()), getAll              ('settings')]);
  return cardioActivities(manual, watches, activeTrainingLinks(settings)).filter((a) => a.pending).length;
}

import type { MusclePreview } from '../../../src/muscle-preview.ts';
import { muscleLabel } from '../../../src/trends.ts';
import { fmtNum, h, icon, sheet } from '../ui.ts';

const setCount = (count: number) => `${count} set${count === 1 ? '' : 's'}`;
const creditCount = (count: number) => `${fmtNum(count)} set credit${count === 1 ? '' : 's'}`;
const summary = (muscles: MusclePreview['muscles'], limit: number) =>
  muscles.map(({ muscle }) => muscleLabel(muscle)).slice(0, limit).join(', ') + (muscles.length > limit ? ` + ${muscles.length - limit} more` : '');

export function musclePreviewRow(workout: string, preview: MusclePreview, continuing: boolean): HTMLElement | null {
  if (!preview.sets) return null;
  const direct = preview.muscles.filter((m) => m.directSets > 0);
  const supporting = preview.muscles.filter((m) => m.directSets === 0);
  return h('section', { class: 't-muscles', 'aria-labelledby': 'muscles-up-next' },
    h('div', null,
      h('h2', { class: 'section-title', id: 'muscles-up-next' }, 'Muscles up next'),
      direct.length ? h('p', { class: 'note' }, summary(direct, 3)) : null,
      supporting.length ? h('p', { class: 'note' }, 'Supporting: ', summary(supporting, 2)) : null,
      preview.unmapped.length
        ? h('p', { class: 'note' }, preview.muscles.length ? 'Some exercises don’t have a muscle map yet.' : 'Muscle details aren’t available for these exercises yet.')
        : null),
    h('button', { type: 'button', class: 'btn ghost', 'aria-haspopup': 'dialog', onclick: () => openPreview(workout, preview, continuing) }, 'View muscles'));
}

function openPreview(workout: string, preview: MusclePreview, continuing: boolean): void {
  sheet('Muscles up next', h('div', { class: 'stack' },
    h('p', { class: 'note' }, `${workout}, ${setCount(preview.sets)} ${continuing ? 'still planned' : 'planned'}`),
    preview.muscles.length
      ? [
          h('p', { class: 'note' }, 'A direct set earns one credit. A supporting set earns half. One set can count toward more than one muscle.'),
          h('div', { class: 'planned-muscles' }, preview.muscles.map(muscleDetails)),
        ]
      : null,
    preview.unmapped.length
      ? h('section', null, h('h3', null, 'Exercises without a muscle map'),
          h('ul', { class: 'plain-list' }, preview.unmapped.map((lift) =>
            h('li', null, h('span', null, lift.name), h('span', { class: 'note' }, setCount(lift.sets))))))
      : null));
}

function muscleDetails(m: MusclePreview['muscles'][number]): HTMLElement {
  const lifts = m.lifts.map((lift) => h('li', null,
    h('span', null, lift.name),
    h('span', { class: 'note' }, `${setCount(lift.sets)}, ${lift.direct ? 'direct' : 'supporting'}`)));
  return h('details', { class: 'planned-muscle' },
    h('summary', null, h('strong', null, muscleLabel(m.muscle)), h('span', { class: 'note planned-credit' }, creditCount(m.credits)), icon('down')),
    h('ul', { class: 'plain-list' }, lifts));
}

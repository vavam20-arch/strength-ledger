// A small, offline 3D placement guide. Geometry is illustrative, never fitted to personal measurements.
import { h, sheet } from '../ui.ts';

type Point = [number, number, number];
type Face = { points: Point[]; normal: Point; shorts: boolean };
type Site = { id: string; name: string; title: string; detail: string; rings: Array<{ center: Point; rx: number; rz: number; tilt?: number }> };
const sites: Site[] = [
  { id: 'waist', name: 'Waist', title: 'Waist', detail: 'Find the lowest rib and the top of your hip bone on your side. Measure halfway between them, after a normal breath out. Relax your stomach; keep the tape level.', rings: [{ center: [0, 1.95, 0], rx: .325, rz: .215 }] },
  { id: 'chest', name: 'Chest', title: 'Chest', detail: 'Wrap under your arms, across roughly nipple level and around your back. Lower your arms, relax your chest and read after a normal breath out.', rings: [{ center: [0, 2.36, 0], rx: .445, rz: .28 }] },
  { id: 'shoulders', name: 'Shoulders', title: 'Shoulders', detail: 'Go around both deltoids and your upper torso at the fullest shoulder area. Keep your shoulders relaxed, without shrugging or spreading your lats. A helper makes this easier.', rings: [{ center: [0, 2.53, 0], rx: .65, rz: .275 }] },
  { id: 'arms', name: 'Arms', title: 'Arms, relaxed or flexed', detail: 'The model bands show relaxed mid-upper-arm placement: halfway between shoulder tip and elbow tip, arm hanging relaxed. For a separate flexed reading, raise the upper arm forward to shoulder height, bend the elbow about 90 degrees and measure the largest circumference while flexing. Keep the tape perpendicular to the upper arm. Compare relaxed with relaxed and flexed with flexed.', rings: [{ center: [-.565, 2.29, 0], rx: .137, rz: .15, tilt: .17 }, { center: [.565, 2.29, 0], rx: .137, rz: .15, tilt: -.17 }] },
  { id: 'calves', name: 'Calves', title: 'Left and right calf', detail: 'Measure the widest part of each calf. Stand with both feet flat and your weight evenly distributed. Do not rise onto your toes.', rings: [{ center: [-.22, .58, 0], rx: .132, rz: .145 }, { center: [.22, .58, 0], rx: .132, rz: .145 }] },
  { id: 'hips', name: 'Hips', title: 'Hips / buttocks', detail: 'Bring your feet together and wrap the tape around the fullest part of your buttocks, below the top of the hip bones. Check in a mirror that the tape is level all the way around.', rings: [{ center: [0, 1.58, -.035], rx: .445, rz: .355 }] },
];
const unit = (p: Point): Point => { const n = Math.hypot(...p) || 1; return p.map((v) => v / n) as Point; };
const cross = (a: Point, b: Point): Point => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const minus = (a: Point, b: Point): Point => a.map((v, i) => v - b[i]!) as Point;
const geometry = (): Face[] => {
  const faces: Face[] = [];
  const add = (points: Point[], shorts: boolean) => faces.push({ points, normal: unit(cross(minus(points[1]!, points[0]!), minus(points[2]!, points[0]!))), shorts });
  const ellipsoid = (center: Point, radius: Point, tilt = 0, clothing = false) => {
    const point = (i: number, j: number): Point => {
      const a = Math.PI * i / 14, b = 2 * Math.PI * j / 28;
      const x = radius[0] * Math.sin(a) * Math.cos(b), y = radius[1] * Math.cos(a), z = radius[2] * Math.sin(a) * Math.sin(b);
      return [center[0] + x * Math.cos(tilt) - y * Math.sin(tilt), center[1] + x * Math.sin(tilt) + y * Math.cos(tilt), center[2] + z];
    };
    for (let i = 0; i < 14; i++) for (let j = 0; j < 28; j++) {
      const a = point(i, j), b = point(i + 1, j), c = point(i + 1, j + 1), d = point(i, j + 1);
      const shorts = clothing && (a[1] + b[1] + c[1]) / 3 > 1.27;
      add([a, c, b], shorts); add([a, d, c], shorts);
    }
  };
  const torso = [[1.46, .33, .23], [1.58, .425, .29], [1.78, .365, .235], [1.95, .31, .20], [2.14, .36, .24], [2.36, .43, .265], [2.52, .45, .235], [2.62, .34, .19]];
  for (let k = 0; k < torso.length - 1; k++) for (let j = 0; j < 28; j++) {
    const at = (row: number, col: number): Point => { const [y, x, z] = torso[row]!; const a = 2 * Math.PI * col / 28; return [x! * Math.cos(a), y!, z! * Math.sin(a)]; };
    const a = at(k, j), b = at(k + 1, j), c = at(k + 1, j + 1), d = at(k, j + 1);
    add([a, b, c], k < 2); add([a, c, d], k < 2);
  }
  ellipsoid([0, 2.74, 0], [.145, .22, .145]);
  ellipsoid([0, 3.04, 0], [.235, .30, .225]);
  ellipsoid([0, 3.04, .225], [.038, .065, .06]); // A subtle nose identifies the front.
  for (const side of [-1, 1]) {
    ellipsoid([side * .445, 2.50, 0], [.20, .205, .215]);
    ellipsoid([side * .57, 2.25, 0], [.125, .335, .14], side * .17);
    ellipsoid([side * .665, 1.83, 0], [.095, .27, .105], side * .14);
    ellipsoid([side * .70, 1.56, .015], [.085, .13, .055]);
    ellipsoid([side * .18, 1.57, -.105], [.25, .235, .245], 0, true);
    ellipsoid([side * .22, 1.23, 0], [.195, .39, .215], 0, true);
    ellipsoid([side * .22, .88, .015], [.115, .125, .12]);
    ellipsoid([side * .22, .58, 0], [.13, .30, .14]);
    ellipsoid([side * .22, .255, 0], [.075, .145, .085]);
    ellipsoid([side * .22, .105, .10], [.105, .09, .205]);
  }
  return faces;
};
const bodyFaces = geometry();

export function openMeasurementGuide(initial = 'waist'): void {
  let selected = Math.max(0, sites.findIndex((s) => s.id === initial));
  let angle = .18, closed = false, frame = 0;
  const canvas = h('canvas', { class: 'measurement-model', role: 'img', 'aria-label': 'Rotatable body model with numbered measurement bands. Use the legend and rotation controls for placement details.' });
  const description = h('div', { class: 'measurement-explanation', 'aria-live': 'polite' });
  const rotation = h('input', { type: 'range', min: -180, max: 180, step: 1, value: 10, 'aria-label': 'Rotate body model' });
  const front = h('button', { type: 'button', class: 'btn small', onclick: () => rotate(0) }, 'Front');
  const back = h('button', { type: 'button', class: 'btn small', onclick: () => rotate(180) }, 'Back');
  const legend = sites.map((site, i) => h('button', { type: 'button', class: 'measurement-site', 'data-site': site.id, 'aria-pressed': String(i === selected), onclick: () => { selected = i; showSite(); schedule(); } },
    h('span', { class: 'measurement-key', 'aria-hidden': 'true' }, String(i + 1)), site.name));
  const figure = h('div', { class: 'measurement-figure' }, canvas,
    h('div', { class: 'row measurement-angles' }, front, back, h('label', { class: 'measurement-rotation' }, 'Rotate', rotation)),
    h('p', { class: 'note' }, 'Drag sideways to turn. Front and Back also work without dragging.'));
  const body = h('div', { class: 'measurement-guide' }, figure,
    h('div', { class: 'measurement-reference' }, h('h3', null, 'Choose a measurement'), h('div', { class: 'measurement-legend', role: 'group', 'aria-label': 'Measurement legend' }, legend), description,
      h('p', { class: 'note' }, 'Arms and feet are separated for visibility. Lower your arms for torso measurements; bring feet together for hips. Left and right mean your own left and right.'),
      h('p', { class: 'note' }, 'Use a nonstretch tape, snug without pressing into skin. General placement guide, not a body scan.')));
  const rotate = (degrees: number) => { rotation.value = String(degrees); angle = degrees * Math.PI / 180; schedule(); };
  function showSite(): void {
    for (let i = 0; i < legend.length; i++) legend[i]!.setAttribute('aria-pressed', String(i === selected));
    description.replaceChildren(h('h3', null, `${selected + 1}. ${sites[selected]!.title}`), h('p', null, sites[selected]!.detail));
  }
  function schedule(): void { if (!frame && !closed) frame = requestAnimationFrame(() => { frame = 0; draw(); }); }
  rotation.addEventListener('input', () => { angle = Number(rotation.value) * Math.PI / 180; schedule(); });
  let dragX: number | null = null;
  canvas.addEventListener('pointerdown', (e) => { dragX = e.clientX; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (dragX == null) return;
    angle += (e.clientX - dragX) / 110; dragX = e.clientX;
    angle = Math.atan2(Math.sin(angle), Math.cos(angle)); rotation.value = String(Math.round(angle * 180 / Math.PI)); schedule();
  });
  const stopDrag = () => { dragX = null; };
  canvas.addEventListener('pointerup', stopDrag); canvas.addEventListener('pointercancel', stopDrag);
  function draw(): void {
    if (closed) return;
    const ctx = canvas.getContext('2d'); if (!ctx) return;
    const width = canvas.clientWidth || 320, height = canvas.clientHeight || 360, ratio = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio); ctx.scale(ratio, ratio);
    canvas.dataset['angle'] = String(Math.round(angle * 180 / Math.PI)); canvas.dataset['site'] = sites[selected]!.id;
    const css = getComputedStyle(body), ink = css.getPropertyValue('--color-text').trim();
    const skin = css.getPropertyValue('--color-guide-body').split(',').map(Number), shorts = css.getPropertyValue('--color-guide-shorts').split(',').map(Number);
    const colors = sites.map((site) => css.getPropertyValue(`--color-measure-${site.id}`).trim());
    const scale = (height - 38) / 3.4, cos = Math.cos(angle), sin = Math.sin(angle);
    const turn = (p: Point): Point => [p[0] * cos + p[2] * sin, p[1], -p[0] * sin + p[2] * cos];
    const project = (p: Point): Point => { const q = turn(p); return [width / 2 + q[0] * scale, height - 16 - q[1] * scale, q[2]]; };
    type Primitive = { depth: number; face?: Face; from?: Point; to?: Point; site?: number };
    const primitives: Primitive[] = bodyFaces.map((face) => ({ face, depth: face.points.reduce((n, p) => n + turn(p)[2], 0) / face.points.length }));
    const onRing = (ring: Site['rings'][number], t: number): Point => [ring.center[0] + Math.cos(t) * ring.rx, ring.center[1] + Math.cos(t) * ring.rx * (ring.tilt ?? 0), ring.center[2] + Math.sin(t) * ring.rz];
    sites.forEach((site, i) => { for (const ring of site.rings) for (let n = 0; n < 80; n++) {
      const from = onRing(ring, n / 80 * Math.PI * 2), to = onRing(ring, (n + 1) / 80 * Math.PI * 2);
      primitives.push({ depth: (turn(from)[2] + turn(to)[2]) / 2 + .006, from, to, site: i });
    } });
    primitives.sort((a, b) => a.depth - b.depth);
    ctx.lineJoin = 'round';
    for (const primitive of primitives) {
      ctx.beginPath();
      if (primitive.face) {
        const points = primitive.face.points.map(project), normal = turn(primitive.face.normal);
        const light = Math.max(.35, .67 + normal[0] * .16 + normal[1] * .16 + normal[2] * .25);
        const rgb = primitive.face.shorts ? shorts : skin; ctx.fillStyle = `rgb(${rgb.map((v) => Math.min(255, Math.round(v * light))).join(',')})`;
        ctx.moveTo(points[0]![0], points[0]![1]); for (const p of points.slice(1)) ctx.lineTo(p[0], p[1]); ctx.closePath();
        ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = .55; ctx.fill(); ctx.stroke();
      } else if (primitive.from && primitive.to && primitive.site != null) {
        const a = project(primitive.from), b = project(primitive.to); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
        ctx.strokeStyle = colors[primitive.site]!; ctx.lineWidth = primitive.site === selected ? 5 : 2.5; ctx.stroke();
      }
    }
    // Numbered leaders stay readable at every angle; their colored band remains depth-occluded by the body.
    const labels = sites.map((site, i) => {
      const ring = site.rings[site.id === 'arms' ? 1 : 0]!, near = Math.atan2(cos * ring.rz, sin * ring.rx), anchor = project(onRing(ring, near));
      const side = i % 2 ? 1 : -1;
      return { i, anchor, side, x: width / 2 + side * Math.min(width / 2 - 24, scale * .98), y: anchor[1] + (i === 2 ? -16 : 0) };
    });
    for (const side of [-1, 1]) {
      let previous = 0;
      for (const label of labels.filter((l) => l.side === side).sort((a, b) => a.y - b.y)) { label.y = Math.max(label.y, previous + 34); previous = label.y; }
    }
    for (const { i, anchor, x, y } of labels) {
      ctx.beginPath(); ctx.moveTo(anchor[0], anchor[1]); ctx.lineTo(x, y); ctx.strokeStyle = colors[i]!; ctx.lineWidth = i === selected ? 2 : 1; ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y, i === selected ? 14 : 12, 0, Math.PI * 2); ctx.fillStyle = colors[i]!; ctx.fill();
      ctx.fillStyle = css.getPropertyValue('--color-measure-number').trim(); ctx.font = '700 14px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(i + 1), x, y);
    }
    ctx.fillStyle = ink; ctx.font = '12px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(Math.cos(angle) > .7 ? 'Front' : Math.cos(angle) < -.7 ? 'Back' : 'Side', width / 2, 5);
    front.setAttribute('aria-pressed', String(Math.abs(angle) < .05)); back.setAttribute('aria-pressed', String(Math.abs(Math.abs(angle) - Math.PI) < .05));
  }
  const observer = new ResizeObserver(schedule);
  sheet('Body measurement guide', body, { onClose: () => { closed = true; observer.disconnect(); if (frame) cancelAnimationFrame(frame); } });
  body.closest('.sheet')?.classList.add('measurement-guide-sheet');
  observer.observe(canvas); showSite(); schedule();
}

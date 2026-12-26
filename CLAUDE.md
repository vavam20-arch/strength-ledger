# Strength Ledger: briefing for Claude

A private workout log and coach for one person. He logs at the gym on an iPhone (a Home Screen web app) and reviews progress and manages programs on a Mac. It runs only on free services. No App Store listing, no paid accounts, and no runtime dependencies.

- Live app: https://strength-ledger.vavam20.workers.dev
- Repo: https://github.com/vavam20-arch/strength-ledger (**public**)
- Personal coaching context, if present, is in `CLAUDE.local.md`. It is gitignored, never commit it.

## Rules that always apply

1. **This repo is public.** Never commit personal data. That covers workout exports, Apple Health data, bodyweight, sleep or heart-rate figures, and coaching notes. They belong in `data/private/` or `CLAUDE.local.md`, both gitignored. Check `git status` before every commit.
2. **Never type secrets for the owner.** Don't type the sync key, a setup code, a password or a Cloudflare credential into a page or a command. Don't sign in to the Cloudflare dashboard. If a step needs a secret, stop and let him do it himself.
3. **Ask before side effects he didn't request,** such as deleting data, changing Cloudflare resources, or resetting sync. Ordinary code changes, tests and pushing a requested change to `main` are fine.
4. **Never break existing data.** His phone may be on an older version when it syncs. Records must stay readable both ways: add fields, never rename or repurpose them, and never drop history. Importing must stay safe to repeat.
5. **Prefer checks that don't run scripts on the live site.** He once declined a browser JavaScript call. To verify a page, read its text or take a screenshot.

## Architecture

| Path | What it is |
| --- | --- |
| `web/` | The app shell: `index.html`, `styles.css` (all design tokens), `sw.js`, `manifest.webmanifest` |
| `web/src/` | Browser code. `app.ts` (router and boot), `db.ts`/`store.ts` (IndexedDB plus an outbox), `sync-client.ts`, `theme.ts` (Automatic/Light/Dark, synced), `ui.ts` (`h()`, `sheet()`, `toast()`), `coach.ts` |
| `web/src/views/` | Screens: `train`, `workout`, `history`, `body`, `strength`, `cardio`, `program`, `more`, `howto` |
| `src/engine.ts` | Progression engine: estimated strength = weight × (1 + reps ÷ 30), targets, harder and easier steps |
| `src/program/` | `block1.ts` (PPL × 2), `programs.ts` (Upper/Lower, Arnold × 2, Full Body × 3, deload, block scheduling), `howto.ts` and `howto-more.ts` (exercise cards) |
| `src/import/` | Fitbod xlsx and earlier-app JSON importers, plus `catalog.ts` (exercise library, muscles, equipment) |
| `src/sync/` | Hybrid logical clock (`hlc.ts`), per-field last-writer-wins merge (`merge.ts`), protocol |
| `src/decisions.ts` | His recorded answers on import policy, units and weight steps. Read it before touching the importers |
| `worker/src/index.ts` | Cloudflare Worker: `/api/health`, `/api/setup`, `/api/sync`, `/api/backups`. D1 database `DB`, KV namespace `BACKUPS` for daily snapshots, and a cron that prunes history older than 90 days |
| `dist/` | **Built app, committed.** Cloudflare deploys it as is |
| `tests/`, `e2e/` | Unit tests (`node --test`), and Playwright end-to-end tests at iPhone size |
| `scripts/` | `build-web.ts`, `serve.ts` (local server with the Worker on SQLite), `design-shots.ts` (screenshots), `replay.ts` |
| `docs/design.md` | The design direction. **Read it before any UI change** |

Sync is already set up on his devices. Each device keeps the sync key locally, and the server stores only its hash. Edits merge per field by clock. Deletes are tombstones and never come back.

## Commands

Requires Node.js 22.18 or later. The app has no npm dependencies.

```sh
npm test                         # unit tests (some import tests skip without data/private/)
npm run typecheck                # tsc; needs TypeScript: npm i -g typescript
node scripts/build-web.ts        # build dist/ (always rewrites dist/web/src/version.js)
node scripts/serve.ts 8787       # local app + Worker at http://127.0.0.1:8787, setup code TEST-SETUP-CODE
npm run e2e                      # build + end-to-end; needs: npm i --no-save playwright && npx playwright install chromium
SHOTS=out/shots npm run e2e      # same, saving screenshots to out/ (gitignored)
node scripts/design-shots.ts out/design both   # phone (402×874) and Mac (1440×900), light and dark
```

## Shipping a change

1. Make the change and add or update tests.
2. Run `npm test`, `npm run typecheck` and `npm run e2e`. All must pass. Skips are fine only when a test says the private exports are missing.
3. For any UI change, take screenshots with `design-shots.ts`, light and dark, phone and Mac, and look at them.
4. Run `node scripts/build-web.ts` and commit `dist/` **in the same commit** as the source change. A build with no real change still rewrites `version.js`; revert that file rather than committing it alone.
5. Push to `main`. Cloudflare Workers Builds runs `npx wrangler deploy`. Check the build with `gh api repos/vavam20-arch/strength-ledger/commits/<sha>/check-runs`.
6. Confirm the live version: More tab, bottom line `Strength Ledger <date>-<hash>`. The hash comes from the build.
7. Tell him to tap **Update** on the bar that appears in the app. The new service worker takes over by itself, and the page offers the reload.

## How the coach works (keep these behaviors)

- Programs run in **4-week blocks**: PPL × 2, then a deload week, then Upper/Lower Strength, then Arnold Split × 2. The week runs Monday to Sunday. He trains 7 days a week and may spread or split workouts across days. He often logs late, sometimes days after.
- Targets come from his history. Weight steps per machine are in `decisions.ts` and `catalog.ts`. **Dumbbell weights are per dumbbell.**
- Sets he **adds** beyond the plan count as a bonus. They don't count toward the planned week's completion.
- Machine histories logged in the earlier app are the machines at his gym and take priority. Fitbod machine histories are an archived record and are never merged into them. Free-weight histories do merge.
- Leg days show an optional knee check (0–3). At 2 or more it shows knee-friendly swap advice. Strength trends run by group and by single muscle, and his priorities are back, delts and chest.
- Assisted exercises are recognized by name and excluded from strength scoring. Weighted bodyweight lifts are listed in `WEIGHTED` in `catalog.ts`.

## Exercise library and How-to cards

- Add an exercise in `src/import/catalog.ts`, with a muscle map and its equipment.
- Every exercise in every program **must** have a How-to card. `tests/howto.test.ts` enforces it. Cards hold: set up, each rep, watch out for, an optional short `clip` (a YouTube Short that loops muted) and an optional full `video` (with an optional `start` time).
- **Verify every YouTube ID** before using it: `https://www.youtube.com/oembed?url=https://youtu.be/<id>&format=json`. 200 means it's fine, 401 means embedding is off (don't use it), 404 means the video is gone. Never guess IDs.
- Embeds use `youtube-nocookie.com` with `referrerpolicy="strict-origin-when-cross-origin"`. The iframe loads only on tap. An embed URL opened directly shows "Error 153"; that's expected.

## Design rules (details in `docs/design.md`)

- Direction: a **training logbook**. One ruled plane with hairline rules, and a 2 px ink rule opening each lift. A raised surface only for what he acts on now: Up next, weigh-in, sheets.
- Plate colors mark identity only: push `#D22B3F`, pull `#1F62D6`, legs `#E8A900`, cardio `#138150`. Color never carries meaning alone.
- System UI font for all text. Big Shoulders only for stamped readouts. It has **no tabular figures**, so entered numbers (steppers) use system tabular numerals.
- Phone: bottom tabs, 48 px targets, one-thumb use. Mac (≥ 64rem): left rail and two-column layouts, with sheets as centered dialogs.
- Use tokens only (`--color-*`, `--text-*`, `--space-*`, `--radius-*`, `--duration-*`). Hex values appear only in token blocks. No `!important`. Dark mode is designed, not inverted. Respect reduced motion.
- Copy: plain sentences and commas. No middle-dot meta strings, no all-caps labels, no "→" on links, no cheerleading.

## Lessons learned

- **Service worker:** Cloudflare redirects `/index.html` to `/`, and Safari refuses a redirected response for a page load. The app once failed to reopen because of this. Cache the start page as `./` and strip redirects (see `sw.js`). The local server mimics the redirect so e2e catches it.
- **Appearance sync:** a race between saving locally and a remote change reloading. `theme.ts` uses a local-choice counter and a localStorage fallback. Keep both.
- **Tests that tap and re-render:** loop on `.first()`. A node list collected beforehand goes stale.
- **`sheet()` dialogs:** role=dialog, Escape closes, the page behind is inert, focus returns to the opener. Keep this for new sheets.
- **One toast at a time:** `toast()` removes the previous one.

## Ideas he has discussed, not built

- A weekly cardio goal split into easy and hard minutes, and an 8-week cardio-minutes chart.
- A monthly check-in from a fresh Apple Health export (analysis happens outside the repo, never committed).

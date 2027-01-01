# Strength Ledger: design direction (Vko pass, Dec 2026)

## 1. Brief
- **Purpose:** tell you exactly what to lift next and record it in two taps; then show whether you're getting stronger.
- **Audience:** one experienced lifter coaching himself, training 7 days a week. iPhone in one hand between sets (sweaty thumb, glare or a dim gym, often dark mode, often catching up late). Mac at a desk, weekly, to review trends and change programs.
- **Vernacular:** the paper training log (Set | Weight | Reps columns, ticks, a double rule under each lift), stamped plate numerals, bar math ("45 + 25 a side"), competition bumper-plate colours, rep shorthand "3 × 6–10", the gym clock readout.
- **Workflows:** (1) Train → today's workout → read target → tick each set → finish. (2) Catch-up logging on an earlier date. (3) Morning weigh-in. (4) On the Mac: strength by muscle, history, change program.
- **Density:** logging is comfortable (48 px targets, one exercise at a time); lists are standard; Mac review is standard and wider.
- **Accessibility beyond AA:** glare and dim light (high contrast, big numerals), sweaty one-thumb use (48 px targets, nothing precise), colour never alone (plates always carry a name).
- **Personality:** exact, steady, strong. **Never:** gamified or cheerleading.

## 2. Direction
```
Archetype: training logbook with stamped readouts; companion app on phone, review workspace on Mac
Density: comfortable for logging, standard elsewhere
Type: system UI (SF Pro) for all text and headings; titles 22–28 px semibold, not display.
      Big Shoulders (condensed, signage) only for stamped readouts: targets, week %, stats, workout plate names.
      Entered numbers (steppers) in SF Pro tabular — Big Shoulders has no tabular figures.
Color: Ink #12161B, Ground #F4F5F6, Sheet #FFFFFF, Rule #DCDFE3, Fill #E8EBEE
       Plates (identity only): Push #D22B3F, Pull #1F62D6, Legs #E8A900, Cardio #138150
       Status: Good #157A47, Warn #9A5F05, Bad #BE3328. Focus ring: Pull blue.
       Dark: Ground #0D1013, Sheet #161A1F, Raised #1D2228, Ink #ECEFF2, Rule #272D34
Shape: one plane with ruled rows (hairline rules group rows; a 2 px ink "total rule" opens each lift).
       Raised white only for what you act on now: Up next, weigh-in, sheets.
       Radius 6 tags / 10 controls / 14 blocks / 20 sheets; check buttons round.
Motion: functional 120 / 200 / 280 ms, ease-out in; ticking a set is the one felt moment (check fills, row settles).
Signature: the week loads onto a barbell, one plate per workout in its colour; inside a workout every
           target is a stamped plate number with the bar math under it ("45 + 25 each side").
```

## Genericness check (what changed and why)
- Card kit (every block a white rounded card on grey) → one ruled plane; raised surface only for the current action. Swap test: the old layout fit any app.
- Display face on every heading (posterish, marketing scale) → headings in UI type at app sizes; the display face is reserved for numbers, so numbers lead.
- Pills on every attribute (Priority, Repeat after a break, Deload, Next, Open) → quiet text tags with a small tone mark; only status that needs attention is coloured.
- Middle-dot meta strings ("Chest · 14 sets") and "›" suffixes → plain phrases and commas.
- Blue gradient hero with decorative rings → a raised Up next row stamped with the plate colour and one clear Start/Continue action.
- Mac squeezed to a 680 px phone column with a phone tab bar → left rail and a two-column review layout.
- Logo test: ruled set rows, stamped numerals, bar math and plate colours read as a lifting log without the name.

## 3. IA
- Navigation: bottom tab bar on phone (4 peers, thumb reach); left rail on Mac ≥ 1024 px. Workout is a drill-in from Train.
- Train (primary = start today's workout): Up next → week (barbell, sets/workouts/days, pace) → week list → cardio → open sessions. Mac: Up next + week list left, barbell/stats/cardio/weigh-in right.
- Workout (primary = tick the next set): header (back, name, focus, progress, logging date) → knee check (legs) → exercises as ledger sections → add exercise → finish.
- History: month calendar + selected day. Mac: side by side.
- Body: weigh-in + trend → strength by muscle (2 columns on Mac).
- More: program, appearance, sync, import, backups.

```
Phone, Workout                     Mac, Train
┌─────────────────────────┐        ┌────────┬──────────────────────────────────────┐
│ ‹ Week                  │        │ Ledger │ Push/Pull/Legs ×2, week 4 of 4       │
│ Pull A                  │        │        │ Week of Nov 16                  22%  │
│ Back width              │        │ Train  ├───────────────────┬──────────────────┤
│ 4/13 this workout   22% │        │ Hist.  │ UP NEXT  Pull A   │  [barbell]       │
├═════════════════════════┤        │ Body   │ ───────────────── │  18 of 83 sets   │
│ Lat Pulldown   ▶ ↑ ↓ ⇄  │        │ More   │ Push A      Done  │  pace line       │
│ 3 sets of 6–10          │        │        │ Pull A      4/13  │  Cardio          │
│ TARGET 185 lb × 8       │        │        │ Legs A            │  Weigh-in        │
│ ─────────────────────── │        │        │ …                 │                  │
│ 1   − 185 +  − 8 +  (✓) │        └────────┴───────────────────┴──────────────────┘
│ 2   − 185 +  − 8 +  (✓) │
└─────────────────────────┘
```
States: loading text, empty (no workouts left this week, no cardio, no history for a day), error card with recovery, offline (sync pill), long names wrap.

## Focused logbook revision

Keep tutorials behind How to. Equipment selection is a pre-logging task: once any set has been saved in a workout, equipment swaps are locked for that workout, including after a set is unmarked. Never change a saved set's exercise ID to match a plan slot. Legacy mismatches are displayed under their original equipment.

Workout navigation stays sticky, with Training week and an exercise picker. Continue focuses the next unfinished lift; completed lifts collapse to summaries with an explicit way to review them. A desktop session overview supports jumping between lifts. Completion uses status green, distinct from workout identity colors. Weight/rep drafts are device-local and survive rerenders and reloads. Rest timers and optional effort/notes add context without becoming prerequisites to logging.

Progress separates estimated performance, body measurements and cardio. Estimated lift performance is not measured muscle strength or muscle size. Display comparable-exercise coverage, leave comparison gaps open, and offer a readable chart table. Sparse weigh-ins should not imply continuous observation. Bodyweight goals are editable. Cardio effort that was not recorded stays unspecified.

Weekly completion always uses the full required program. Do not offer a control that reduces the denominator or hides unfinished planned workouts. Prior week-adjustment records are ignored, without deleting any history. Backup recovery is additive: restore missing IDs, retain existing edits and tombstones, and keep a local safety snapshot. It is not a rollback. Browser checks and synthetic-data screenshots run in the Verify app workflow; never add private exports to CI or the repository.

Apple Health session summaries are read-only context in History, with source, recorded time zone, duration and available heart-rate summaries. Keep them separate from manual cardio totals and planned-set completion until explicit matching exists. Health access is granted in the native iPhone helper, not on the website. Web Settings provides one-time pairing and revocation, with a visible last helper check and no raw credential saved in synced records. Never imply that empty Health results prove access was granted, or that background sync is instantaneous.


Connected training revision: home keeps the next workout prominent, adds combined training metrics, latest-visit recap and optional sleep context. Phone puts recent training and recovery above the full program; the full required denominator stays visible in the header and program summary. Daily recap is a drill-in with sticky return/day navigation. Manual/Watch links preserve original records and require explicit review; possible duplicates stay out of combined cardio totals until resolved. Sleep uses noon-to-noon windows, one source per window and interval unions, with in-bed/awake excluded. Missing nights are absent, never zero; source and stage limitations remain visible. Self-reported energy, soreness and session effort do not alter the plan or claim a readiness score.

Focused navigation revision: five persistent peers, Train, History, Recovery, Progress and Settings. Train contains the next workout, compact full-program completion, weekly schedule and one Recovery preview. History owns latest visit, recording reviews, collapsible weekly activity and the calendar. Recovery owns sleep trends and energy/soreness check-ins, with a date picker. Progress owns weigh-ins. A compact cardio logging action remains on Train for gym use. Recording review badges include the last 30 days, not just the current week.

Tape measurements include optional hip circumference, preserve untouched same-day readings, and distinguish past-value hints from new entries. An on-demand measurement guide opens in an accessible sheet, with rotatable illustrative 3D geometry, six numbered/color-coded sites, explicit Front/Back and keyboard rotation controls, and text placement instructions. It is offline and independent of personal measurements; the mannequin is not a body scan.

Arm tracking uses explicit relaxed and flexed fields on each side. Imported legacy arm readings are excluded from method comparisons until reviewed. Original measurement rows and bodyweight stay unchanged; separate synced review records annotate the original tape unit, legacy arm position and whether the unit is assumed. Comparisons normalize units for display, match positions, show dates and flag unit assumptions. Chinese-cun display conversions use the stated factor 1.312. Older records with unconfirmed units are not silently treated as inches.

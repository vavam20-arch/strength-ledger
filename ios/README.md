# Ledger Health helper

An iPhone companion for the existing Strength Ledger web app. It imports saved HealthKit workout summaries, not a live heart-rate stream. SwiftUI, HealthKit, Foundation and Keychain only; no third-party runtime packages.

## Open and test

Open `StrengthLedgerHealth.xcodeproj` in Xcode. Select the **StrengthLedgerHealth-Demo** scheme and an iPhone simulator to preview synthetic sessions without Health access or network traffic. The ordinary **StrengthLedgerHealth** scheme starts disconnected.

For a physical iPhone, select your Personal Team in Signing & Capabilities (or put `DEVELOPMENT_TEAM = YOUR_TEAM_ID` in a local, gitignored `Local.xcconfig`). If the bundle ID is unavailable, override `PRODUCT_BUNDLE_IDENTIFIER` there with a unique value. Connect and trust the phone and enable Developer Mode when iOS requests it. The owner must perform signing credential, device trust, and Health authorization steps. Do not enter the owner's credentials or connection code on their behalf.

A free Personal Team install expires after seven days. Rebuild/reinstall the same code; do not delete the app as the normal refresh procedure. Keep the bundle ID and team stable. HealthKit background delivery must also be validated on the physical phone and its signing profile. A simulator build cannot prove background delivery.

## Connect

The server/web changes must be deployed first. In Strength Ledger **Settings → Apple Health**, create a connection code. Paste it into the iPhone helper and tap **Connect iPhone**, then **Allow or review Health access**. This is a one-time, 10-minute code; the main sync key never enters the helper. Pairing a new helper invalidates the previous helper's credential. The token is stored in a device-only Keychain item and has no access to app sync, logs or backups.

Health permissions request workout records and heart rate, read-only. The privacy screen explains the fields and destination before access. Initial history is 30 days. New/deleted workout records use anchored queries; a seven-day refresh includes late-arriving heart-rate summaries. An anchor is saved only after all fragments have been acknowledged, so interrupted uploads retry safely. Stable HealthKit UUIDs prevent repeated imports from creating extra records. Deletions are tombstones and stale uploads never revive them.

The helper starts observers during launch, attempts workout background delivery immediately and heart-rate background delivery hourly, and checks whenever it becomes active. iOS controls timing. Locked Health data, denied permissions, no network, force quitting, or expired signing may delay/stop checks. The UI never claims read permission from an empty result; the owner can review access in Health. **Sync now** provides a foreground retry. There is no guaranteed instant delivery.

## What appears in Strength Ledger

History shows session type, recorded local time/date/time zone, duration, source and available average/peak heart rate. Workouts from other apps in Health retain their source. Missing quantities remain missing. These summaries do **not** create lifting sets, change targets/completion, or add to existing manual cardio totals. Matching Watch sessions to manual entries is a separate future change; this version avoids double-counting by keeping the two views distinct.

New records live in the existing synced `settings` table using `watch-workout:<uuid>`, so older clients can carry them without a schema upgrade. Existing logs are untouched. Settings shows the last successful helper check; that means a successful query/upload, not proof that all permissions were granted or that new workouts exist.

## Data and controls

Only the versioned summary whitelist in `src/watch.ts` is accepted. Raw heart-rate samples, routes and medical records are never sent. HTTPS requests use a fixed origin and reject redirects. Summaries are stored in the owner's Cloudflare-backed Strength Ledger database and existing backups; this is not end-to-end encrypted storage. The helper has no analytics/advertising SDK. The in-app privacy screen covers permissions, storage and retention.

Disconnect locally to remove the device's token. Disconnect in web Settings to revoke the server token and waiting codes. Neither action removes imported history. Deleting a Health workout removes its active summary on a successful later sync; change history and existing backups may keep older copies for up to 90 days. Never commit real Health samples, device identifiers, signing credentials, exports or logs to this public repository. All fixtures are synthetic.

## Verification

`swift test` in this directory runs dependency-free contract/retry tests on a Mac. The iOS project builds with Xcode and an iOS 17+ SDK target. CI runs core tests and an unsigned simulator build; existing web/Worker tests cover pairing, credential scope, validation, duplicates, deletions, dates and display. Before claiming automatic sync works for the owner, test permissions, a real saved Watch session, foreground catch-up, and background delivery on their iPhone.

## Sleep update

Existing connections and workout anchors stay compatible. Tap **Allow or review Health access** in the updated helper and choose read access for Sleep. Sleep records have a separate anchored-query checkpoint, observer and hourly background delivery. The existing upload-only credential also accepts validated `/api/watch/sleep` batches. Initial history follows the original 30-day start; category intervals carry their Health UUID, time zone, source, Watch device flag and stage. Raw sensor signals and raw heart-rate readings remain excluded. The privacy screen and Health purpose string disclose sleep access and storage.

Sleep deletions sync as tombstones; denied or empty reads never delete history or prove permission. The website selects one source per local noon-to-noon sleep window, prefers staged Watch records and excludes in-bed/wake time. It reconciles overlaps before calculating sleep duration. Stages are estimates; sleep and optional energy/soreness/effort check-ins never alter planned-set completion. This is context, not a recovery diagnosis.

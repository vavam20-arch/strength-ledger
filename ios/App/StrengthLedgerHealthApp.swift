import SwiftUI
import UIKit

@MainActor
final class AppDelegate: NSObject, UIApplicationDelegate {
    let model = HealthSyncModel(demo: ProcessInfo.processInfo.arguments.contains("--demo"))
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        // The model reinstalls observer queries during launch, including a background launch.
        model.startObservers()
        return true
    }
}

@main
struct StrengthLedgerHealthApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @Environment(\.scenePhase) private var scenePhase
    var body: some Scene {
        WindowGroup {
            HelperView(model: delegate.model)
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active { Task { await delegate.model.becameActive() } }
                }
        }
    }
}

@MainActor
final class HelperUIState: ObservableObject {
    @Published var code = ""
    @Published var showPrivacy = false
    @Published var confirmDisconnect = false
}

struct HelperView: View {
    @ObservedObject var model: HealthSyncModel
    @StateObject private var ui = HelperUIState()

    var body: some View {
        NavigationStack {
            List {
                Section {
                    VStack(alignment: .leading, spacing: 12) {
                        Label("Strength Ledger", systemImage: "dumbbell.fill").font(.headline)
                        Text("Your Watch sessions,\nin your training log.")
                            .font(.system(.title, design: .default, weight: .bold)).fixedSize(horizontal: false, vertical: true)
                        Text("Keep recording cardio and lifting on your Watch. This helper brings saved workout summaries into Strength Ledger.")
                            .foregroundStyle(.secondary)
                    }.padding(.vertical, 8)
                }
                Section("Connection") {
                    LabeledContent("This iPhone") {
                        Text(model.connected ? "Connected" : "Not connected")
                            .foregroundStyle(model.connected ? Color.green : Color.secondary)
                    }
                    if model.connected {
                        LabeledContent("Last successful check") {
                            if let date = model.lastSyncAt { Text(date, format: .dateTime.month(.abbreviated).day().hour().minute()) }
                            else { Text("Not yet").foregroundStyle(.secondary) }
                        }
                        Text(model.message).font(.subheadline).foregroundStyle(.secondary).accessibilityIdentifier("sync-message")
                        Button { Task { await model.syncNow() } } label: {
                            HStack { Label("Sync now", systemImage: "arrow.triangle.2.circlepath"); Spacer(); if model.busy { ProgressView() } }
                        }.disabled(model.busy || model.demo).accessibilityIdentifier("sync-now")
                        Button("Allow or review Health access") { Task { await model.allowHealth() } }.disabled(model.busy || model.demo)
                        Text(model.backgroundEnabled ? "Background updates are enabled. iOS may delay them; opening this helper checks again." : "Opening this helper checks for workouts. Background availability will be checked after Health access is requested.")
                            .font(.footnote).foregroundStyle(.secondary)
                    } else {
                        Text("In Strength Ledger, open Settings → Apple Health and create a connection code. Paste it below.").font(.subheadline).foregroundStyle(.secondary)
                        SecureField("Connection code", text: $ui.code).textContentType(.oneTimeCode).textInputAutocapitalization(.characters).autocorrectionDisabled()
                            .accessibilityIdentifier("connection-code")
                        Button { Task { await model.connect(code: ui.code); if model.connected { ui.code = "" } } } label: {
                            HStack { Text("Connect iPhone"); Spacer(); if model.busy { ProgressView() } }
                        }.disabled(model.busy || ui.code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        Text(model.message).font(.footnote).foregroundStyle(.secondary)
                    }
                }
                Section("Sleep sync") {
                    Text(model.sleepRequested ? model.sleepMessage : "Sleep is not connected yet. Use Allow or review Health access above, then choose read access for Sleep.").font(.subheadline).foregroundStyle(.secondary)
                    Text("Sleep uses its own safe-retry checkpoint. In-bed time is not counted as time asleep. Nightly totals and source details appear in Strength Ledger.").font(.footnote).foregroundStyle(.secondary)
                }
                Section {
                    ForEach(model.recent) { workout in
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(alignment: .firstTextBaseline) {
                                Label(workout.activity, systemImage: workout.category == "strength" ? "dumbbell" : "heart")
                                    .font(.headline)
                                Spacer()
                                Text("\(Int((workout.durationSec / 60).rounded())) min").monospacedDigit().font(.headline)
                            }
                            Text("\(workout.localDate), \(workout.sourceName)").font(.caption).foregroundStyle(.secondary)
                            if let avg = workout.avgHeartRate {
                                Text("Average \(Int(avg.rounded())) bpm\(workout.maxHeartRate.map { ", peak \(Int($0.rounded())) bpm" } ?? "")")
                                    .font(.subheadline).foregroundStyle(.secondary)
                            } else { Text("Heart-rate summary unavailable").font(.subheadline).foregroundStyle(.secondary) }
                        }.padding(.vertical, 5)
                    }
                    if model.recent.isEmpty { Text("Recent summaries will appear after a successful sync. Older imported sessions are available in Strength Ledger History.").foregroundStyle(.secondary) }
                } header: { Text(model.demo ? "Sample sessions" : "Recent sessions") } footer: {
                    Text("Watch time does not mark planned sets complete. Workout summaries are kept separate from manual cardio totals to avoid counting the same session twice.")
                }
                Section {
                    Link(destination: LedgerAPI.origin) { Label("Open Strength Ledger", systemImage: "arrow.up.right.square") }
                    Button("Privacy and data") { ui.showPrivacy = true }
                    if model.connected { Button("Disconnect this iPhone", role: .destructive) { ui.confirmDisconnect = true }.disabled(model.busy || model.demo) }
                }
                if model.demo { Section { Text("Preview only. All workouts shown are synthetic; this mode never reads or uploads Health data.").font(.footnote) } }
            }
            .navigationTitle("Health helper").navigationBarTitleDisplayMode(.inline)
            .sheet(isPresented: $ui.showPrivacy) { PrivacyView() }
            .confirmationDialog("Disconnect this iPhone?", isPresented: $ui.confirmDisconnect, titleVisibility: .visible) {
                Button("Disconnect", role: .destructive) { model.disconnectLocally() }
            } message: { Text("This removes the local connection. Saved workout summaries stay in Strength Ledger. You can also revoke the server connection in Strength Ledger Settings.") }
        }
    }
}

struct PrivacyView: View {
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            List {
                Section("What is read") { Text("Only workout records, heart-rate information and sleep records you allow in Apple Health. We request read access, with no permission to write to Health. Initial sync covers the previous 30 days, followed by new sessions and deletions.") }
                Section("What is sent") { Text("Workout type, start/end time, local date and time zone, duration, source, and available distance, energy and average/peak heart rate. Sleep sync also sends sleep-category intervals (asleep, sleep stages, awake or in bed), their times and sources, so duplicate sources can be reconciled. Raw sensor signals, routes, raw heart-rate samples and medical records are not uploaded.") }
                Section("Where it goes") { Text("Summaries are sent over HTTPS to strength-ledger.vavam20.workers.dev, your Strength Ledger server hosted on Cloudflare. They sync to devices holding your existing app sync key and are included in that app’s backups. This is not end-to-end encrypted storage. There is no advertising or analytics SDK in this helper.") }
                Section("Your controls") { Text("You can change Health permissions in iPhone Settings or the Health app. Disconnecting stops this helper; revoking in Strength Ledger Settings invalidates its server connection. Deleting a workout or sleep record in Health removes its active synced record on a later successful sync; existing backups and server change history may retain earlier copies for up to 90 days. Disconnecting alone keeps imported history.") }
                Section("Timing and accuracy") { Text("This imports saved workouts, not a live heart-rate feed. iOS can delay background updates or block Health reads while locked. Missing data stays unavailable. Heart-rate summaries and Watch energy estimates do not determine your lifting targets.") }
            }.navigationTitle("Privacy and data").toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }
}

struct HelperView_Previews: PreviewProvider {
    static var previews: some View { HelperView(model: HealthSyncModel(demo: true)) }
}

import Foundation
import HealthKit
import Combine

@MainActor
final class HealthSyncModel: ObservableObject {
    @Published private(set) var connected = false
    @Published private(set) var busy = false
    @Published private(set) var message = "Connect this iPhone to bring workout summaries into Strength Ledger."
    @Published private(set) var lastSyncAt: Date?
    @Published private(set) var recent: [WatchWorkout] = []
    @Published private(set) var backgroundEnabled = false
    @Published private(set) var sleepRequested = false
    @Published private(set) var sleepMessage = "Sleep is not connected yet. Allow Health access to include sleep."
    let demo: Bool
    private let health = HKHealthStore()
    private let api = LedgerAPI()
    private var state: ConnectionState?
    private var observers: [HKObserverQuery] = []
    private var observedTypes: Set<String> = []
    private var running: Task<Void, Never>?
    private var again = false

    init(demo: Bool = false) {
        self.demo = demo
        if demo {
            connected = true; lastSyncAt = Date(); message = "Preview with sample workouts. No Health data is read or uploaded."
            recent = [WatchWorkout(id: "00000000-0000-4000-8000-000000000001", activity: "Stair climber", category: "cardio", startTime: "2026-11-02T15:00:00.000Z", endTime: "2026-11-02T15:25:00.000Z", localDate: "2026-11-02", timeZone: "America/New_York", durationSec: 1500, sourceName: "Sample Watch", sourceBundleId: "example.watch", avgHeartRate: 138, maxHeartRate: 157), WatchWorkout(id: "00000000-0000-4000-8000-000000000002", activity: "Strength training", category: "strength", startTime: "2026-11-02T15:30:00.000Z", endTime: "2026-11-02T16:20:00.000Z", localDate: "2026-11-02", timeZone: "America/New_York", durationSec: 3000, sourceName: "Sample Watch", sourceBundleId: "example.watch", avgHeartRate: 112, maxHeartRate: 143)]
            return
        }
        do {
            state = try ConnectionStore.load(); connected = state != nil; lastSyncAt = state?.lastSyncAt; sleepRequested = state?.sleepRequested == true
            if connected { message = "Connected. Opening the helper checks for saved workouts."; startObservers() }
        } catch { message = ConnectionError.keychain.localizedDescription }
    }

    func connect(code: String) async {
        guard !busy, !demo else { return }
        busy = true
        do {
            let token = try await api.pair(code: code.trimmingCharacters(in: .whitespacesAndNewlines))
            let start = Calendar.current.date(byAdding: .day, value: -30, to: Date())!
            let next = ConnectionState(token: token, historyStart: start, anchor: nil, lastSyncAt: nil)
            try ConnectionStore.save(next); state = next; connected = true
            message = "Connected. Allow Health access to start syncing the last 30 days and new workouts."
        } catch { show(error) }
        busy = false
    }

    func allowHealth() async {
        guard !demo, connected, !busy else { return }
        guard HKHealthStore.isHealthDataAvailable() else { message = ConnectionError.unavailable.localizedDescription; return }
        busy = true
        do {
            let types: Set<HKObjectType> = [HKObjectType.workoutType(), HKQuantityType(.heartRate), HKCategoryType(.sleepAnalysis)]
            try await health.requestAuthorization(toShare: [], read: types)
            if var next = state { next.anchor = nil; next.sleepAnchor = nil; next.sleepRequested = true; try ConnectionStore.save(next); state = next; sleepRequested = true }
            // HealthKit deliberately does not reveal whether read permission was denied.
            // An empty query is reported as no readable workouts, never as confirmed permission.
            startObservers()
            await enableBackground()
            busy = false
            await syncNow()
        } catch { busy = false; show(error) }
    }

    func startObservers() {
        guard connected, !demo, HKHealthStore.isHealthDataAvailable() else { return }
        var types: [HKSampleType] = [HKObjectType.workoutType(), HKQuantityType(.heartRate)]
        if state?.sleepRequested == true { types.append(HKCategoryType(.sleepAnalysis)) }
        for type in types where !observedTypes.contains(type.identifier) {
            observedTypes.insert(type.identifier)
            let query = HKObserverQuery(sampleType: type, predicate: nil) { [weak self] _, completion, error in
                Task { @MainActor in
                    guard let self else { completion(); return }
                    if let error { self.show(error); completion(); return }
                    await self.syncNow()
                    completion()
                }
            }
            observers.append(query); health.execute(query)
        }
    }

    private func enableBackground() async {
        do {
            try await health.enableBackgroundDelivery(for: HKObjectType.workoutType(), frequency: .immediate)
            try await health.enableBackgroundDelivery(for: HKQuantityType(.heartRate), frequency: .hourly)
            if state?.sleepRequested == true { try await health.enableBackgroundDelivery(for: HKCategoryType(.sleepAnalysis), frequency: .hourly) }
            backgroundEnabled = true
        } catch {
            backgroundEnabled = false
            // Foreground syncing remains available if the signing profile lacks background delivery.
        }
    }

    func becameActive() async {
        guard connected, !demo else { return }
        startObservers(); await enableBackground(); await syncNow()
    }

    func syncNow() async {
        guard connected, state != nil, !demo else { return }
        if let running { again = true; await running.value; return }
        let task = Task { @MainActor [weak self] in
            guard let self else { return }
            self.busy = true
            defer { self.busy = false }
            do {
                repeat {
                    self.again = false
                    try await self.drainChanges()
                    // Late heart-rate samples may arrive after the workout itself was saved.
                    // Refresh a short recent window as well as following the workout anchor.
                    try await self.refreshRecent()
                    if self.state?.sleepRequested == true { try await self.drainSleep() }
                } while self.again
                if var next = self.state {
                    next.lastSyncAt = Date(); try ConnectionStore.save(next); self.state = next; self.lastSyncAt = next.lastSyncAt
                }
                self.message = self.recent.isEmpty ? "No readable recent workouts. Check Health permissions if you expected sessions. Your saved history is unchanged." : "Workout summaries are up to date. Background delivery can be delayed; Sync now is always available."
            } catch { self.show(error) }
        }
        running = task; await task.value; running = nil
    }

    private func drainChanges() async throws {
        guard let state else { return }
        var anchor = try state.anchor.flatMap { try NSKeyedUnarchiver.unarchivedObject(ofClass: HKQueryAnchor.self, from: $0) }
        while true {
            let page = try await queryPage(anchor: anchor, start: state.historyStart)
            let summaries = try await summaries(page.workouts)
            let checkpoint = try page.anchor.map { try NSKeyedArchiver.archivedData(withRootObject: $0, requiringSecureCoding: true) }
            try await SyncDelivery.deliverPage(upserts: summaries, deletedIds: page.deleted.map { $0.uuid.uuidString }, upload: { try await self.api.upload($0, token: state.token) }, commit: {
                guard var next = self.state else { throw ConnectionError.reconnect }
                next.anchor = checkpoint; try ConnectionStore.save(next); self.state = next
            })
            anchor = page.anchor
            if page.workouts.count + page.deleted.count < 25 { break }
            guard anchor != nil else { throw ConnectionError.acknowledgement }
        }
    }

    private func refreshRecent() async throws {
        guard let state else { return }
        let start = max(state.historyStart, Date().addingTimeInterval(-7 * 86400))
        let rows: [HKWorkout] = try await withCheckedThrowingContinuation { continuation in
            let query = HKSampleQuery(sampleType: HKObjectType.workoutType(), predicate: HKQuery.predicateForSamples(withStart: start, end: nil, options: .strictStartDate), limit: HKObjectQueryNoLimit, sortDescriptors: [NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)]) { _, samples, error in
                if let error { continuation.resume(throwing: error) } else { continuation.resume(returning: samples as? [HKWorkout] ?? []) }
            }
            health.execute(query)
        }
        let rowsWithSummaries = try await summaries(rows)
        for index in stride(from: 0, to: rowsWithSummaries.count, by: 25) {
            let batch = WatchBatch(upserts: Array(rowsWithSummaries[index..<min(index + 25, rowsWithSummaries.count)]), deletedIds: [])
            try await SyncDelivery.deliver(batch, upload: { try await self.api.upload($0, token: state.token) }, commit: {})
        }
        recent = Array(rowsWithSummaries.suffix(10).reversed())
        // A heartbeat records that a successful empty check happened, without claiming any Health permission.
        if rowsWithSummaries.isEmpty {
            let ack = try await api.upload(WatchBatch(upserts: [], deletedIds: []), token: state.token)
            guard ack.ok && ack.received == 0 else { throw ConnectionError.acknowledgement }
        }
    }

    private struct Page { let workouts: [HKWorkout]; let deleted: [HKDeletedObject]; let anchor: HKQueryAnchor? }
    private func queryPage(anchor: HKQueryAnchor?, start: Date) async throws -> Page {
        try await withCheckedThrowingContinuation { continuation in
            let query = HKAnchoredObjectQuery(type: HKObjectType.workoutType(), predicate: HKQuery.predicateForSamples(withStart: start, end: nil, options: .strictStartDate), anchor: anchor, limit: 25) { _, samples, deleted, anchor, error in
                if let error { continuation.resume(throwing: error) }
                else { continuation.resume(returning: Page(workouts: samples as? [HKWorkout] ?? [], deleted: deleted ?? [], anchor: anchor)) }
            }
            health.execute(query)
        }
    }

    private func summaries(_ rows: [HKWorkout]) async throws -> [WatchWorkout] {
        var result: [WatchWorkout] = []
        for workout in rows {
            let hrType = HKQuantityType(.heartRate)
            var stats = workout.statistics(for: hrType)
            if stats == nil {
                stats = try await withCheckedThrowingContinuation { continuation in
                    let query = HKStatisticsQuery(quantityType: hrType, quantitySamplePredicate: HKQuery.predicateForObjects(from: workout), options: [.discreteAverage, .discreteMax]) { _, stats, error in
                        if let error { continuation.resume(throwing: error) } else { continuation.resume(returning: stats) }
                    }
                    health.execute(query)
                }
            }
            let unit = HKUnit.count().unitDivided(by: .minute())
            let zone = (workout.metadata?[HKMetadataKeyTimeZone] as? String).flatMap(TimeZone.init(identifier:)) ?? .current
            let date = DateFormatter(); date.locale = Locale(identifier: "en_US_POSIX"); date.calendar = Calendar(identifier: .gregorian); date.timeZone = zone; date.dateFormat = "yyyy-MM-dd"
            let iso = ISO8601DateFormatter(); iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            let activity = Self.activity(workout)
            result.append(WatchWorkout(id: workout.uuid.uuidString, activity: activity.name, category: activity.category,
                startTime: iso.string(from: workout.startDate), endTime: iso.string(from: workout.endDate), localDate: date.string(from: workout.startDate), timeZone: zone.identifier,
                durationSec: workout.duration, sourceName: String(workout.sourceRevision.source.name.prefix(120)), sourceBundleId: String(workout.sourceRevision.source.bundleIdentifier.prefix(150)),
                distanceM: workout.totalDistance?.doubleValue(for: .meter()),
                activeEnergyKcal: workout.statistics(for: HKQuantityType(.activeEnergyBurned))?.sumQuantity()?.doubleValue(for: .kilocalorie()),
                avgHeartRate: stats?.averageQuantity()?.doubleValue(for: unit), maxHeartRate: stats?.maximumQuantity()?.doubleValue(for: unit)))
        }
        return result
    }

    private struct SleepPage { let samples: [HKCategorySample]; let deleted: [HKDeletedObject]; let anchor: HKQueryAnchor? }
    private func drainSleep() async throws {
        guard let saved = state else { return }
        var anchor = try saved.sleepAnchor.flatMap { try NSKeyedUnarchiver.unarchivedObject(ofClass: HKQueryAnchor.self, from: $0) }
        var received = 0
        while true {
            let page: SleepPage = try await withCheckedThrowingContinuation { continuation in
                let query = HKAnchoredObjectQuery(type: HKCategoryType(.sleepAnalysis), predicate: HKQuery.predicateForSamples(withStart: saved.historyStart, end: nil, options: .strictStartDate), anchor: anchor, limit: 25) { _, samples, deleted, next, error in
                    if let error { continuation.resume(throwing: error) }
                    else { continuation.resume(returning: SleepPage(samples: samples as? [HKCategorySample] ?? [], deleted: deleted ?? [], anchor: next)) }
                }
                health.execute(query)
            }
            let rows = page.samples.compactMap(Self.sleepInterval)
            let checkpoint = try page.anchor.map { try NSKeyedArchiver.archivedData(withRootObject: $0, requiringSecureCoding: true) }
            try await SleepDelivery.deliverPage(upserts: rows, deletedIds: page.deleted.map { $0.uuid.uuidString }, upload: { try await self.api.uploadSleep($0, token: saved.token) }, commit: {
                guard var next = self.state else { throw ConnectionError.reconnect }
                next.sleepAnchor = checkpoint; try ConnectionStore.save(next); self.state = next
            })
            received += rows.count; anchor = page.anchor
            if page.samples.count + page.deleted.count < 25 { break }
            guard anchor != nil else { throw ConnectionError.acknowledgement }
        }
        // A successful empty query never proves that sleep read access was granted.
        let ack = try await api.uploadSleep(SleepBatch(upserts: [], deletedIds: []), token: saved.token)
        guard ack.ok && ack.received == 0 else { throw ConnectionError.acknowledgement }
        sleepMessage = received > 0 ? "Sleep changes synced. Open Strength Ledger for nightly totals and sources." : "Sleep check completed. If nights are missing, review sleep permission in Health. Earlier synced nights stay saved."
    }
    private static func sleepInterval(_ sample: HKCategorySample) -> WatchSleepInterval? {
        let stage: String
        switch sample.value {
        case HKCategoryValueSleepAnalysis.inBed.rawValue: stage = "inBed"
        case HKCategoryValueSleepAnalysis.awake.rawValue: stage = "awake"
        case HKCategoryValueSleepAnalysis.asleepUnspecified.rawValue: stage = "asleep"
        case HKCategoryValueSleepAnalysis.asleepCore.rawValue: stage = "core"
        case HKCategoryValueSleepAnalysis.asleepDeep.rawValue: stage = "deep"
        case HKCategoryValueSleepAnalysis.asleepREM.rawValue: stage = "rem"
        default: return nil
        }
        guard sample.endDate > sample.startDate, sample.endDate.timeIntervalSince(sample.startDate) <= 36 * 3600 else { return nil }
        let iso = ISO8601DateFormatter(); iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let zone = (sample.metadata?[HKMetadataKeyTimeZone] as? String).flatMap(TimeZone.init(identifier:)) ?? .current
        return WatchSleepInterval(id: sample.uuid.uuidString, startTime: iso.string(from: sample.startDate), endTime: iso.string(from: sample.endDate), timeZone: zone.identifier, sourceName: String(sample.sourceRevision.source.name.prefix(120)), sourceBundleId: String(sample.sourceRevision.source.bundleIdentifier.prefix(150)), isWatch: sample.device?.model?.localizedCaseInsensitiveContains("watch") == true, stage: stage)
    }

    private static func activity(_ workout: HKWorkout) -> (name: String, category: String) {
        switch workout.workoutActivityType {
        case .walking: return (workout.metadata?[HKMetadataKeyIndoorWorkout] as? Bool == true ? "Indoor walk" : "Walk", "cardio")
        case .running: return ("Run", "cardio")
        case .stairClimbing: return ("Stair climber", "cardio")
        case .stairs: return ("Stairs", "cardio")
        case .cycling: return ("Bike", "cardio")
        case .elliptical: return ("Elliptical", "cardio")
        case .rowing: return ("Rowing", "cardio")
        case .traditionalStrengthTraining, .functionalStrengthTraining: return ("Strength training", "strength")
        default: return ("Other workout", "other")
        }
    }

    func disconnectLocally() {
        guard !busy, !demo else { return }
        do {
            for query in observers { health.stop(query) }; observers = []; observedTypes = []
            health.disableAllBackgroundDelivery { _, _ in }
            try ConnectionStore.clear(); state = nil; connected = false; sleepRequested = false; recent = []; lastSyncAt = nil; backgroundEnabled = false
            message = "This iPhone is disconnected. Saved Strength Ledger history is kept. Revoke the connection in Strength Ledger Settings to invalidate its server credential."
        } catch { show(error) }
    }
    private func show(_ error: Error) {
        if let error = error as? ConnectionError { message = error.localizedDescription }
        else if error is URLError { message = "Connection unavailable. Your place is saved. Try Sync now when online." }
        else if error is SyncContractError { message = ConnectionError.acknowledgement.localizedDescription }
        else { message = "Could not complete Health sync. Unlock your iPhone, check Health permissions, and try again. Your place is saved." }
    }
}

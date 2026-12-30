import Foundation

// Only session summaries cross this boundary. Never send routes or raw samples.
public struct WatchWorkout: Codable, Equatable, Sendable, Identifiable {
    public let id: String
    public let activity: String
    public let category: String
    public let startTime: String
    public let endTime: String
    public let localDate: String
    public let timeZone: String
    public let durationSec: Double
    public let sourceName: String
    public let sourceBundleId: String
    public let distanceM: Double?
    public let activeEnergyKcal: Double?
    public let avgHeartRate: Double?
    public let maxHeartRate: Double?

    public init(id: String, activity: String, category: String, startTime: String, endTime: String, localDate: String, timeZone: String, durationSec: Double, sourceName: String, sourceBundleId: String, distanceM: Double? = nil, activeEnergyKcal: Double? = nil, avgHeartRate: Double? = nil, maxHeartRate: Double? = nil) {
        self.id = id.lowercased(); self.activity = activity; self.category = category
        self.startTime = startTime; self.endTime = endTime; self.localDate = localDate; self.timeZone = timeZone
        self.durationSec = durationSec; self.sourceName = sourceName; self.sourceBundleId = sourceBundleId
        self.distanceM = distanceM; self.activeEnergyKcal = activeEnergyKcal
        self.avgHeartRate = avgHeartRate; self.maxHeartRate = maxHeartRate
    }
}

public struct WatchBatch: Encodable, Sendable {
    public let version = 1
    public let upserts: [WatchWorkout]
    public let deletedIds: [String]
    public init(upserts: [WatchWorkout], deletedIds: [String]) {
        self.upserts = upserts; self.deletedIds = deletedIds.map { $0.lowercased() }
    }
    public var count: Int { upserts.count + deletedIds.count }
}

public struct UploadAcknowledgement: Decodable, Sendable {
    public let ok: Bool
    public let received: Int
    public init(ok: Bool, received: Int) { self.ok = ok; self.received = received }
}

public enum SyncContractError: Error, Equatable { case oversizedPage, incompleteAcknowledgement }

public enum SyncDelivery {
    /// HealthKit can include deletions in addition to its sample limit. Split the full change page,
    /// and checkpoint only after every fragment succeeds. Retries may repeat acknowledged fragments.
    public static func deliverPage(upserts: [WatchWorkout], deletedIds: [String], upload: (WatchBatch) async throws -> UploadAcknowledgement, commit: () throws -> Void) async throws {
        for start in stride(from: 0, to: upserts.count, by: 25) {
            try await deliver(WatchBatch(upserts: Array(upserts[start..<min(start + 25, upserts.count)]), deletedIds: []), upload: upload, commit: {})
        }
        for start in stride(from: 0, to: deletedIds.count, by: 25) {
            try await deliver(WatchBatch(upserts: [], deletedIds: Array(deletedIds[start..<min(start + 25, deletedIds.count)])), upload: upload, commit: {})
        }
        try commit()
    }
    /// The caller persists its HealthKit anchor only after the server acknowledged the entire page.
    /// A network failure or partial acknowledgement leaves the page available for a safe retry.
    public static func deliver(_ batch: WatchBatch, upload: (WatchBatch) async throws -> UploadAcknowledgement, commit: () throws -> Void) async throws {
        guard batch.count <= 25 else { throw SyncContractError.oversizedPage }
        if batch.count > 0 {
            let ack = try await upload(batch)
            guard ack.ok && ack.received == batch.count else { throw SyncContractError.incompleteAcknowledgement }
        }
        try commit()
    }
}


public struct WatchSleepInterval: Codable, Equatable, Sendable, Identifiable {
    public let id: String
    public let startTime: String
    public let endTime: String
    public let timeZone: String
    public let sourceName: String
    public let sourceBundleId: String
    public let isWatch: Bool
    public let stage: String
    public init(id: String, startTime: String, endTime: String, timeZone: String, sourceName: String, sourceBundleId: String, isWatch: Bool, stage: String) {
        self.id = id.lowercased(); self.startTime = startTime; self.endTime = endTime
        self.timeZone = timeZone; self.sourceName = sourceName; self.sourceBundleId = sourceBundleId
        self.isWatch = isWatch; self.stage = stage
    }
}
public struct SleepBatch: Encodable, Sendable {
    public let version = 1
    public let upserts: [WatchSleepInterval]
    public let deletedIds: [String]
    public init(upserts: [WatchSleepInterval], deletedIds: [String]) {
        self.upserts = upserts; self.deletedIds = deletedIds.map { $0.lowercased() }
    }
    public var count: Int { upserts.count + deletedIds.count }
}
public enum SleepDelivery {
    public static func deliverPage(upserts: [WatchSleepInterval], deletedIds: [String], upload: (SleepBatch) async throws -> UploadAcknowledgement, commit: () throws -> Void) async throws {
        var batches: [SleepBatch] = []
        for start in stride(from: 0, to: upserts.count, by: 25) {
            batches.append(SleepBatch(upserts: Array(upserts[start..<min(start + 25, upserts.count)]), deletedIds: []))
        }
        for start in stride(from: 0, to: deletedIds.count, by: 25) {
            batches.append(SleepBatch(upserts: [], deletedIds: Array(deletedIds[start..<min(start + 25, deletedIds.count)])))
        }
        for batch in batches {
            let ack = try await upload(batch)
            guard ack.ok && ack.received == batch.count else { throw SyncContractError.incompleteAcknowledgement }
        }
        try commit()
    }
}

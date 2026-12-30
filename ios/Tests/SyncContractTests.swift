import XCTest
@testable import LedgerHealthCore

final class SyncContractTests: XCTestCase {
    let sample = WatchWorkout(id: "00000000-0000-4000-8000-000000000001", activity: "Stair climber", category: "cardio", startTime: "2026-11-02T15:00:00.000Z", endTime: "2026-11-02T15:25:00.000Z", localDate: "2026-11-02", timeZone: "America/New_York", durationSec: 1500, sourceName: "Test Watch", sourceBundleId: "test.watch")

    func testWireFormatDoesNotInventMissingHeartRate() throws {
        let data = try JSONEncoder().encode(WatchBatch(upserts: [sample], deletedIds: []))
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(body["version"] as? Int, 1)
        let workout = try XCTUnwrap((body["upserts"] as? [[String: Any]])?.first)
        XCTAssertNil(workout["avgHeartRate"])
        XCTAssertEqual(workout["durationSec"] as? Double, 1500)
        XCTAssertNil(workout["route"])
    }
    func testSuccessfulDeliveryCommitsOnce() async throws {
        var committed = 0
        try await SyncDelivery.deliver(WatchBatch(upserts: [sample], deletedIds: []), upload: { batch in UploadAcknowledgement(ok: true, received: batch.count) }, commit: { committed += 1 })
        XCTAssertEqual(committed, 1)
    }
    func testNetworkFailureKeepsAnchorForRetry() async {
        var committed = false
        do {
            try await SyncDelivery.deliver(WatchBatch(upserts: [sample], deletedIds: []), upload: { _ in throw URLError(.notConnectedToInternet) }, commit: { committed = true })
            XCTFail("Expected failure")
        } catch { XCTAssertFalse(committed) }
    }
    func testPartialAcknowledgementKeepsAnchorForRetry() async {
        var committed = false
        do {
            try await SyncDelivery.deliver(WatchBatch(upserts: [sample], deletedIds: []), upload: { _ in UploadAcknowledgement(ok: true, received: 0) }, commit: { committed = true })
            XCTFail("Expected failure")
        } catch { XCTAssertEqual(error as? SyncContractError, .incompleteAcknowledgement); XCTAssertFalse(committed) }
    }
    func testDeletionPageAndEmptyPageCommit() async throws {
        var uploads = 0, commits = 0
        try await SyncDelivery.deliver(WatchBatch(upserts: [], deletedIds: [sample.id]), upload: { batch in uploads += 1; return UploadAcknowledgement(ok: true, received: batch.count) }, commit: { commits += 1 })
        try await SyncDelivery.deliver(WatchBatch(upserts: [], deletedIds: []), upload: { _ in uploads += 1; return UploadAcknowledgement(ok: true, received: 0) }, commit: { commits += 1 })
        XCTAssertEqual(uploads, 1); XCTAssertEqual(commits, 2)
    }
    func testOversizedPageDoesNotUploadOrCommit() async {
        var uploads = 0, commits = 0
        do {
            try await SyncDelivery.deliver(WatchBatch(upserts: Array(repeating: sample, count: 26), deletedIds: []), upload: { batch in uploads += 1; return UploadAcknowledgement(ok: true, received: batch.count) }, commit: { commits += 1 })
            XCTFail("Expected failure")
        } catch { XCTAssertEqual(error as? SyncContractError, .oversizedPage); XCTAssertEqual(uploads, 0); XCTAssertEqual(commits, 0) }
    }
    func testMixedHealthKitPageDoesNotCheckpointAfterPartialUpload() async {
        var uploads = 0, committed = false
        do {
            try await SyncDelivery.deliverPage(upserts: Array(repeating: sample, count: 25), deletedIds: [sample.id], upload: { batch in
                uploads += 1
                if uploads == 2 { throw URLError(.timedOut) }
                return UploadAcknowledgement(ok: true, received: batch.count)
            }, commit: { committed = true })
            XCTFail("Expected failure")
        } catch { XCTAssertEqual(uploads, 2); XCTAssertFalse(committed) }
    }

    func testSleepPartialPageRetainsCheckpointAndUsesBoundedBatches() async {
        let row = WatchSleepInterval(id: sample.id, startTime: sample.startTime, endTime: sample.endTime, timeZone: "America/New_York", sourceName: "Test Watch", sourceBundleId: "test.watch", isWatch: true, stage: "core")
        var uploads = 0, committed = false
        do {
            try await SleepDelivery.deliverPage(upserts: Array(repeating: row, count: 26), deletedIds: [row.id], upload: { batch in
                XCTAssertLessThanOrEqual(batch.count, 25); uploads += 1
                if uploads == 3 { throw URLError(.timedOut) }
                return UploadAcknowledgement(ok: true, received: batch.count)
            }, commit: { committed = true })
            XCTFail("Expected retryable failure")
        } catch { XCTAssertEqual(uploads, 3); XCTAssertFalse(committed) }
    }
    func testSleepWireFormatIncludesOnlyCategoryIntervals() throws {
        let row = WatchSleepInterval(id: sample.id, startTime: sample.startTime, endTime: sample.endTime, timeZone: "America/New_York", sourceName: "Test Watch", sourceBundleId: "test.watch", isWatch: true, stage: "rem")
        let data = try JSONEncoder().encode(SleepBatch(upserts: [row], deletedIds: []))
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(body["version"] as? Int, 1)
        let sleep = try XCTUnwrap((body["upserts"] as? [[String: Any]])?.first)
        XCTAssertEqual(sleep["stage"] as? String, "rem"); XCTAssertNil(sleep["heartRate"])
    }
}

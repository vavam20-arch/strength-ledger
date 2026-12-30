import Foundation
import Security

struct ConnectionState: Codable {
    var token: String
    var historyStart: Date
    var anchor: Data?
    var lastSyncAt: Date?
    var sleepAnchor: Data?
    var sleepRequested: Bool?
}

enum ConnectionStore {
    private static let service = "dev.strengthledger.health.connection"
    private static let account = "companion"
    private static var query: [String: Any] { [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account] }

    static func load() throws -> ConnectionState? {
        var q = query; q[kSecReturnData as String] = true; q[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data else { throw ConnectionError.keychain }
        return try JSONDecoder().decode(ConnectionState.self, from: data)
    }

    static func save(_ state: ConnectionState) throws {
        let data = try JSONEncoder().encode(state)
        let attributes: [String: Any] = [kSecValueData as String: data, kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        let status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            var add = query; attributes.forEach { add[$0.key] = $0.value }
            guard SecItemAdd(add as CFDictionary, nil) == errSecSuccess else { throw ConnectionError.keychain }
        } else if status != errSecSuccess { throw ConnectionError.keychain }
    }
    static func clear() throws {
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw ConnectionError.keychain }
    }
}

enum ConnectionError: LocalizedError {
    case keychain, reconnect, invalidCode, unavailable, server, permissions, acknowledgement
    var errorDescription: String? {
        switch self {
        case .keychain: return "The secure connection could not be saved. Unlock your iPhone and try again."
        case .reconnect: return "This connection has expired or was disconnected. Create a new code in Strength Ledger Settings."
        case .invalidCode: return "That connection code is invalid, expired, or already used. Create a new one in Strength Ledger Settings."
        case .unavailable: return "Apple Health is unavailable on this device. Use your iPhone for real workout syncing."
        case .server: return "Strength Ledger could not receive the workouts. Your place is saved; try Sync now when online."
        case .permissions: return "Health access was not completed. Check Health permissions and try again."
        case .acknowledgement: return "The upload was not fully confirmed. Your place is saved for a safe retry."
        }
    }
}

// A fixed HTTPS destination and no redirects prevent a credential following an unexpected URL.
final class LedgerAPI: NSObject, URLSessionTaskDelegate {
    static let origin = URL(string: "https://strength-ledger.vavam20.workers.dev")!
    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 25; config.timeoutIntervalForResource = 30
        return URLSession(configuration: config, delegate: self, delegateQueue: nil)
    }()
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }

    func pair(code: String) async throws -> String {
        struct Reply: Decodable { let token: String }
        let data = try await post("/api/watch/pair", data: JSONSerialization.data(withJSONObject: ["code": code]), token: nil)
        let token = try JSONDecoder().decode(Reply.self, from: data).token
        guard token.count == 64, token.allSatisfy({ $0.isHexDigit }) else { throw ConnectionError.server }
        return token
    }
    func upload(_ batch: WatchBatch, token: String) async throws -> UploadAcknowledgement {
        let data = try await post("/api/watch/workouts", data: JSONEncoder().encode(batch), token: token)
        return try JSONDecoder().decode(UploadAcknowledgement.self, from: data)
    }
    func uploadSleep(_ batch: SleepBatch, token: String) async throws -> UploadAcknowledgement {
        let data = try await post("/api/watch/sleep", data: JSONEncoder().encode(batch), token: token)
        return try JSONDecoder().decode(UploadAcknowledgement.self, from: data)
    }
    private func post(_ path: String, data: Data, token: String?) async throws -> Data {
        var request = URLRequest(url: Self.origin.appendingPathComponent(String(path.dropFirst())))
        request.httpMethod = "POST"; request.httpBody = data
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let (body, response) = try await session.data(for: request)
        guard let response = response as? HTTPURLResponse else { throw ConnectionError.server }
        if response.statusCode == 401 || response.statusCode == 409 { throw token == nil ? ConnectionError.invalidCode : ConnectionError.reconnect }
        guard response.statusCode == 200 else { throw ConnectionError.server }
        return body
    }
}

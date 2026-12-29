// swift-tools-version: 5.9
import PackageDescription
let package = Package(name: "LedgerHealthCore", platforms: [.macOS(.v13), .iOS(.v17)], products: [.library(name: "LedgerHealthCore", targets: ["LedgerHealthCore"])], targets: [.target(name: "LedgerHealthCore", path: "Core"), .testTarget(name: "LedgerHealthCoreTests", dependencies: ["LedgerHealthCore"], path: "Tests")])

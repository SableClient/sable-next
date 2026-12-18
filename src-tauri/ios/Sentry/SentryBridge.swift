import Foundation
import Sentry
import UIKit
import os

@objc(SableSentry)
final class SableSentry: NSObject {
  private static var enabled = false
  private static let memoryWarnings = NotificationCenter.default.addObserver(
    forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main
  ) { _ in
    record("memory warning", level: .warning)
  }

  @objc(setEnabled:dsn:environment:release:)
  static func setEnabled(
    _ shouldEnable: Bool,
    dsn: NSString,
    environment: NSString,
    release: NSString
  ) {
    DispatchQueue.main.async {
      guard shouldEnable, let dsn = dsn as String?, !dsn.isEmpty else {
        if enabled {
          SentrySDK.close()
          enabled = false
        }
        return
      }
      guard !enabled else { return }

      SentrySDK.start { options in
        options.dsn = dsn
        if let environment = (environment as String).nilIfEmpty {
          options.environment = environment
        }
        options.releaseName = (release as String).nilIfEmpty
        options.sendDefaultPii = false
      }
      enabled = true
      _ = memoryWarnings
    }
  }

  /// Foreground memory kills leave no report, so breadcrumbs carry the footprint to the watchdog termination event.
  @objc(note:)
  static func note(_ message: NSString) {
    let message = message as String
    DispatchQueue.main.async { record(message, level: .info) }
  }

  private static func record(_ message: String, level: SentryLevel) {
    guard enabled else { return }
    let crumb = Breadcrumb(level: level, category: "memory")
    let available = os_proc_available_memory() / 1_048_576
    crumb.message = "\(message), footprint \(footprint().map { "\($0) MB" } ?? "unknown"), available \(available) MB"
    SentrySDK.addBreadcrumb(crumb)
  }

  private static func footprint() -> UInt64? {
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
    let result = withUnsafeMutablePointer(to: &info) {
      $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
        task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
      }
    }
    return result == KERN_SUCCESS ? info.phys_footprint / 1_048_576 : nil
  }
}

private extension String {
  var nilIfEmpty: String? { isEmpty ? nil : self }
}

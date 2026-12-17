import UIKit

/// Advertises the open room as its matrix.to link, which another device signed in to the same iCloud account opens in its browser.
@objc(SableHandoff)
final class SableHandoff: NSObject {
  private static var current: NSUserActivity?

  @objc(setRoom:)
  static func setRoom(_ roomId: String?) {
    let link = roomId.flatMap(permalink)
    if current?.webpageURL == link { return }
    current?.invalidate()
    current = nil
    guard let link else { return }
    let activity = NSUserActivity(activityType: NSUserActivityTypeBrowsingWeb)
    activity.isEligibleForHandoff = true
    activity.webpageURL = link
    activity.becomeCurrent()
    current = activity
  }

  /// Room versions before 12 name the server in the id, and the link has to route through it.
  private static func permalink(_ roomId: String) -> URL? {
    guard let encoded = roomId.addingPercentEncoding(withAllowedCharacters: .alphanumerics) else { return nil }
    let server = roomId.split(separator: ":", maxSplits: 1).dropFirst().first
    let via = server.flatMap { String($0).addingPercentEncoding(withAllowedCharacters: .alphanumerics) }
    return URL(string: "https://matrix.to/#/\(encoded)\(via.map { "?via=\($0)" } ?? "")")
  }
}

import UIKit

/// iOS takes the app switcher snapshot as the scene goes inactive, so the cover has to be up by then.
@objc(SableAppLock)
final class SableAppLock: NSObject {
  private static var covering = false
  private static let coverTag = 0x5AB1_E10C
  private static let observers: [NSObjectProtocol] = {
    let center = NotificationCenter.default
    return [
      center.addObserver(forName: UIScene.willDeactivateNotification, object: nil, queue: .main) {
        if covering { cover(($0.object as? UIWindowScene)?.keyWindow) }
      },
      center.addObserver(forName: UIScene.didActivateNotification, object: nil, queue: .main) {
        ($0.object as? UIWindowScene)?.keyWindow?.viewWithTag(coverTag)?.removeFromSuperview()
      },
    ]
  }()

  @objc(setCovering:)
  static func setCovering(_ enabled: Bool) {
    _ = observers
    covering = enabled
  }

  private static func cover(_ window: UIWindow?) {
    guard let window, window.viewWithTag(coverTag) == nil else { return }
    let view = UIView(frame: window.bounds)
    view.tag = coverTag
    view.backgroundColor = .systemBackground
    view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    window.addSubview(view)
  }
}

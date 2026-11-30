import UIKit

@objc(SableSafeArea)
final class SableSafeArea: NSObject {
    @objc(topBarInsetsIn:)
    static func topBarInsets(in view: UIView) -> [NSNumber] {
        guard #available(iOS 27.2, *) else { return [] }
        let bar = view.edgeInsets(for: .bar(onEdge: UIRectEdge.top))
        guard bar.top < view.safeAreaInsets.top else { return [] }
        return [bar.top, bar.right, bar.left].map { NSNumber(value: Double($0)) }
    }
}

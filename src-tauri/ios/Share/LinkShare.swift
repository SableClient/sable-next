import UIKit

@objc(SableLinkShare)
final class SableLinkShare: NSObject {
    @objc(presentURL:from:)
    static func present(url: URL, from controller: UIViewController) -> Bool {
        guard let view = controller.viewIfLoaded, view.window != nil else { return false }
        var top = controller
        while let presented = top.presentedViewController, !presented.isBeingDismissed {
            top = presented
        }
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        if let popover = sheet.popoverPresentationController {
            popover.sourceView = view
            popover.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 0, height: 0)
            popover.permittedArrowDirections = []
        }
        top.present(sheet, animated: true)
        return true
    }
}

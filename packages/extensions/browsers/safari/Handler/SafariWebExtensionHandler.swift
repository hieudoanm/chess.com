import SafariServices
import os.log

private let logger = Logger(
    subsystem: "com.hieudoan.chess-unlocked.extension",
    category: "SafariWebExtensionHandler"
)

class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    func beginRequest(with context: NSExtensionContext) {
        logger.info("SafariWebExtensionHandler beginRequest")
        let response = NSExtensionItem()
        context.completeRequest(returningItems: [response], completionHandler: nil)
    }
}

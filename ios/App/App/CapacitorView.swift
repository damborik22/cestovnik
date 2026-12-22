import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        DiaryViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

/// Capacitor's web view plus the app's own plugin.
class DiaryViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(DiaryFilesPlugin())
        #if DEBUG
        // CI passes a test script to run inside the app (see ios/ci/selftest.js)
        if let path = ProcessInfo.processInfo.environment["CESTOVNIK_SELFTEST"],
           let script = try? String(contentsOfFile: path, encoding: .utf8) {
            webView?.configuration.userContentController.addUserScript(
                WKUserScript(source: script, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        }
        #endif
    }
}

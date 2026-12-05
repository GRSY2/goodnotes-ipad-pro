import Capacitor
import LocalAuthentication
import UIKit

@objc(GRSYBridgeViewController)
class GRSYBridgeViewController: CAPBridgeViewController, UIPencilInteractionDelegate {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(GRSYBiometrics())
        let pencil = UIPencilInteraction()
        pencil.delegate = self
        view.addInteraction(pencil)
    }

    func pencilInteractionDidTap(_ interaction: UIPencilInteraction) {
        handlePencilTap()
    }

    @available(iOS 17.5, *)
    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveTap tap: UIPencilInteraction.Tap) {
        handlePencilTap()
    }

    private func handlePencilTap() {
        let action: String
        switch UIPencilInteraction.preferredTapAction {
        case .switchEraser: action = "eraser"
        case .switchPrevious: action = "previous"
        case .showColorPalette: action = "palette"
        default: return
        }
        webView?.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('grsy-pencil-tap', { detail: '\(action)' }))",
            completionHandler: nil
        )
    }
}

@objc(GRSYBiometrics)
public class GRSYBiometrics: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "GRSYBiometrics"
    public let jsName = "GRSYBiometrics"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "authenticate", returnType: CAPPluginReturnPromise)
    ]

    @objc public func authenticate(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let context = LAContext()
            context.localizedFallbackTitle = ""
            var error: NSError?
            guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) else {
                call.reject("Face ID veya Touch ID kullanılamıyor", "BIOMETRICS_UNAVAILABLE", error)
                return
            }
            context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: "GRSY Notes kilidini doğrula") { success, error in
                DispatchQueue.main.async {
                    if success {
                        call.resolve()
                    } else {
                        call.reject("Biyometrik doğrulama tamamlanmadı", "BIOMETRICS_FAILED", error)
                    }
                }
            }
        }
    }
}

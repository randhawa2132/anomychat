import UIKit
import Capacitor
import WebKit

class SceneDelegate: UIResponder, UIWindowSceneDelegate, WKScriptMessageHandler {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        let controller = CAPBridgeViewController()
        window?.rootViewController = controller
        window?.makeKeyAndVisible()
        controller.bridge?.webView?.configuration.userContentController.add(self, name: "captureState")

        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(screenshotTaken), name: UIApplication.userDidTakeScreenshotNotification, object: nil)
        center.addObserver(self, selector: #selector(captureChanged), name: UIScreen.capturedDidChangeNotification, object: nil)

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    // The chat asks when a room opens, because iOS only reports changes.
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        captureChanged()
    }

    func sceneWillEnterForeground(_ scene: UIScene) { captureChanged() }

    func sceneDidEnterBackground(_ scene: UIScene) { AppDelegate.excludeWebDataFromBackup() }

    @objc private func screenshotTaken() { report("screenshot") }

    @objc private func captureChanged() {
        if window?.windowScene?.screen.isCaptured == true { report("recording") }
    }

    private func report(_ kind: String) {
        let bridge = (window?.rootViewController as? CAPBridgeViewController)?.bridge
        bridge?.webView?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('anomychat-screenshot',{detail:'\(kind)'}))")
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

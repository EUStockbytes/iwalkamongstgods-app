import SwiftUI
import Capacitor
import WebKit
import LocalAuthentication

@main
struct IWAGApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
    @Environment(\.scenePhase) private var phase
    @StateObject private var gate = DeviceGate.shared
    var body: some Scene {
        WindowGroup {
            ZStack {
                Portal().ignoresSafeArea().disabled(gate.locked)
                    .accessibilityHidden(gate.locked || phase != .active)
                if gate.locked || phase != .active {
                    Color(red: 0.01, green: 0.02, blue: 0.04).ignoresSafeArea()
                    VStack(spacing: 24) {
                        Image("Splash").resizable().scaledToFit().frame(maxHeight: 290)
                        if gate.locked {
                            Button("Unlock IWAG") { gate.unlock() }
                                .buttonStyle(.borderedProminent).tint(.indigo)
                        }
                    }
                }
            }.preferredColorScheme(.dark)
            .onAppear { if phase == .active { gate.resume() } }
            .onChange(of: phase) { value in
                if value == .background { gate.background = Date() }
                if value == .active { gate.resume() }
            }
        }
    }
}

struct Portal: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> PortalController { PortalController() }
    func updateUIViewController(_ controller: PortalController, context: Context) {}
}

final class PortalController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(Identity())
        bridge?.registerPluginInstance(AudioEngine())
        bridge?.registerPluginInstance(Membership())
        webView?.allowsBackForwardNavigationGestures = false
        #if DEBUG && targetEnvironment(simulator)
        if let page = ProcessInfo.processInfo.environment["IWAG_CAPTURE"],
           ["hero","oracle","meditation","music","affirmations","nature","journal"].contains(page) {
            capture(page, attempts: 180)
        }
        #endif
    }

    #if DEBUG && targetEnvironment(simulator)
    private func capture(_ page: String, attempts: Int) {
        let pages = ["hero","oracle","meditation","music","affirmations","nature","journal"]
        let folder = FileManager.default.urls(for:.cachesDirectory,in:.userDomainMask)[0]
        func mark(_ state: String) {
            try? Data(state.utf8).write(to:folder.appendingPathComponent("iwag-ready"),options:.atomic)
        }
        guard attempts > 0 else { mark("timeout"); return }
        if attempts == 180 { mark("starting-"+page) }
        DispatchQueue.main.asyncAfter(deadline:.now()+1) {
            let script = """
                (() => {
                  if (!document.body) return 'loading';
                  const panel = document.getElementById('\(page)');
                  if (!panel) return 'missing-section';
                  if (typeof currentUser === 'undefined') return 'scripts';
                  if (currentUser) return 'not-guest';
                  if (!window.Capacitor?.Plugins?.Identity) return 'identity';
                  if (!window.Capacitor.Plugins.NativeAudio) return 'audio';
                  if (!window.Capacitor.Plugins.Membership) return 'membership';
                  if (!document.querySelector('#iwag-ios-nav')) return 'nav';
                  if (!document.querySelector('#appLoading.hidden')) return 'auth';
                  if (document.getElementById('journalLoggedIn')?.style.display !== 'none' ||
                      !document.querySelector('.nature-access-badge')) return 'guest-ui';
                  if (!window.sessionReady) return window.sessionFailure || 'session';
                  if ('\(page)' === 'music' && !document.querySelector('.ttrack')) return 'catalogue';
                  document.documentElement.style.scrollBehavior='auto';
                  panel.scrollIntoView({behavior:'instant',block:'start'});
                  return 'ready';
                })()
                """
            self.webView?.evaluateJavaScript(script) { result, error in
                guard result as? String == "ready", let view = self.webView, view.window != nil else {
                    let reasons = ["loading","missing-section","scripts","not-guest","identity","audio","membership","nav","auth","catalogue","guest-ui","session","storage","auth-error"]
                    let status = (result as? String).flatMap { reasons.contains($0) ? $0 : nil } ?? (error == nil ? "window" : "javascript")
                    mark(status+"-"+page)
                    self.capture(page,attempts:attempts-1)
                    return
                }
                DispatchQueue.main.asyncAfter(deadline:.now()+3) {
                    view.takeSnapshot(with:nil) { image, _ in
                        guard let data = image?.pngData(), let index = pages.firstIndex(of:page) else { mark("snapshot-failed"); return }
                        do { try data.write(to:folder.appendingPathComponent(page+".png"),options:.atomic) }
                        catch { mark("write-failed"); return }
                        if index+1 == pages.count { mark("complete") }
                        else { self.capture(pages[index+1],attempts:180) }
                    }
                }
            }
        }
    }
    #endif
}

@MainActor final class DeviceGate: ObservableObject {
    static let shared = DeviceGate()
    @Published var locked = UserDefaults.standard.bool(forKey: "appLock")
    var enabled: Bool { UserDefaults.standard.bool(forKey: "appLock") }
    var background: Date?
    private var prompting = false
    private var first = true
    func resume() {
        let expired = background.map { Date().timeIntervalSince($0) >= 30 } ?? false
        background = nil
        let prompt = first || expired
        first = false
        if enabled && prompt { locked = true; unlock() }
    }
    func unlock() {
        guard locked && !prompting else { return }
        prompting = true
        Task {
            defer { prompting = false }
            if (try? await LAContext().evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Unlock IWAG")) == true {
                locked = false
            }
        }
    }
}

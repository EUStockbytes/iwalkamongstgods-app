import SwiftUI
import Capacitor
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
    }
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

import Capacitor
import AuthenticationServices
import LocalAuthentication
import CryptoKit
import Security

@objc(Identity)
final class Identity: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    let identifier = "Identity"
    let jsName = "Identity"
    let pluginMethods: [CAPPluginMethod] = ["get","set","remove","getStatus","setEnabled","google","apple","confirm","textScale"].compactMap {
        CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise)
    }
    private var web: ASWebAuthenticationSession?
    private var pending: CAPPluginCall?
    private var nonce = ""
    private func key(_ call: CAPPluginCall) -> [String:Any] {
        [kSecClass as String:kSecClassGenericPassword,
         kSecAttrService as String:"com.iwalkamongstgods.app.auth",
         kSecAttrAccount as String:call.getString("key") ?? ""]
    }
    @objc func get(_ call: CAPPluginCall) {
        var query = key(call)
        query[kSecReturnData as String] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound { return call.resolve() }
        guard status == errSecSuccess, let bytes = item as? Data,
              let value = String(data: bytes, encoding: .utf8) else { return call.reject("Unlock your device to continue.") }
        call.resolve(["value":value])
    }
    @objc func set(_ call: CAPPluginCall) {
        let query = key(call)
        let fields: [String:Any] = [kSecValueData as String:Data((call.getString("value") ?? "").utf8),
                                     kSecAttrAccessible as String:kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        var status = SecItemUpdate(query as CFDictionary, fields as CFDictionary)
        if status == errSecItemNotFound { status = SecItemAdd(query.merging(fields) { _, b in b } as CFDictionary, nil) }
        guard status == errSecSuccess else { return call.reject("Secure storage unavailable.") }
        call.resolve()
    }
    @objc func remove(_ call: CAPPluginCall) {
        let status = SecItemDelete(key(call) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { return call.reject("Secure removal failed.") }
        call.resolve()
    }
    @objc func textScale(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["percent":Int(UIFont.preferredFont(forTextStyle: .body).pointSize * 100 / 17)]) }
    }
    @objc func getStatus(_ call: CAPPluginCall) {
        Task { @MainActor in
            call.resolve(["available":LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error:nil), "enabled":DeviceGate.shared.enabled])
        }
    }
    private func verify(_ call: CAPPluginCall, reason: String, enabled: Bool? = nil) {
        Task { @MainActor in
            do {
                guard try await LAContext().evaluatePolicy(.deviceOwnerAuthentication, localizedReason:reason) else { return call.reject("Authentication cancelled.") }
                if let enabled { UserDefaults.standard.set(enabled, forKey:"appLock") }
                call.resolve()
            } catch { call.reject("Device authentication cancelled or unavailable.") }
        }
    }
    @objc func setEnabled(_ call: CAPPluginCall) { verify(call, reason:"Change IWAG app lock", enabled:call.getBool("enabled") ?? false) }
    @objc func confirm(_ call: CAPPluginCall) { verify(call, reason:"Confirm permanent account deletion") }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { bridge?.viewController?.view.window ?? UIWindow() }
    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor { bridge?.viewController?.view.window ?? UIWindow() }
    @objc func google(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.web == nil, let raw = call.getString("url"), let url = URL(string:raw),
                  url.scheme == "https", url.host == Origins.current.supabase, url.path == "/auth/v1/authorize" else { return call.reject("Invalid sign-in request.") }
            let session = ASWebAuthenticationSession(url:url, callbackURLScheme:"com.iwalkamongstgods.app") { url, _ in
                self.web = nil
                guard let url, url.scheme == "com.iwalkamongstgods.app", url.host == "auth", url.path == "/callback",
                      let code = URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems?.first(where:{$0.name == "code"})?.value else { return call.reject("Google sign-in cancelled or unavailable.") }
                call.resolve(["code":code])
            }
            self.web = session
            session.presentationContextProvider = self
            if !session.start() { self.web = nil; call.reject("Could not start Google sign-in.") }
        }
    }
    @objc func apple(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.pending == nil else { return call.reject("Sign-in in progress.") }
            self.pending = call
            self.nonce = UUID().uuidString + UUID().uuidString
            let request = ASAuthorizationAppleIDProvider().createRequest()
            request.requestedScopes = [.email,.fullName]
            request.nonce = SHA256.hash(data:Data(self.nonce.utf8)).map { String(format:"%02x",$0) }.joined()
            let controller = ASAuthorizationController(authorizationRequests:[request])
            controller.delegate = self
            controller.presentationContextProvider = self
            controller.performRequests()
        }
    }
    func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        defer { pending = nil; nonce = "" }
        guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
              let bytes = credential.identityToken, let token = String(data:bytes,encoding:.utf8),
              let code = credential.authorizationCode else { pending?.reject("Missing Apple credential."); return }
        pending?.resolve(["token":token,"nonce":nonce,"code":String(decoding:code,as:UTF8.self)])
    }
    func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        pending?.reject("Apple sign-in cancelled or unavailable.")
        pending = nil
        nonce = ""
    }
}

struct Origins: Decodable {
    let host: String
    let supabase: String
    static let current: Origins = {
        guard let file = Bundle.main.url(forResource:"staging",withExtension:"json",subdirectory:"public"),
              let data = try? Data(contentsOf:file),
              let test = try? JSONDecoder().decode(Origins.self,from:data) else {
            return Origins(host:"app.iwalkamongstgods.com",supabase:"nqdbnepxzzgagiebvesm.supabase.co")
        }
        return test
    }()
}

import Capacitor
import StoreKit

@objc(Membership)
final class Membership: CAPPlugin, CAPBridgedPlugin {
    let identifier = "Membership"
    let jsName = "Membership"
    let pluginMethods: [CAPPluginMethod] = ["products","buy","restore","pending","finish","manage"].compactMap {
        CAPPluginMethod(name:$0,returnType:CAPPluginReturnPromise)
    }
    private let ids = ["com.iwalkamongstgods.app.monthly","com.iwalkamongstgods.app.annual"]
    private var listener: Task<Void,Never>?
    @MainActor private var busy = false
    override func load() {
        listener = Task { [weak self] in
            for await result in Transaction.updates {
                if case .verified = result { self?.notifyListeners("updated",data:[:],retainUntilConsumed:true) }
            }
        }
    }
    deinit { listener?.cancel() }
    @objc func products(_ call: CAPPluginCall) {
        Task {
            do {
                let products = try await Product.products(for:ids)
                call.resolve(["items":products.filter { $0.type == .autoRenewable }.map { ["id":$0.id,"price":$0.displayPrice] }])
            } catch { call.reject("App Store products unavailable.") }
        }
    }
    @objc func buy(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard !busy, let id = call.getString("product"), ids.contains(id),
                  let user = UUID(uuidString:call.getString("user") ?? "") else { return call.reject("Check your account.") }
            busy = true
            defer { busy = false }
            do {
                for await item in Transaction.currentEntitlements {
                    if case .verified(let transaction) = item, ids.contains(transaction.productID) {
                        return call.reject("An Apple membership exists. Restore purchases with its original IWAG account.")
                    }
                }
                guard let product = try await Product.products(for:[id]).first, product.type == .autoRenewable else { return call.reject("Product unavailable.") }
                switch try await product.purchase(options:[.appAccountToken(user)]) {
                case .success(let result):
                    guard case .verified(let tx) = result, tx.appAccountToken == user else { return call.reject("Purchase could not be verified.") }
                    call.resolve(["items":[result.jwsRepresentation]])
                case .pending: call.resolve(["state":"pending"])
                case .userCancelled: call.resolve(["state":"cancelled"])
                @unknown default: call.reject("Unknown purchase state.")
                }
            } catch { call.reject("Could not complete the purchase.") }
        }
    }
    private func collect(_ call: CAPPluginCall, sync: Bool) {
        Task {
            if sync {
                do { try await AppStore.sync() } catch { return call.reject("Restore cancelled or unavailable.") }
            }
            var items = [UInt64:String]()
            for await result in Transaction.unfinished {
                if case .verified(let tx) = result, ids.contains(tx.productID) { items[tx.id] = result.jwsRepresentation }
            }
            if sync {
                for await result in Transaction.currentEntitlements {
                    if case .verified(let tx) = result, ids.contains(tx.productID) { items[tx.id] = result.jwsRepresentation }
                }
            }
            call.resolve(["items":Array(items.values)])
        }
    }
    @objc func pending(_ call: CAPPluginCall) { collect(call,sync:false) }
    @objc func restore(_ call: CAPPluginCall) { collect(call,sync:true) }
    @objc func finish(_ call: CAPPluginCall) {
        Task {
            for await result in Transaction.unfinished {
                if case .verified(let tx) = result, String(tx.id) == call.getString("id"), ids.contains(tx.productID) { await tx.finish() }
            }
            call.resolve()
        }
    }
    @objc func manage(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let scene = bridge?.viewController?.view.window?.windowScene else { return call.reject("Window unavailable.") }
            do { try await AppStore.showManageSubscriptions(in:scene); call.resolve() }
            catch { call.reject("Open Subscriptions in iPhone Settings.") }
        }
    }
}

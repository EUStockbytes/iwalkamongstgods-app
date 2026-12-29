import AVFoundation
import MediaPlayer
import Capacitor

@objc(AudioEngine)
final class AudioEngine: CAPPlugin, CAPBridgedPlugin {
    let identifier = "AudioEngine"
    let jsName = "NativeAudio"
    let pluginMethods: [CAPPluginMethod] = ["prepare","play","pause","seek","stop"].compactMap {
        CAPPluginMethod(name:$0,returnType:CAPPluginReturnPromise)
    }
    private let player = AVQueuePlayer()
    private var looper: AVPlayerLooper?
    private var tick: Any?
    private var status: NSKeyValueObservation?
    private var id = ""
    private var limit = 0.0, elapsed = 0.0, previous = 0.0
    private var resume = false, intended = false
    private var metadata = [String:Any]()
    private let session = AVAudioSession.sharedInstance()

    override func load() {
        DispatchQueue.main.async {
            let center = MPRemoteCommandCenter.shared()
            for (command, action) in [(center.playCommand,"play"),(center.pauseCommand,"pause"),
                (center.togglePlayPauseCommand,"toggle"),(center.nextTrackCommand,"next"),(center.previousTrackCommand,"previous")] {
                command.addTarget { [weak self] _ in
                    DispatchQueue.main.async { self?.remote(action) }
                    return .success
                }
            }
            center.changePlaybackPositionCommand.addTarget { [weak self] event in
                guard let change = event as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
                DispatchQueue.main.async { self?.move(change.positionTime) }
                return .success
            }
            let nc = NotificationCenter.default
            nc.addObserver(self,selector:#selector(self.route),name:AVAudioSession.routeChangeNotification,object:nil)
            nc.addObserver(self,selector:#selector(self.interrupt),name:AVAudioSession.interruptionNotification,object:nil)
            nc.addObserver(self,selector:#selector(self.finished),name:AVPlayerItem.didPlayToEndTimeNotification,object:nil)
            nc.addObserver(self,selector:#selector(self.failed),name:AVPlayerItem.failedToPlayToEndTimeNotification,object:nil)
            self.tick = self.player.addPeriodicTimeObserver(forInterval: CMTime(seconds:0.25,preferredTimescale:600),queue:.main) { [weak self] _ in self?.report() }
        }
    }
    deinit { if let tick { player.removeTimeObserver(tick) } }

    private func allowed(_ raw: String?) -> URL? {
        guard let raw, let url = URL(string:raw), url.scheme == "https",
              [Origins.current.host,Origins.current.supabase].contains(url.host ?? ""),
              url.user == nil, url.password == nil, url.port == nil else { return nil }
        return url
    }
    @objc func prepare(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let url = self.allowed(call.getString("url")), let key = call.getString("id") else { return call.reject("Invalid audio source.") }
            self.clear()
            self.id = key
            self.limit = call.getDouble("seconds") ?? 0
            self.metadata = [MPMediaItemPropertyTitle:call.getString("title") ?? "IWAG",
                             MPMediaItemPropertyArtist:call.getString("subtitle") ?? "I Walk Amongst Gods"]
            if let image = UIImage(named:"Splash") { self.art(image) }
            if let artURL = self.allowed(call.getString("artwork")) {
                URLSession.shared.dataTask(with:artURL) { data, _, _ in
                    guard let data, data.count < 6000000, let image = UIImage(data:data) else { return }
                    DispatchQueue.main.async { if self.id == key { self.art(image) } }
                }.resume()
            }
            let item = AVPlayerItem(url:url)
            if call.getBool("loop") == true {
                self.player.actionAtItemEnd = .advance
                self.looper = AVPlayerLooper(player:self.player,templateItem:item)
            } else {
                self.player.actionAtItemEnd = .pause
                self.player.insert(item,after:nil)
            }
            self.status = self.player.currentItem?.observe(\.status,options:[.initial,.new]) { [weak self] item,_ in
                DispatchQueue.main.async { if item.status == .failed && self?.id == key { self?.failure() } }
            }
            call.resolve()
        }
    }
    private func art(_ image: UIImage) {
        metadata[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize:image.size) { _ in image }
    }
    private func clear() {
        id = ""; resume = false; intended = false; status = nil
        player.pause()
        looper?.disableLooping(); looper = nil
        player.removeAllItems()
        elapsed = 0; previous = 0
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    }
    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.clear()
            try? self.session.setActive(false,options:.notifyOthersOnDeactivation)
            call.resolve()
        }
    }
    private func start() throws {
        try session.setCategory(.playback,mode:.default)
        try session.setActive(true)
        intended = true
        player.play()
    }
    @objc func play(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.id == call.getString("id") else { return call.reject("Track changed.") }
            do { try self.start(); call.resolve() } catch { call.reject("Audio unavailable.") }
        }
    }
    @objc func pause(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.id == call.getString("id") { self.remote("pause") }
            call.resolve()
        }
    }
    @objc func seek(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.id == call.getString("id") { self.move(call.getDouble("position") ?? 0) }
            call.resolve()
        }
    }
    private func move(_ seconds: Double) {
        guard seconds.isFinite, seconds >= 0 else { return }
        previous = seconds
        player.seek(to:CMTime(seconds:seconds,preferredTimescale:600),toleranceBefore:.zero,toleranceAfter:.zero)
    }
    private func remote(_ action: String) {
        guard !id.isEmpty else { return }
        switch action {
        case "pause": intended = false; resume = false; player.pause(); report()
        case "play": do { try start() } catch { failure() }
        case "toggle": remote(intended ? "pause":"play")
        default: notifyListeners("command",data:["action":action,"id":id])
        }
    }
    private func report(ended: Bool = false) {
        guard !id.isEmpty else { return }
        let position = player.currentTime().seconds
        let duration = player.currentItem?.duration.seconds ?? 0
        guard position.isFinite else { return }
        if limit > 0 {
            let delta = position - previous
            elapsed += delta >= 0 ? delta : (duration.isFinite ? max(0,duration + delta) : 0)
        }
        previous = position
        let done = ended || (limit > 0 && elapsed >= limit)
        if done { intended = false; player.pause() }
        let total = duration.isFinite ? duration : 0
        metadata[MPMediaItemPropertyPlaybackDuration] = total
        metadata[MPNowPlayingInfoPropertyElapsedPlaybackTime] = position
        metadata[MPNowPlayingInfoPropertyPlaybackRate] = player.rate
        MPNowPlayingInfoCenter.default().nowPlayingInfo = metadata
        notifyListeners("audioState",data:["id":id,"position":position,"duration":total,"playing":intended,"ended":done,"remaining":max(0,limit-elapsed)])
        if done { clear(); try? session.setActive(false,options:.notifyOthersOnDeactivation) }
    }
    @objc private func finished(_ note: Notification) {
        DispatchQueue.main.async {
            if self.looper == nil && (note.object as? AVPlayerItem) === self.player.currentItem { self.report(ended:true) }
        }
    }
    private func failure() {
        guard !id.isEmpty else { return }
        notifyListeners("audioError",data:["id":id])
        clear()
    }
    @objc private func failed(_ note: Notification) {
        DispatchQueue.main.async { if (note.object as? AVPlayerItem) === self.player.currentItem { self.failure() } }
    }
    @objc private func route(_ note: Notification) {
        if note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
            DispatchQueue.main.async { self.remote("pause") }
        }
    }
    @objc private func interrupt(_ note: Notification) {
        DispatchQueue.main.async {
            if note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue {
                self.resume = self.intended; self.intended = false; self.player.pause(); self.report()
            } else {
                let options = AVAudioSession.InterruptionOptions(rawValue:note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0)
                if self.resume && options.contains(.shouldResume) { self.remote("play") }
                self.resume = false
            }
        }
    }
}

(() => {
  'use strict';
  const {Identity, NativeAudio: audio} = window.Capacitor.Plugins;
  const origin = 'https://app.iwalkamongstgods.com';
  const absolute = value => typeof value === 'string' && /^\/(api|Content)\//.test(value) ? origin + value : value;
  const request = window.fetch.bind(window);
  window.fetch = (input, init) => request(absolute(input), init);
  const storage = {
    async getItem(key) { return (await Identity.get({key}))?.value ?? null },
    setItem(key,value) { return Identity.set({key,value}) },
    removeItem(key) { return Identity.remove({key}) }
  };
  window.IWAG_SUPABASE_OPTIONS = {auth:{storage, persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}};
  const scale = () => Identity.textScale().then(({percent}) => {
    document.documentElement.style.webkitTextSizeAdjust = Math.max(100, percent) + '%';
  });
  document.addEventListener('visibilitychange',scale);
  scale();
  window.IWAG_IOS = {
    nativePlayback:true,
    biometric:{getStatus:()=>Identity.getStatus(), setEnabled:enabled=>Identity.setEnabled({enabled})},
    async prepareSignOut() { await audio.stop(); localStorage.clear(); sessionStorage.clear() },
    async signInWithGoogle() {
      const client = supabase.createClient(SUPABASE_URL,SUPABASE_ANON_KEY,{auth:{
        ...IWAG_SUPABASE_OPTIONS.auth,flowType:'pkce',autoRefreshToken:false,storageKey:'iwag-google'
      }});
      try {
        const {data,error} = await client.auth.signInWithOAuth({provider:'google',options:{
          redirectTo:'com.iwalkamongstgods.app://auth/callback',skipBrowserRedirect:true
        }});
        if(error) throw error;
        const {code} = await Identity.google({url:data.url});
        const result = await client.auth.exchangeCodeForSession(code);
        if(result.error) throw result.error;
        return await sb.auth.setSession(result.data.session);
      } finally { await storage.removeItem('iwag-google'); await storage.removeItem('iwag-google-code-verifier') }
    }
  };
  window.signInWithApple = async () => {
    try {
      const {token,nonce} = await Identity.apple();
      const {error} = await sb.auth.signInWithIdToken({provider:'apple', token, nonce});
      if(error) throw error;
      location.replace('index.html');
    } catch { showMsg('Apple sign-in could not be completed. Use your existing sign-in method to keep your membership.') }
  };

  let active;
  class Player extends EventTarget {
    constructor(url='') { super(); this.src=url; this.paused=true; this.loop=false }
    get src() { return this.url }
    set src(value) {
      if(active===this && this.id) { audio.stop(); active=null }
      this.url=absolute(value); this.duration=0; this.position=0; this.id=null; this.paused=true;
    }
    get currentTime() { return this.position }
    set currentTime(position) {
      this.position=position;
      if (this===active && this.id) audio.seek({position,id:this.id});
    }
    load() {}
    removeAttribute(key) {
      if(key!=='src') return;
      if(active===this){ active=null; audio.stop() }
      this.src='';
    }
    async play() {
      if(!this.url) throw new Error('Missing media');
      if(active!==this || !this.id) {
        if(active && active!==this) active.paused=true;
        active=this;
        this.id=crypto.randomUUID();
        const music=this===mAudio;
        const nature=this===natureAudio;
        const seconds=nature?natureRemaining:this===medAudio?medRem:0;
        let url=this.url;
        if(this===affAudio && affCurrentDay>7) {
          const day=affCurrentDay;
          const {data:{session}}=await sb.auth.getSession();
          const response=await fetch('/api/ios',{method:'POST',headers:{Authorization:'Bearer '+session?.access_token,'Content-Type':'application/json'},body:JSON.stringify({action:'healing',day})});
          if(!response.ok || active!==this || day!==affCurrentDay) { this.id=null; throw Error('Playback unavailable') }
          url=(await response.json()).playbackUrl;
        }
        await audio.prepare({url,id:this.id,loop:this.loop,seconds,
          title:music?tracks[mCur]?.title:nature?this.name:this===medAudio?'Meditation':'Affirmations',
          subtitle:music?musicAlbums[musicAlbumIndex]?.title:'I Walk Amongst Gods',
          artwork:music?musicAlbums[musicAlbumIndex]?.artwork_url:null});
        if(active!==this) return;
        if(this.position) await audio.seek({id:this.id,position:this.position});
      }
      await audio.play({id:this.id});
      this.paused=false;
      this.dispatchEvent(new Event('play'));
    }
    pause() {
      this.paused=true;
      if(active===this && this.id) audio.pause({id:this.id});
      this.dispatchEvent(new Event('pause'));
    }
  }
  window.Audio=Player;
  audio.addListener('command',event=>{
    if(active?.id===event.id && active===mAudio) event.action==='next'?mNext():mPrev();
  });
  audio.addListener('audioState',s=>{
    const item=active;
    if(!item || s.id!==item.id) return;
    const loaded=!item.duration && s.duration;
    item.position=s.position;
    item.duration=s.duration;
    item.paused=!s.playing;
    if(loaded) item.dispatchEvent(new Event('loadedmetadata'));
    if(item===affAudio) {
      affPlaying=s.playing;
      document.getElementById('affPlayBtn').textContent=s.playing?'❚❚':'▶';
    }
    if(item===natureAudio) {
      natureRemaining=Math.ceil(s.remaining);
      if(natureActiveButton) natureActiveButton.textContent=s.playing?'⏸ Pause':'▶ Play';
    }
    if(item===medAudio && medOn) { medRem=Math.ceil(s.remaining); updTimer(); if(s.ended) completeMed() }
    if(item===mAudio && mPlaying!==s.playing) mSetPlayingUI(s.playing);
    item.dispatchEvent(new Event('timeupdate'));
    if(s.ended) { active=null; item.id=null; item.dispatchEvent(new Event('ended')) }
  });
  audio.addListener('audioError',async event=>{
    const item=active;
    if(!item || event.id!==item.id) return;
    item.id=null;
    if(item===mAudio && item.retry!==mLoadedTrackId) {
      const track=tracks[mCur], at=item.position;
      item.retry=mLoadedTrackId;
      try {
        const fresh=await requestMusicPlaybackUrl(track);
        if(item!==active || tracks[mCur]!==track || item.paused) return;
        item.src=fresh;
        item.position=at;
        await item.play();
        return;
      } catch {}
    }
    item.paused=true;
    if(item===medAudio) { pauseMed(); showToast('Meditation audio interrupted. Tap play to retry.') }
    if(item===affAudio) { affPlaying=false; document.getElementById('affPlayBtn').textContent='▶'; showToast('Affirmation unavailable. Tap play to retry.') }
    item.dispatchEvent(new Event('error'));
  });
})();

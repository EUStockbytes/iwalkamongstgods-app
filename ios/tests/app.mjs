import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {JSDOM,VirtualConsole} from 'jsdom';
import {Script} from 'node:vm';
const read=file=>readFileSync('www/'+file,'utf8');
test('No audio, external checkout, service workers or remote scripts in bundle',()=>{
  assert.equal(readdirSync('www',{recursive:true}).filter(x=>/\.(mp3|m4a|wav|aac)$/i.test(x)).length,0);
  for(const name of ['login.html','index.html']){
    const html=read(name);
    assert.doesNotMatch(html,/create-checkout|billing-portal|serviceWorker.register|<script src="https|startCheckout\(|service_role|\$9\.99/);
    const dom=new JSDOM(html);
    for(const script of dom.window.document.scripts) new Script(script.src?read(script.getAttribute('src')):script.textContent);
    dom.window.close();
  }
});
async function launch(t,name='index.html') {
  const handlers={},calls=[],errors=[];
  const log=new VirtualConsole();
  log.on('jsdomError',e=>errors.push(e.message));
  const html=read(name).replace(/<script src="(.*?)"><\/script>/g,(_,src)=>src==='assets/supabase.js'?'':'<script>'+read(src)+'</script>');
  const dom=new JSDOM(html,{url:'https://localhost/'+name,runScripts:'dangerously',virtualConsole:log,beforeParse(w){
    w.HTMLElement.prototype.scrollIntoView=function(){calls.push(this.id)};
    w.fetch=async()=>({ok:false,json:async()=>({})});
    w.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}}),onAuthStateChange(){}}})};
    w.Capacitor={Plugins:{Identity:{getStatus:async()=>({enabled:false}),textScale:async()=>({percent:100})},
      Membership:{addListener(){}},NativeAudio:{addListener:(key,handler)=>handlers[key]=handler,
        prepare:async data=>calls.push(data),play:async()=>{},pause:async()=>{},seek:async()=>{},stop:async()=>{}}}};
  }});
  t.after(()=>dom.window.close());
  await new Promise(resolve=>dom.window.addEventListener('load',()=>setTimeout(resolve,30)));
  assert.deepEqual(errors,[]);
  return {w:dom.window,d:dom.window.document,calls,handlers};
}
test('Both sign-in methods, recovery and Keychain-only storage',async t=>{
  const {w,d}=await launch(t,'login.html');
  assert.equal(d.querySelectorAll('.social-btn').length,4);
  assert.ok(d.querySelector('[onclick="forgotPassword()"]'));
  await assert.rejects(w.IWAG_SUPABASE_OPTIONS.auth.storage.getItem('missing'));
  assert.equal(w.localStorage.length,0);
});
test('Hamburger, More, account, guest access and catalogue outage',async t=>{
  const {d,w,calls}=await launch(t);
  assert.ok(w.sessionReady);
  assert.equal(d.querySelector('#journalLoggedIn').style.display,'none');
  assert.equal(d.querySelector('.nature-access-badge').textContent,'Free');
  const click=q=>d.querySelector(q).click();
  click('.nav-toggle');
  assert.ok(d.querySelector('#iwag-more-sheet.open'));
  for(const id of ['oracle','music','journal','about-creator','nde-research','privacy-policy','final-reflection']){
    click('[data-target="'+id+'"]');
    assert.equal(calls.at(-1),id);
    click('#iwag-ios-nav button:last-child');
  }
  click('#iwag-account-open');
  assert.ok(d.querySelector('#iwag-account-sheet.open'));
  assert.equal(d.querySelector('#iwag-account-membership').textContent,'Guest');
  assert.equal(w.eval('musicAlbums[0].title'),'Healing Frequencies');
  assert.equal(w.eval('musicAlbums[0].tracks.length'),3);
  assert.equal(w.eval("currentProfile={plan:'divine'};isPaid()"),false);
  assert.equal(w.eval('affCanPlay(8)'),false);
  w.eval("prependJournalEntry({text:'<img src=x>',q:'<svg>',date:0})");
  assert.equal(d.querySelector('#jEntries img, #jEntries svg'),null);
});
for(const minutes of [10,20,30]) test('Nature '+minutes+' minutes, pause and completion',async t=>{
  const {w,calls,handlers}=await launch(t);
  await w.eval("natureAudio=new Audio('/Content/nature/ocean-waves/ocean-waves-01.mp3'); natureAudio.loop=true; natureRemaining="+minutes*60+"; natureAudio.play()");
  const {id,seconds,loop,url}=calls.at(-1);
  assert.equal(seconds,minutes*60);assert.ok(loop);assert.ok(url.startsWith('https://app.iwalkamongstgods.com/'));
  handlers.audioState({id,position:30,duration:60,remaining:seconds-30,playing:false});
  assert.equal(w.eval('natureRemaining'),seconds-30);
  assert.ok(w.eval('natureAudio.paused'));
  handlers.audioState({id:'stale',remaining:1});
  assert.equal(w.eval('natureRemaining'),seconds-30);
  handlers.audioState({id,remaining:0,ended:true});
  assert.equal(w.eval('natureRemaining'),0);
});
test('Music order uses existing IDs and future albums remain available',async t=>{
  const {w}=await launch(t);
  const album={title:'Still I Rise',tracks:[{id:'home',title:'Home',access_level:'premium'},{id:'rise',title:'Still I Rise',access_level:'free'}]};
  const future={title:'Next',tracks:[],coming_soon:true};
  w.fetch=async()=>({ok:true,json:async()=>({albums:[album,future]})});
  await w.loadMusicCatalog();
  assert.equal(w.eval('tracks[0].id'),'rise');
  assert.equal(w.eval('musicCanPlay(tracks[1])'),false);
  assert.equal(w.eval('musicAlbums[1].title'),'Next');
  assert.equal(w.eval('musicAlbums.at(-1).title'),'Healing Frequencies');
});
test('Music failure requests fresh authorization and restores the position only once',async t=>{
  const {w,handlers,calls}=await launch(t);
  let renewals=0;
  w.requestMusicPlaybackUrl=async()=>{renewals++;return 'https://app.iwalkamongstgods.com/api/music-playback'};
  await w.eval("tracks=[{title:'Still I Rise',access_level:'free',id:'rise'}];mLoadedTrackId='rise';mAudio.src='/api/music-playback';mAudio.play()");
  handlers.audioState({id:calls.at(-1).id,position:23,duration:90,playing:true});
  await handlers.audioError({id:calls.at(-1).id});
  assert.equal(renewals,1);
  assert.equal(w.eval('mAudio.currentTime'),23);
  await handlers.audioError({id:calls.at(-1).id});
  assert.equal(renewals,1);
  assert.equal(w.eval('mLoadedTrackId'),null);
});
test('OAuth rejects cancelled authentication without linking by email',async t=>{
  const {w,d}=await launch(t,'login.html');
  w.Capacitor.Plugins.Identity.apple=async()=>{throw Error('cancelled')};
  await w.signInWithApple();
  assert.match(d.querySelector('#msgBox').textContent,/could not be completed/);
  assert.equal(w.location.pathname,'/login.html');
});

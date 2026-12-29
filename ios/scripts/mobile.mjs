export function mobile(name, html) {
  html = html.replace('sb.auth.getSession().then(({ data }) => {', 'sb.auth.getSession().catch(()=>({data:{session:null}})).then(({ data }) => {').replace('initial-scale=1.0','initial-scale=1.0, viewport-fit=cover')
    .replace(/if \('serviceWorker' in navigator\) \{[\s\S]*?\n\}/g,'')
    .replaceAll('Join Divine','Create account')
    .replaceAll('<button class="social-btn"', '<button class="social-btn apple" onclick="signInWithApple()">Sign in with Apple</button><button class="social-btn"')
    .replaceAll('window.location.href = \'index.html\'',"location.replace('index.html')")
    .replace('options: { data: { full_name: name } }',"options: { emailRedirectTo:'https://app.iwalkamongstgods.com/login.html', data: { full_name: name } }");
  if(name !== 'index.html') return html;
  return html
    .replace("currentProfile?.full_name", "currentProfile?.display_name || currentProfile?.full_name")
    .replace(/  const meta = window\._lastAffMeta[\s\S]*?prependJournalEntry\(entry\);/, `  const prompt = 'Divine Oracle Message';
  const content = window._lastAffs[0];
  const {data,error} = await sb.from('journal_entries').insert({user_id:currentUser.id,prompt,content}).select().single();
  if(error) return showToast('Could not save your reading. Please try again.');
  prependJournalEntry({id:data.id,date:data.created_at,q:prompt,text:content});
  journalOffset++;
  document.getElementById('dStatJournal').textContent=Number(document.getElementById('dStatJournal').textContent)+1;
  showToast('Reading saved to your journal');`)
    .replace(/    await sb.from\('meditation_sessions'\).*;/,"    if (saveError) return showToast('Your session ended but the statistics could not be saved.');")
    .replace("await sb.from('profiles').update({ total_meditations:", "const {error:saveError}=await sb.from('profiles').update({ total_meditations:")
    .replaceAll("affirmations_generated || 0) + 5","affirmations_generated || 0) + 1")
    .replace(/async function pollForMembershipActivation[\s\S]*?\n\}/,'')
    .replace(/  if \(session && checkoutActivationPending\) \{[\s\S]*?\n  \}/,'')
    .replace("medAudio.play().catch(() => {","medAudio.play().catch(() => { pauseMed();")
    .replaceAll('silent timer continues.', 'please try again.')
    .replace("affAudio.play().catch(()=>showToast('Tap again to play ✦'));","affAudio.play().catch(()=>{affPlaying=false;document.getElementById('affPlayBtn').textContent='▶';showToast('Audio unavailable. Please try again.');});")
    .replace(/<section id="pricing">[\s\S]*?<\/section>/,'')
    .replace(/<li><a data-checkout-plan=.*?<\/li>/g,'')
    .replace(/<li>.*?href="https:\/\/(?:www\.)?(?:amazon|iwalkamongstgods)\.com\/.*?<\/li>/g,'')
    .replace('Payments are processed securely by Stripe.', 'Apple processes iPhone subscriptions. Stripe processes website subscriptions.')
    .replace('You may request deletion','Use Account to delete your account. You may also request deletion')
    .replace(/async function openBillingPortal[\s\S]*?function scroll2\(id\)\{/, "function openBillingPortal(){window.openAccount()}\nfunction scroll2(id){\n  if(id==='pricing') return window.openAccount();")
    .replace(/let checkoutActivationPending = .*?;/,'const checkoutActivationPending = false;')
    .replace("const plan = currentProfile?.plan || 'free';","const plan = isPaid() ? window.memberPlan : 'free';")
    .replaceAll("currentProfile?.plan === 'divine' || currentProfile?.plan === 'annual'", "natureAccessState === 'entitled'")
    .replace("natureAccessState = response.ok && result.entitled ?", "window.memberPlan = result.plan === 'annual' ? 'annual':'divine';\n    natureAccessState = response.ok && result.entitled ?")
    .replace('  updateNatureAccessUI();\n}\n\nfunction stopPremiumNaturePlayback', '  updateUI(); affPopulateDropdown();\n}\n\nfunction stopPremiumNaturePlayback')
    .replace('sb.auth.onAuthStateChange(async (event, session) => {', 'sb.auth.onAuthStateChange((event, session) => setTimeout(async () => {')
    .replace('await refreshNatureAccess();\n  });','await refreshNatureAccess();\n  },0));')
    .replace('initAuth();', "updateUI(); initAuth().then(()=>{window.sessionReady=true}).catch((error)=>{ window.sessionFailure=error?.message?.includes('Unlock your device')?'storage':'auth-error'; currentUser=null; currentProfile=null; natureAccessState='anonymous'; updateUI(); hideLoader(); showToast('Sign-in is unavailable. Unlock your device and try again.'); });")
    .replace('const { error } = await sb.auth.signOut();\n  if (error) throw error;', "try { await sb.auth.signOut({scope:'local'}) } catch {} finally { await Capacitor.Plugins.Identity.remove({key:'sb-nqdbnepxzzgagiebvesm-auth-token'}) }")
    .replaceAll("window.location.href = 'login.html';","location.replace('login.html');")
    .replace("mAudio.src = await requestMusicPlaybackUrl(track);","const url=await requestMusicPlaybackUrl(track); if (tracks[mCur]!==track) return; mAudio.src=url; mAudio.retry=null;")
    .replace('natureAudio = new Audio(playbackSrc);','natureAudio = new Audio(playbackSrc); natureAudio.name=name;')
    .replace('replacementAudio.loop = true;', 'replacementAudio.loop = true; replacementAudio.name=name;')
    .replace('natureRemaining--;','// The native player measures elapsed audio, including background playback.')
    .replace('medRem--; updTimer();','if (!getMeditationAudioSrc()) medRem--; updTimer();')
    .replace('if (track?.ios_healing) return requestHealing(track);',`if (track?.ios_healing) {
    const {data:{session}}=await sb.auth.getSession();
    const response=await fetch('/api/ios',{method:'POST',headers:{Authorization:'Bearer '+session?.access_token,'Content-Type':'application/json'},body:JSON.stringify({action:'healing',track:track.id})});
    if(!response.ok) throw new Error('Membership verification unavailable.');
    return (await response.json()).playbackUrl;
  }`)
    .replace('musicAlbums = [...result.albums, IOS_HEALING_ALBUM];', `const sequence = ['Still I Rise','Leave the Weight Behind','One More Sunrise','Hold On','Grace Will Find You','Home','You Are Not Alone','Broken Isn’t Finished','Lift Your Eyes','Through the Storm'];
    for(const album of result.albums) {
      if(album.title !== 'Still I Rise') continue;
      const rank = t => {const i=sequence.indexOf(t.title.replaceAll("'",'’'));return i<0?sequence.length:i};
      album.tracks.sort((a,b)=>rank(a)-rank(b)).forEach((t,i)=>t.track_number=i+1);
    }
    musicAlbums = [...result.albums, IOS_HEALING_ALBUM];`);
}

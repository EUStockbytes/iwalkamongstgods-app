(function createiOSNavigation() {
  'use strict';
  if (!/(?:index\.html|\/$)/.test(location.pathname)) return;

  window.addEventListener('DOMContentLoaded', () => {
    const logo = document.querySelector('nav .logo');
    if (logo) { logo.textContent = 'IWAG'; logo.setAttribute('aria-label', 'I Walk Amongst Gods'); }

    const candidates = [
      ['hero', '✦', 'Home'],
      ['affirmations', '☀', 'Daily'],
      ['meditation', '◉', 'Meditate'],
      ['nature', '≈', 'Sounds']
    ].filter(([id]) => document.getElementById(id));
    candidates.push(['more', '•••', 'More']);

    const backdrop = document.createElement('button');
    backdrop.type = 'button';
    backdrop.id = 'iwag-sheet-backdrop';
    backdrop.setAttribute('aria-label', 'Close menu');
    backdrop.setAttribute('aria-hidden', 'true');

    const sheet = document.createElement('aside');
    sheet.id = 'iwag-more-sheet';
    sheet.setAttribute('aria-label', 'More IWAG features');
    sheet.setAttribute('aria-hidden', 'true');
    const links = [
      ['oracle', '◇', 'Oracle'],
      ['music', '♫', 'Music'],
      ['journal', '✎', 'Journal'],
      ['about-creator', '✦', 'Creator'],
      ['nde-research', '◈', 'NDE Research'],
      ['final-reflection', '☽', 'Final Reflection'],
      ['privacy-policy', '§', 'Privacy & legal']
    ].filter(([id]) => document.getElementById(id));
    sheet.innerHTML = '<div class="iwag-sheet-title"><span>More</span><button type="button" class="iwag-sheet-close" aria-label="Close menu">×</button></div>' +
      links.map(([id, icon, label]) => `<button type="button" data-target="${id}"><span>${icon}</span>${label}</button>`).join('') +
      '<button type="button" id="iwag-account-open"><span>♙</span>Account</button>' +
      '<button type="button" id="iwag-biometric-toggle"><span>▣</span>App lock</button>';

    const account = document.createElement('section');
    account.id = 'iwag-account-sheet';
    account.setAttribute('role', 'dialog');
    account.setAttribute('aria-modal', 'true');
    account.setAttribute('aria-labelledby', 'iwag-account-title');
    account.setAttribute('aria-hidden', 'true');
    account.innerHTML = `
      <div class="iwag-account-header"><h2 id="iwag-account-title">Account</h2><button type="button" class="iwag-sheet-close" aria-label="Close account">×</button></div>
      <dl class="iwag-account-details">
        <div><dt>Signed in as</dt><dd id="iwag-account-identity">Not signed in</dd></div>
        <div><dt>Membership</dt><dd id="iwag-account-membership">Free</dd></div>
      </dl>
      <p id="iwag-account-subscription" class="iwag-account-note">Checking membership…</p>
      <div id="store"></div>
      <button id="restore">Restore purchases</button>
      <button id="manage">Manage Apple subscriptions</button>
      <p class="iwag-account-note">Subscriptions renew automatically until cancelled. Manage renewal in Apple Settings. <a href="https://www.apple.com/legal/internet-services/itunes/dev/stdeula/" target="_blank" rel="noopener">Terms of Use</a> · <button id="privacy">Privacy Policy</button></p>
      <button id="delete-account">Delete account</button>
      <button type="button" id="iwag-account-biometric"><span>▣</span><span id="iwag-account-biometric-label">App lock</span></button>
      <button type="button" id="iwag-account-signout" class="iwag-account-signout">Sign out</button>`;

    const topToggle = document.querySelector('nav:not(#iwag-ios-nav) .nav-toggle');
    const setOpenState = (element, open) => {
      element.inert = !open;
      element.classList.toggle('open', open);
      element.setAttribute('aria-hidden', String(!open));
    };
    const closeSheets = () => {
      setOpenState(sheet, false);
      setOpenState(account, false);
      backdrop.classList.remove('open');
      backdrop.setAttribute('aria-hidden', 'true');
      document.documentElement.classList.remove('iwag-sheet-open');
      topToggle?.setAttribute('aria-expanded', 'false');
    };
    const openSheet = element => {
      closeSheets();
      setOpenState(element, true);
      backdrop.classList.add('open');
      backdrop.setAttribute('aria-hidden', 'false');
      document.documentElement.classList.add('iwag-sheet-open');
      topToggle?.setAttribute('aria-expanded', 'true');
    };
    const openMore = () => openSheet(sheet);

    const planLabel = value => {
      const plan = String(value || 'free');
      return plan.charAt(0).toUpperCase() + plan.slice(1);
    };
    const refreshAccount = async () => {
      const user = typeof currentUser === 'undefined' ? null : currentUser;
      account.querySelector('#iwag-account-identity').textContent = user?.email || 'Not signed in';
      account.querySelector('#iwag-account-signout').hidden = !user;
      account.querySelector('#delete-account').hidden = !user;
      await refreshStore(user);
      const biometricStatus = await window.IWAG_IOS.biometric.getStatus();
      updateBiometricControls(biometricStatus);
    };
    const openAccount = async () => {
      openSheet(account);
      try { await refreshAccount(); } catch (error) { console.error('Account status could not be refreshed', error); }
    };

    window.openAccount = openAccount;
    const nav = document.createElement('nav');
    nav.id = 'iwag-ios-nav';
    nav.setAttribute('aria-label', 'IWAG app navigation');
    nav.style.setProperty('--iwag-nav-count', candidates.length);
    candidates.forEach(([id, icon, label], index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.section = id;
      button.setAttribute('aria-label', label);
      button.innerHTML = `<span aria-hidden="true">${icon}</span><small>${label}</small>`;
      button.addEventListener('click', () => {
        if (id === 'more') { sheet.classList.contains('open') ? closeSheets() : openMore(); return; }
        closeSheets();
        document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        nav.querySelectorAll('button').forEach(item => item.classList.remove('active'));
        button.classList.add('active');
      });
      if (index === 0) button.classList.add('active');
      nav.appendChild(button);
    });

    let pendingFrame = false;
    const visibleSections = [...document.querySelectorAll('body > section[id]')];
    const followScroll = () => {
      if(pendingFrame) return;
      pendingFrame = true;
      requestAnimationFrame(() => {
        pendingFrame = false;
        const section = visibleSections.slice().reverse().find(el=>el.getBoundingClientRect().top <= innerHeight * 0.38);
        const id = section?.id || 'hero';
        const destination = candidates.some(([key])=>key===id) ? id : 'more';
        for(const button of nav.querySelectorAll('button')) {
          const selected = button.dataset.section === destination;
          button.classList.toggle('active',selected);
          if(selected) button.setAttribute('aria-current','location');
          else button.removeAttribute('aria-current');
        }
      });
    };
    if(window.requestAnimationFrame) {
      window.addEventListener('scroll',followScroll,{passive:true});
      followScroll();
    }

    function updateBiometricControls(status) {
      const controls = [sheet.querySelector('#iwag-biometric-toggle'), account.querySelector('#iwag-account-biometric')].filter(Boolean);
      controls.forEach(button => {
        button.classList.toggle('active', Boolean(status.enabled));
        button.setAttribute('aria-pressed', String(Boolean(status.enabled)));
      });
      const label = account.querySelector('#iwag-account-biometric-label');
      if (label) label.textContent = status.enabled ? 'Disable app lock' : 'Enable app lock';
    }

    async function toggleBiometric(event) {
      const button = event.currentTarget;
      if (!button || button.disabled) return;
      button.disabled = true;
      try {
        const status = await window.IWAG_IOS.biometric.getStatus();
        if (!status.available) { alert('Biometric or device screen-lock authentication is not available.'); return; }
        await window.IWAG_IOS.biometric.setEnabled(!status.enabled);
        updateBiometricControls({ ...status, enabled: !status.enabled });
      } catch (error) {
        if (error?.message) alert(error.message);
      } finally {
        button.disabled = false;
      }
    }

    sheet.addEventListener('click', event => {
      const target = event.target.closest('[data-target]')?.dataset.target;
      if (!target) return;
      document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      closeSheets();
    });
    sheet.querySelector('.iwag-sheet-close')?.addEventListener('click', closeSheets);
    sheet.querySelector('#iwag-account-open')?.addEventListener('click', openAccount);
    sheet.querySelector('#iwag-biometric-toggle')?.addEventListener('click', toggleBiometric);
    account.querySelector('.iwag-sheet-close')?.addEventListener('click', closeSheets);
    account.querySelector('#iwag-account-biometric')?.addEventListener('click', toggleBiometric);
    account.querySelector('#iwag-account-signout')?.addEventListener('click', async event => {
      const button = event.currentTarget;
      if (!button || button.disabled) return;
      button.disabled = true;
      try { await signOut(); }
      catch (error) { button.disabled = false; alert(error?.message || 'Sign out could not be completed.'); }
    });
    backdrop.addEventListener('click', closeSheets);
    document.addEventListener('keydown', event => { if (event.key === 'Escape') closeSheets(); });
    window.addEventListener('iwag:back-request', event => {
      if (!sheet.classList.contains('open') && !account.classList.contains('open')) return;
      event.preventDefault();
      closeSheets();
    });

    if (topToggle) {
      topToggle.setAttribute('aria-expanded', 'false');
      topToggle.addEventListener('click', event => {
        event.preventDefault();
        event.stopImmediatePropagation();
        sheet.classList.contains('open') ? closeSheets() : openMore();
      }, true);
    }
    [document.getElementById('navPlan'), document.getElementById('navAvatar')].filter(Boolean).forEach(button => {
      button.setAttribute('role', 'button');
      button.setAttribute('tabindex', '0');
      button.addEventListener('click', event => { event.preventDefault(); event.stopImmediatePropagation(); openAccount(); }, true);
      button.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openAccount(); } });
    });

    document.body.append(backdrop, nav, sheet, account);
    closeSheets();
    const refreshStore = installStore(account,closeSheets);
    window.IWAG_IOS.biometric.getStatus().then(updateBiometricControls).catch(error => console.error('App lock status failed', error));
  });
})();
function installStore(account,close) {
  const {Membership:store,Identity} = Capacitor.Plugins;
  const get=id=>account.querySelector('#'+id);
  const note=get('iwag-account-subscription'), list=get('store');
  let busy=false;
  async function send(action,fields={}) {
    const {data:{session}}=await sb.auth.getSession();
    if(!session) throw Error('Please sign in again.');
    const res=await fetch('/api/ios',{method:'POST',headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:JSON.stringify({action,...fields})});
    if(!res.ok) throw Error(res.status===409?'Check your original IWAG account or existing subscription.':'Service unavailable. Please try again later.');
    return res.json();
  }
  async function refresh(user) {
    list.replaceChildren();
    get('iwag-account-membership').textContent='Checking…';
    if(!user) {
      get('iwag-account-membership').textContent='Guest';
      note.textContent='Sign in with your existing account before subscribing.';
      const login=document.createElement('button');
      login.textContent='Sign in or create account';
      login.onclick=()=>location.assign('login.html');
      list.append(login);
      return;
    }
    await refreshNatureAccess();
    const paid=isPaid();
    get('iwag-account-membership').textContent=paid?(window.memberPlan==='annual'?'Annual':'Divine'):'No verified membership';
    if(paid) {
      note.textContent='Membership active. Manage renewal with your original payment provider.';
      return;
    }
    note.textContent='Checking subscription availability…';
    try {
      const status=await send('status');
      if(!status.canPurchase) { note.textContent='Purchases unavailable. Check your existing subscription.'; return }
      const {items}=await store.products();
      if(!items.length) throw Error();
      note.textContent='Unlock the full music catalogue, nature sounds, healing frequencies, daily affirmations and unlimited Oracle readings.';
      for(const product of items) {
        const button=document.createElement('button');
        button.textContent=(product.id.endsWith('.annual')?'Annual · '+product.price+' per year':'Divine · '+product.price+' per month');
        button.onclick=()=>run(async()=>{
          if(!(await send('status')).canPurchase || currentUser?.id!==user.id) throw Error('Check your existing membership.');
          await deliver(await store.buy({user:user.id,product:product.id}));
        });
        list.append(button);
      }
    } catch { note.textContent='Subscriptions are unavailable. Try again later.' }
  }
  async function deliver({items,state}) {
    if(state) { note.textContent=state==='pending'?'Awaiting Apple approval.':'Purchase cancelled.'; return }
    if(!items?.length) { note.textContent='No purchases found.'; return }
    for(const signedTransaction of items) {
      const {transaction}=await send('verify',{signedTransaction});
      await store.finish({id:transaction});
    }
    await refresh(currentUser);
  }
  async function run(fn) {
    if(busy) return;
    busy=true;
    try { await fn() } catch(e) { note.textContent=e.message || 'Please try again.' }
    finally { busy=false }
  }
  get('privacy').onclick=()=>{ close();scroll2('privacy-policy') };
  get('manage').onclick=()=>run(async()=>{ await store.manage(); await refresh(currentUser) });
  get('restore').onclick=()=>run(async()=>{
    if(!currentUser) throw Error('Sign in to restore purchases.');
    await deliver(await store.restore());
  });
  get('delete-account').onclick=()=>run(async()=>{
    if(!confirm('Permanently delete your IWAG account and all journal entries? Deletion does not cancel subscriptions. Cancel renewal with your payment provider first.')) return;
    await Identity.confirm();
    const {data:{user}}=await sb.auth.getUser();
    if(!user || Date.now()-Date.parse(user.last_sign_in_at)>285000) throw Error('For your protection, sign out and sign back in before deletion.');
    const apple=user.identities?.some(i=>i.provider==='apple')?await Identity.apple():null;
    if(!confirm('This cannot be undone. Delete my account now?')) return;
    await send('delete',{appleCode:apple?.code,confirm:user.id});
    await signOut();
  });
  const pending=()=>run(async()=>{
    if(!currentUser) return;
    const result=await store.pending();
    if(result.items?.length) await deliver(result);
  });
  store.addListener('updated',pending);
  sb.auth.onAuthStateChange((event,session)=>{ if(session) setTimeout(pending,0) });
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden && currentUser) { pending(); refreshNatureAccess() }
  });
  return refresh;
}

import {mobile} from './mobile.mjs';
import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const production = path.resolve(root, '..', 'iwag-production');
const output = path.join(root, 'www');
const source = path.join(root, 'src');

await rm(output, { recursive: true, force: true });
await mkdir(path.join(output, 'assets'), { recursive: true });

await build({
  entryPoints: [path.join(source, 'supabase-entry.js')],
  outfile: path.join(output, 'assets', 'supabase.js'),
  bundle: true,
  minify: true,
  format: 'iife',
  platform: 'browser',
  target: ['safari16'],
  legalComments: 'none'
});

const injectHead = [
  '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\' \'unsafe-inline\'; style-src \'self\' \'unsafe-inline\' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:; connect-src \'self\' https://app.iwalkamongstgods.com https://nqdbnepxzzgagiebvesm.supabase.co wss://nqdbnepxzzgagiebvesm.supabase.co; media-src \'self\' blob: data: https://app.iwalkamongstgods.com; img-src \'self\' data: blob: https://app.iwalkamongstgods.com https://nqdbnepxzzgagiebvesm.supabase.co; frame-src https://accounts.google.com;">',
  '<link rel="stylesheet" href="ios-shell.css">'
].join('\n');

function transformHtml(name, html) {
  html = html.replace('</head>', `${injectHead}\n</head>`);
  html = html.replaceAll(
    '<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>',
    '<script src="native-bridge.js"></script>\n<script src="assets/supabase.js"></script>'
  );
  html = html.replaceAll(
    'createClient(SUPABASE_URL, SUPABASE_ANON_KEY)',
    'createClient(SUPABASE_URL, SUPABASE_ANON_KEY, window.IWAG_SUPABASE_OPTIONS)'
  );
  html = html.replace(
    "redirectTo: window.location.origin + '/reset.html'",
    "redirectTo: 'https://app.iwalkamongstgods.com/reset.html'"
  );
  html = html.replace(
    /async function signInWithGoogle\(\) \{[\s\S]*?\n\}/,
    "async function signInWithGoogle() { try { const { error } = await window.IWAG_IOS.signInWithGoogle(sb); if (error) throw error; window.location.href = 'index.html'; } catch (error) { showMsg(error.message || 'Google sign-in was not completed.'); } }"
  );
  if (name === 'index.html') {
    html = html.replace(
      'let musicAlbums = [];',
      `const IOS_HEALING_ALBUM = {
  id: 'ios-healing-frequencies',
  title: 'Healing Frequencies',
  subtitle: 'Restorative sound for calm, renewal and harmony.',
  description: 'Healing Frequencies remain available independently of the commercial song catalogue.',
  coming_soon: false,
  tracks: [
    { id: 'ios-healing-432hz', track_number: 1, title: '432Hz Heart Coherence', access_level: 'premium', description: 'Healing Frequencies — 432Hz', ios_healing: true },
    { id: 'ios-healing-528hz', track_number: 2, title: '528Hz Renewal Frequency', access_level: 'premium', description: 'Healing Frequencies — 528Hz', ios_healing: true },
    { id: 'ios-healing-639hz', track_number: 3, title: '639Hz Harmony Field', access_level: 'premium', description: 'Healing Frequencies — 639Hz', ios_healing: true }
  ]
};
let musicAlbums = [];`
    );
    html = html.replace(
      'musicAlbums = result.albums;',
      'musicAlbums = [...result.albums, IOS_HEALING_ALBUM];'
    );
    html = html.replace(
      /console\.error\('Music catalogue failed:', error\);[\s\S]*?musicStatus\('The catalogue could not be loaded\.'\);/,
      `console.error('Music catalogue failed:', error);
    musicAlbums = [IOS_HEALING_ALBUM];
    musicAlbumIndex = 0;
    renderMusicAlbumTabs();
    renderMusicAlbum();
    musicStatus('Commercial songs are temporarily unavailable; Healing Frequencies remain available.');`
    );
    html = html.replace(
      'async function requestMusicPlaybackUrl(track) {',
      `async function requestMusicPlaybackUrl(track) {
  if (track?.ios_healing) return requestHealing(track);`
    );
    html = html.replace(
      /async function signOut\(\) \{[\s\S]*?\r?\n\}/,
      `async function signOut() {
  await window.IWAG_IOS?.prepareSignOut?.();
  const { error } = await sb.auth.signOut();
  if (error) throw error;
  currentUser = null;
  currentProfile = null;
  natureAccessState = 'anonymous';
  window.location.href = 'login.html';
}`
    );
    html = html.replace(
      'async function loadProtectedNatureAudio(url, isCurrent) {',
      "async function loadProtectedNatureAudio(url, isCurrent) {\n  if (window.IWAG_IOS?.nativePlayback) return url;"
    );
  }
  html = html.replace('</body>', '<script src="ios-shell.js"></script>\n</body>');
  return html;
}

for (const name of ['index.html', 'login.html']) {
  const html = await readFile(path.join(production, name), 'utf8');
  await writeFile(path.join(output, name), mobile(name,transformHtml(name, html.replaceAll('\r\n','\n'))), 'utf8');
}

for (const name of ['manifest.json']) {
  await cp(path.join(production, name), path.join(output, name));
}
await cp(path.join(production, 'icons'), path.join(output, 'icons'), { recursive: true });
for (const name of ['native-bridge.js', 'ios-shell.js', 'ios-shell.css']) {
  await cp(path.join(source, name), path.join(output, name));
}

// Use a complete isolated environment or the original public IWAG configuration.
const {IWAG_STAGING_ORIGIN: web, IWAG_STAGING_REF: ref, IWAG_STAGING_PUBLISHABLE: key} = process.env;
if (web || ref || key) {
  if (!/^https:\/\/[a-z0-9-]+\.iwalkamongstgods\.com$/.test(web) ||
      web === 'https://app.iwalkamongstgods.com' || !/^[a-z0-9]{20}$/.test(ref) ||
      ref === 'nqdbnepxzzgagiebvesm' || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))
    throw Error('Invalid isolated test configuration');
  for(const name of ['index.html','login.html','native-bridge.js']) {
    const file=path.join(output,name);
    const content=(await readFile(file,'utf8'))
      .replaceAll('https://app.iwalkamongstgods.com',web)
      .replaceAll('nqdbnepxzzgagiebvesm',ref)
      .replaceAll(/sb_publishable_[A-Za-z0-9_-]+/g,key);
    await writeFile(file,content);
  }
  await writeFile(path.join(output,'staging.json'),JSON.stringify({host:new URL(web).hostname,supabase:ref+'.supabase.co'}));
}
console.log(`Built packaged IWAG web assets at ${output}`);

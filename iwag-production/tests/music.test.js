const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  MAX_SIGNED_URL_SECONDS,
  normalizeTrackId,
  requiresMembership,
  signedUrlTtlSeconds
} = require('../api/_lib/music');

test('music track IDs accept stable slugs and reject paths or arbitrary input', () => {
  assert.equal(normalizeTrackId('album-01-i-still-rise'), 'album-01-i-still-rise');
  assert.equal(normalizeTrackId(' ../../private.mp3 '), null);
  assert.equal(normalizeTrackId('/albums/track'), null);
  assert.equal(normalizeTrackId(null), null);
});

test('premium status comes from server-loaded metadata', () => {
  assert.equal(requiresMembership({ access_level: 'premium' }), true);
  assert.equal(requiresMembership({ access_level: 'free' }), false);
  for (const access_level of [undefined, null, '', 'Premium', ' premium ', 'subscriber', 0]) {
    assert.throws(
      () => requiresMembership({ access_level }),
      /Unsupported music access level/,
      String(access_level)
    );
  }
});

test('signed URLs cover normal playback but remain short lived', () => {
  assert.equal(signedUrlTtlSeconds({ durationSeconds: 240, periodEnd: null, nowSeconds: 1000 }), 1800);
  assert.equal(signedUrlTtlSeconds({ durationSeconds: 20_000, periodEnd: null, nowSeconds: 1000 }), MAX_SIGNED_URL_SECONDS);
});

test('premium URL lifetime never exceeds verified paid-through time', () => {
  assert.equal(signedUrlTtlSeconds({ durationSeconds: 240, periodEnd: 1120, nowSeconds: 1000 }), 120);
  assert.equal(signedUrlTtlSeconds({ durationSeconds: 240, periodEnd: 999, nowSeconds: 1000 }), 0);
});

test('playback endpoint re-reads track access, reuses authoritative entitlement, and signs Storage URLs', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'api', 'music-playback.js'), 'utf8');
  assert.match(source, /from\('music_tracks'\)/);
  assert.equal((source.match(/\.eq\('published', true\)/g) || []).length, 2);
  assert.match(source, /requiresMembership\(track\)/);
  assert.match(source, /verifiedEntitlement\(/);
  assert.match(source, /createSignedUrl\(track\.storage_object_path, expiresIn\)/);
  assert.doesNotMatch(source, /console\.error\([^\n]*(playbackUrl|signedUrl)/);
});

test('service worker bypasses persistent caches for signed private Music media', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
  assert.match(source, /storage\/v1\/object\/sign\/iwag-music-private\//);
  assert.match(source, /fetch\(request, \{ cache: 'no-store' \}\)/);
});

test('browser Music player contains no repository MP3 catalogue paths', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.doesNotMatch(source, /const tracks = \[/);
  assert.doesNotMatch(source, /Content\/music-meditations/);
  assert.match(source, /fetch\('\/api\/music-catalog'/);
  assert.match(source, /fetch\('\/api\/music-playback'/);
});

test('Album 1 seed is the authoritative Still I Rise ten-track sequence', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'sql', 'music-setup.sql'), 'utf8');
  const expected = [
    ['Still I Rise', 'free'],
    ['Leave the Weight Behind', 'premium'],
    ['One More Sunrise', 'premium'],
    ['You Are Not Alone', 'premium'],
    ['Through the Storm', 'premium'],
    ['Hold On', 'premium'],
    ['Grace Will Find You', 'premium'],
    ['Broken Isn’t Finished', 'premium'],
    ['Lift Your Eyes', 'premium'],
    ['Home', 'premium']
  ];
  const rows = [...source.matchAll(/\('album-01-[^']+', 'album-01', (\d+), '([^']+)', 'albums\/album-01-still-i-rise\/[^']+', \d+, '(free|premium)', true\)/g)]
    .map(match => [Number(match[1]), match[2], match[3]]);
  assert.deepEqual(rows, expected.map(([title, access], index) => [index + 1, title, access]));
  assert.doesNotMatch(source, /Crying In My Sleep|The Real Game/);
  assert.match(source, /delete from public\.music_tracks where album_id = 'album-01'/);
});

test('Album 1 production paths are normalized MP3 objects outside the repository', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'sql', 'music-setup.sql'), 'utf8');
  const paths = [...source.matchAll(/'(albums\/album-01-still-i-rise\/\d{2}-[^']+\.mp3)'/g)].map(match => match[1]);
  assert.equal(paths.length, 10);
  assert.equal(new Set(paths).size, 10);
  assert.equal(paths[0], 'albums/album-01-still-i-rise/01-still-i-rise.mp3');
  assert.equal(paths[9], 'albums/album-01-still-i-rise/10-home.mp3');
});

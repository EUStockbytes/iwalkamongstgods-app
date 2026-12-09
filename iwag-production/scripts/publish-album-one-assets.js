const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createClient } = require('@supabase/supabase-js');
const { MUSIC_ARTWORK_BUCKET, MUSIC_BUCKET } = require('../api/_lib/music');
const { inspect } = require('./inspect-mp3-duration');

const AUDIO_PREFIX = 'albums/album-01-still-i-rise';
const ARTWORK_PATH = `${AUDIO_PREFIX}/still-i-rise-cover.png`;
const TRACKS = [
  ['Still I RIse.mpeg', '01-still-i-rise.mp3', 256],
  ['Leave the Weight Behind.mpeg', '02-leave-the-weight-behind.mp3', 264],
  ['One More Sunrise.mp3', '03-one-more-sunrise.mp3', 224],
  ['You Are Not Alone.mp3', '04-you-are-not-alone.mp3', 243],
  ['Through the Storm.mp3', '05-through-the-storm.mp3', 268],
  ['Hold On.mp3', '06-hold-on.mp3', 234],
  ['Grace Will Find You.mp3', '07-grace-will-find-you.mp3', 249],
  ["Broke Isn't Finished.mp3", '08-broken-isnt-finished.mp3', 223],
  ['Lift Your Eyes.mp3', '09-lift-your-eyes.mp3', 238],
  ['Home.mp3', '10-home.mp3', 245]
];

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

async function uploadAndVerify(supabase, bucket, objectPath, sourcePath, contentType, cacheControl) {
  const source = fs.readFileSync(sourcePath);
  const { error: uploadError } = await supabase.storage.from(bucket).upload(objectPath, source, {
    contentType,
    cacheControl,
    upsert: true
  });
  if (uploadError) throw uploadError;

  const { data: downloaded, error: downloadError } = await supabase.storage.from(bucket).download(objectPath);
  if (downloadError) throw downloadError;
  const remote = Buffer.from(await downloaded.arrayBuffer());
  if (source.length !== remote.length || sha256(source) !== sha256(remote)) {
    throw new Error(`Uploaded object verification failed: ${bucket}/${objectPath}`);
  }
  return { bucket, path: objectPath, bytes: source.length, sha256: sha256(source) };
}

async function main() {
  const sourceDirectory = process.argv[2];
  const artworkSource = process.argv[3];
  if (!sourceDirectory || !artworkSource) {
    throw new Error('Usage: node scripts/publish-album-one-assets.js <audio-directory> <artwork-file>');
  }
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  }

  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const report = [];
  for (const [sourceName, destinationName, expectedSeconds] of TRACKS) {
    const sourcePath = path.join(sourceDirectory, sourceName);
    if (!fs.existsSync(sourcePath)) throw new Error(`Missing production source: ${sourcePath}`);
    const measured = inspect(sourcePath).durationSeconds;
    if (Math.round(measured) !== expectedSeconds) {
      throw new Error(`${sourceName} measured ${measured.toFixed(3)}s; expected ${expectedSeconds}s rounded.`);
    }
    const uploaded = await uploadAndVerify(
      supabase,
      MUSIC_BUCKET,
      `${AUDIO_PREFIX}/${destinationName}`,
      sourcePath,
      'audio/mpeg',
      '3600'
    );
    report.push({ ...uploaded, durationSeconds: measured });
  }

  report.push(await uploadAndVerify(
    supabase,
    MUSIC_ARTWORK_BUCKET,
    ARTWORK_PATH,
    artworkSource,
    'image/png',
    '31536000'
  ));
  console.log(JSON.stringify(report, null, 2));
}

if (require.main === module) {
  main().catch(error => {
    console.error('Album 1 asset publication failed:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { ARTWORK_PATH, AUDIO_PREFIX, TRACKS, uploadAndVerify };

const { createClient } = require('@supabase/supabase-js');
const { MUSIC_ARTWORK_BUCKET, MUSIC_BUCKET } = require('../api/_lib/music');

const supabaseUrl = process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !serviceRoleKey) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  process.exitCode = 1;
  return;
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false }
});
const audioBucketOptions = {
  public: false,
  fileSizeLimit: 200 * 1024 * 1024,
  allowedMimeTypes: ['audio/mpeg']
};
const artworkBucketOptions = {
  public: true,
  fileSizeLimit: 10 * 1024 * 1024,
  allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp']
};

async function ensureBucket(name, options) {
  const { data: existing, error: listError } = await supabase.storage.listBuckets();
  if (listError) throw listError;
  const bucket = (existing || []).find(candidate => candidate.id === name);
  const result = bucket
    ? await supabase.storage.updateBucket(name, options)
    : await supabase.storage.createBucket(name, options);
  if (result.error) throw result.error;
}

async function main() {
  await ensureBucket(MUSIC_BUCKET, audioBucketOptions);
  await ensureBucket(MUSIC_ARTWORK_BUCKET, artworkBucketOptions);
  console.log(`${MUSIC_BUCKET} is configured as a private MP3 bucket.`);
  console.log(`${MUSIC_ARTWORK_BUCKET} is configured as a public artwork bucket.`);
  console.log('Upload files with the object paths stored in public.music_tracks.');
}

main().catch(error => {
  console.error('Music storage setup failed:', error.message);
  process.exitCode = 1;
});

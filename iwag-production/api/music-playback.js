const Stripe = require('stripe');
const { createClient } = require('@supabase/supabase-js');
const { verifiedEntitlement } = require('./_lib/nature-entitlement');
const {
  MUSIC_BUCKET,
  normalizeTrackId,
  requiresMembership,
  signedUrlTtlSeconds
} = require('./_lib/music');

function noStore(res) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Vary', 'Authorization');
}

function bearerToken(req) {
  const authorization = req.headers.authorization || '';
  return authorization.startsWith('Bearer ') ? authorization.slice(7) : null;
}

module.exports = async function handler(req, res) {
  noStore(res);
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const trackId = normalizeTrackId(req.body?.trackId);
    if (!trackId) return res.status(400).json({ error: 'Invalid track request.' });

    const supabase = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY,
      { auth: { persistSession: false, autoRefreshToken: false } }
    );
    const { data: track, error: trackError } = await supabase
      .from('music_tracks')
      .select('id,album_id,title,storage_object_path,duration_seconds,access_level,published')
      .eq('id', trackId)
      .eq('published', true)
      .maybeSingle();
    if (trackError) throw trackError;
    if (!track) return res.status(404).json({ error: 'Track not found.' });

    const { data: album, error: albumError } = await supabase
      .from('music_albums')
      .select('id')
      .eq('id', track.album_id)
      .eq('published', true)
      .maybeSingle();
    if (albumError) throw albumError;
    if (!album) return res.status(404).json({ error: 'Track not found.' });

    let periodEnd = null;
    if (requiresMembership(track)) {
      const token = bearerToken(req);
      if (!token) return res.status(401).json({ error: 'Sign in is required.' });
      const { data, error } = await supabase.auth.getUser(token);
      if (error || !data?.user) return res.status(401).json({ error: 'Your sign-in has expired.' });

      const entitlement = await verifiedEntitlement({
        stripe: new Stripe(process.env.STRIPE_SECRET_KEY),
        supabase,
        user: data.user,
        priceIds: {
          monthly: process.env.STRIPE_MONTHLY_PRICE_ID,
          annual: process.env.STRIPE_ANNUAL_PRICE_ID
        }
      });
      if (!entitlement) {
        return res.status(403).json({
          entitled: false,
          error: 'An active Divine or Annual membership is required.'
        });
      }
      periodEnd = entitlement.periodEnd;
    }

    const expiresIn = signedUrlTtlSeconds({
      durationSeconds: track.duration_seconds,
      periodEnd
    });
    if (expiresIn < 1) return res.status(403).json({ error: 'Your paid-through period has ended.' });

    const { data: signed, error: signingError } = await supabase.storage
      .from(MUSIC_BUCKET)
      .createSignedUrl(track.storage_object_path, expiresIn);
    if (signingError || !signed?.signedUrl) throw signingError || new Error('No signed URL returned');

    return res.status(200).json({
      playbackUrl: signed.signedUrl,
      expiresAt: new Date((Math.floor(Date.now() / 1000) + expiresIn) * 1000).toISOString()
    });
  } catch (error) {
    console.error('IWAG MUSIC PLAYBACK FAILED', {
      name: error?.name || 'Error',
      code: error?.code || null
    });
    return res.status(500).json({ error: 'Music playback could not be prepared.' });
  }
};

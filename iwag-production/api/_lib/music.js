const MUSIC_BUCKET = 'iwag-music-private';
const MUSIC_ARTWORK_BUCKET = 'iwag-music-artwork';
const MAX_SIGNED_URL_SECONDS = 2 * 60 * 60;
const DEFAULT_TRACK_SECONDS = 5 * 60;
const PLAYBACK_GRACE_SECONDS = 15 * 60;
const SUPPORTED_ACCESS_LEVELS = new Set(['free', 'premium']);

function normalizeTrackId(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(normalized) ? normalized : null;
}

function requiresMembership(track) {
  const accessLevel = track?.access_level;
  if (!SUPPORTED_ACCESS_LEVELS.has(accessLevel)) {
    throw new TypeError('Unsupported music access level');
  }
  return accessLevel === 'premium';
}

function signedUrlTtlSeconds({ durationSeconds, periodEnd, nowSeconds = Math.floor(Date.now() / 1000) }) {
  const duration = Number(durationSeconds);
  const expectedPlayback = Number.isFinite(duration) && duration > 0
    ? duration + PLAYBACK_GRACE_SECONDS
    : DEFAULT_TRACK_SECONDS + PLAYBACK_GRACE_SECONDS;
  let ttl = Math.min(MAX_SIGNED_URL_SECONDS, Math.max(30 * 60, Math.ceil(expectedPlayback)));

  if (periodEnd !== null && periodEnd !== undefined) {
    const paidThrough = Number(periodEnd);
    if (!Number.isFinite(paidThrough)) return 0;
    ttl = Math.min(ttl, Math.floor(paidThrough - nowSeconds));
  }

  return Math.max(0, ttl);
}

module.exports = {
  MUSIC_BUCKET,
  MUSIC_ARTWORK_BUCKET,
  MAX_SIGNED_URL_SECONDS,
  normalizeTrackId,
  requiresMembership,
  signedUrlTtlSeconds
};

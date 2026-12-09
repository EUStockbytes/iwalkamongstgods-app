const { createClient } = require('@supabase/supabase-js');

function noStore(res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
}

module.exports = async function handler(req, res) {
  noStore(res);
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const supabase = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY,
      { auth: { persistSession: false, autoRefreshToken: false } }
    );

    const [{ data: albums, error: albumsError }, { data: tracks, error: tracksError }] = await Promise.all([
      supabase
        .from('music_albums')
        .select('id,title,subtitle,description,artwork_url,display_order,coming_soon')
        .eq('published', true)
        .order('display_order', { ascending: true }),
      supabase
        .from('music_tracks')
        .select('id,album_id,track_number,title,duration_seconds,access_level,description')
        .eq('published', true)
        .order('track_number', { ascending: true })
    ]);

    if (albumsError) throw albumsError;
    if (tracksError) throw tracksError;

    const publishedAlbumIds = new Set((albums || []).map(album => album.id));
    const catalog = (albums || []).map(album => ({
      ...album,
      tracks: (tracks || []).filter(track => track.album_id === album.id && publishedAlbumIds.has(track.album_id))
    }));

    return res.status(200).json({ albums: catalog });
  } catch (error) {
    console.error('IWAG MUSIC CATALOG FAILED:', error.message);
    return res.status(500).json({ error: 'The Music catalogue is temporarily unavailable.' });
  }
};

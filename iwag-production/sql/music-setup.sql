-- IWAG Music catalogue
-- Apply in the Supabase SQL Editor before publishing the Music UI.
-- Audio objects are created through the Storage API, not by writing to storage tables.

begin;

create table if not exists public.music_albums (
  id text primary key check (id ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  title text not null check (length(trim(title)) > 0),
  subtitle text,
  description text,
  artwork_url text,
  display_order integer not null default 0 check (display_order >= 0),
  published boolean not null default false,
  coming_soon boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.music_tracks (
  id text primary key check (id ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  album_id text not null references public.music_albums(id) on delete cascade,
  track_number integer not null check (track_number > 0),
  title text not null check (length(trim(title)) > 0),
  storage_object_path text not null check (
    length(trim(storage_object_path)) > 0
    and storage_object_path !~ '(^|/)\.\.(/|$)'
    and storage_object_path !~ '^/'
  ),
  duration_seconds integer check (duration_seconds is null or duration_seconds > 0),
  access_level text not null default 'premium' check (access_level in ('free', 'premium')),
  published boolean not null default false,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (album_id, track_number),
  unique (storage_object_path)
);

create index if not exists music_albums_release_order_idx
  on public.music_albums (published, display_order);
create index if not exists music_tracks_album_order_idx
  on public.music_tracks (album_id, published, track_number);

alter table public.music_albums enable row level security;
alter table public.music_tracks enable row level security;

-- The browser never queries these tables directly. The catalogue endpoint returns
-- only public display fields, while the service role keeps object paths server-only.
revoke all on table public.music_albums from anon, authenticated;
revoke all on table public.music_tracks from anon, authenticated;
grant select on table public.music_albums to service_role;
grant select on table public.music_tracks to service_role;

insert into public.music_albums (
  id, title, subtitle, description, artwork_url, display_order, published, coming_soon
) values (
  'album-01',
  'Still I Rise',
  'Music for hope, strength, reflection and renewal',
  'Ten songs for hope, strength, reflection and renewal.',
  'https://nqdbnepxzzgagiebvesm.supabase.co/storage/v1/object/public/iwag-music-artwork/albums/album-01-still-i-rise/still-i-rise-cover.png',
  1,
  true,
  false
)
on conflict (id) do update set
  title = excluded.title,
  subtitle = excluded.subtitle,
  description = excluded.description,
  artwork_url = excluded.artwork_url,
  display_order = excluded.display_order,
  published = excluded.published,
  coming_soon = excluded.coming_soon,
  updated_at = now();

-- Album 1 is replaced atomically as an authoritative ordered catalogue so stale
-- seed rows or earlier draft songs cannot survive alongside the production list.
delete from public.music_tracks where album_id = 'album-01';

insert into public.music_tracks (
  id, album_id, track_number, title, storage_object_path, duration_seconds, access_level, published
) values
  ('album-01-still-i-rise', 'album-01', 1, 'Still I Rise', 'albums/album-01-still-i-rise/01-still-i-rise.mp3', 256, 'free', true),
  ('album-01-leave-the-weight-behind', 'album-01', 2, 'Leave the Weight Behind', 'albums/album-01-still-i-rise/02-leave-the-weight-behind.mp3', 264, 'premium', true),
  ('album-01-one-more-sunrise', 'album-01', 3, 'One More Sunrise', 'albums/album-01-still-i-rise/03-one-more-sunrise.mp3', 224, 'premium', true),
  ('album-01-you-are-not-alone', 'album-01', 4, 'You Are Not Alone', 'albums/album-01-still-i-rise/04-you-are-not-alone.mp3', 243, 'premium', true),
  ('album-01-through-the-storm', 'album-01', 5, 'Through the Storm', 'albums/album-01-still-i-rise/05-through-the-storm.mp3', 268, 'premium', true),
  ('album-01-hold-on', 'album-01', 6, 'Hold On', 'albums/album-01-still-i-rise/06-hold-on.mp3', 234, 'premium', true),
  ('album-01-grace-will-find-you', 'album-01', 7, 'Grace Will Find You', 'albums/album-01-still-i-rise/07-grace-will-find-you.mp3', 249, 'premium', true),
  ('album-01-broken-isnt-finished', 'album-01', 8, 'Broken Isn’t Finished', 'albums/album-01-still-i-rise/08-broken-isnt-finished.mp3', 223, 'premium', true),
  ('album-01-lift-your-eyes', 'album-01', 9, 'Lift Your Eyes', 'albums/album-01-still-i-rise/09-lift-your-eyes.mp3', 238, 'premium', true),
  ('album-01-home', 'album-01', 10, 'Home', 'albums/album-01-still-i-rise/10-home.mp3', 245, 'premium', true);

commit;

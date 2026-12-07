create table if not exists public.mh_gif_library (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  gif_url text not null,
  label text not null default '',
  created_at timestamptz not null default now(),
  unique (owner_id, gif_url)
);
alter table public.mh_gif_library enable row level security;
revoke all on public.mh_gif_library from anon, authenticated;
grant all on public.mh_gif_library to service_role;
insert into public.mh_gif_library (owner_id, gif_url, label)
select owner_id, monster_gif_url, max(title)
from public.mh_tests
where monster_gif_url is not null and monster_gif_url <> ''
group by owner_id, monster_gif_url
on conflict (owner_id, gif_url) do nothing;
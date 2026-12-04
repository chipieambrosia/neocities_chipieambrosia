create table if not exists public.mh_group_duel_links (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  group_name text not null check (char_length(group_name) between 1 and 120),
  sheet_url text not null check (char_length(sheet_url) between 1 and 2048),
  updated_at timestamptz not null default now(),
  constraint mh_group_duel_links_owner_group_key unique (owner_id, group_name)
);

alter table public.mh_group_duel_links enable row level security;
revoke all on public.mh_group_duel_links from anon, authenticated;
grant all on public.mh_group_duel_links to service_role;

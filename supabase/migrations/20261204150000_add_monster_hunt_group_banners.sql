alter table public.mh_tests
  add column if not exists banner_url text;

create table if not exists public.mh_group_banners (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  group_name text not null check (char_length(group_name) between 1 and 120),
  banner_url text not null,
  created_at timestamptz not null default now()
);

create index if not exists mh_group_banners_owner_group_idx
  on public.mh_group_banners(owner_id, group_name, created_at desc);

alter table public.mh_group_banners enable row level security;
revoke all on public.mh_group_banners from anon, authenticated;
grant all on public.mh_group_banners to service_role;

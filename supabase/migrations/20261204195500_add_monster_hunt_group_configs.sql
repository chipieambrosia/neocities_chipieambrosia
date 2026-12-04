create table if not exists public.mh_group_configs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  group_name text not null check (char_length(group_name) between 1 and 120),
  students jsonb not null default '[]'::jsonb check (jsonb_typeof(students) = 'array'),
  group_avatar_url text,
  nickname_overrides jsonb not null default '{}'::jsonb check (jsonb_typeof(nickname_overrides) = 'object'),
  updated_at timestamptz not null default now(),
  constraint mh_group_configs_owner_group_key unique (owner_id, group_name)
);

alter table public.mh_group_configs enable row level security;
revoke all on public.mh_group_configs from anon, authenticated;
grant all on public.mh_group_configs to service_role;

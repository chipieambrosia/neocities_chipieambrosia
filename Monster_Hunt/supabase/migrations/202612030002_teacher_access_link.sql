create table if not exists public.mh_teacher_access (
  key_hash text primary key check (char_length(key_hash) = 64),
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.mh_teacher_access enable row level security;
revoke all on public.mh_teacher_access from anon, authenticated;
grant all on public.mh_teacher_access to service_role;

-- The personal access-link hash is provisioned separately and is never committed to this repository.

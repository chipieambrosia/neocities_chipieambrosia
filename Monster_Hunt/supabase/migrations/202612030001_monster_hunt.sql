create extension if not exists pgcrypto;

create table if not exists public.mh_teacher_allowlist (
  email text primary key,
  created_at timestamptz not null default now(),
  constraint mh_teacher_email_lowercase check (email = lower(email))
);

create table if not exists public.mh_tests (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 160),
  group_name text not null default '' check (char_length(group_name) <= 120),
  instructions text not null default '' check (char_length(instructions) <= 2000),
  source_sheet_url text not null,
  source_sheet_title text not null,
  source_gid bigint not null,
  monster_gif_url text,
  status text not null default 'published' check (status in ('published','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.mh_test_items (
  id uuid primary key default gen_random_uuid(),
  test_id uuid not null references public.mh_tests(id) on delete cascade,
  position integer not null check (position > 0),
  attack text not null check (char_length(attack) between 1 and 1000),
  block text not null check (char_length(block) between 1 and 500),
  acceptable_answers text[] not null default '{}',
  max_points numeric(5,2) not null default 1 check (max_points > 0 and max_points <= 10),
  unique(test_id, position)
);

create table if not exists public.mh_submissions (
  id uuid primary key default gen_random_uuid(),
  test_id uuid not null references public.mh_tests(id) on delete cascade,
  student_name text not null check (char_length(student_name) between 1 and 120),
  answers jsonb not null,
  automatic_scores jsonb not null,
  manual_scores jsonb not null default '{}'::jsonb,
  automatic_total numeric(7,2) not null,
  final_total numeric(7,2) not null,
  max_total numeric(7,2) not null,
  edit_token_hash text not null,
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.mh_submission_revisions (
  id bigint generated always as identity primary key,
  submission_id uuid not null references public.mh_submissions(id) on delete cascade,
  actor text not null check (actor in ('student','teacher')),
  old_answers jsonb not null,
  old_manual_scores jsonb not null default '{}'::jsonb,
  old_final_total numeric(7,2) not null,
  created_at timestamptz not null default now()
);

create index if not exists mh_tests_owner_created_idx on public.mh_tests(owner_id, created_at desc);
create index if not exists mh_items_test_position_idx on public.mh_test_items(test_id, position);
create index if not exists mh_submissions_test_created_idx on public.mh_submissions(test_id, submitted_at desc);
create index if not exists mh_submissions_edit_hash_idx on public.mh_submissions(edit_token_hash);
create index if not exists mh_revisions_submission_idx on public.mh_submission_revisions(submission_id, created_at desc);

alter table public.mh_teacher_allowlist enable row level security;
alter table public.mh_tests enable row level security;
alter table public.mh_test_items enable row level security;
alter table public.mh_submissions enable row level security;
alter table public.mh_submission_revisions enable row level security;

revoke all on public.mh_teacher_allowlist, public.mh_tests, public.mh_test_items,
  public.mh_submissions, public.mh_submission_revisions from anon, authenticated;
grant all on public.mh_teacher_allowlist, public.mh_tests, public.mh_test_items,
  public.mh_submissions, public.mh_submission_revisions to service_role;
grant usage, select on sequence public.mh_submission_revisions_id_seq to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('mh-gifs', 'mh-gifs', true, 3145728, array['image/gif'])
on conflict (id) do update set public = true, file_size_limit = 3145728,
  allowed_mime_types = array['image/gif'];

-- Student-visible GIFs are non-sensitive assets; uploads are performed only by the authenticated server function.
create policy mh_gifs_public_read on storage.objects
  for select to public using (bucket_id = 'mh-gifs');

-- The owner selected the Google account address for the teacher allowlist.
insert into public.mh_teacher_allowlist(email)
values ('chipie.ambrosia@gmail.com')
on conflict (email) do nothing;

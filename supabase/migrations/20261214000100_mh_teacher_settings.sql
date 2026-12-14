create table if not exists public.mh_teacher_settings (
  owner_id uuid primary key,
  grade_config jsonb not null default '{"mode":"points","rounding":false,"rules":[{"min":0,"grade":1},{"min":7,"grade":2},{"min":9,"grade":3},{"min":11,"grade":4},{"min":13,"grade":5}]}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.mh_teacher_settings enable row level security;
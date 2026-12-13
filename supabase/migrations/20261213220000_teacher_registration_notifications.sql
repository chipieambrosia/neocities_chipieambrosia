alter table public.mh_teacher_allowlist
  add column if not exists notification_sent_at timestamptz;

update public.mh_teacher_allowlist
set notification_sent_at = coalesce(created_at, now())
where notification_sent_at is null;

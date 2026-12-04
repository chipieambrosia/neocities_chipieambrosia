alter table public.mh_test_items
  add column if not exists task_image_url text,
  add column if not exists task_image_position text;

create or replace function public.mh_replace_test_items(p_test_id uuid, p_items jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_item jsonb;
begin
  delete from public.mh_test_items where test_id = p_test_id;
  for v_item in select value from jsonb_array_elements(p_items) as items(value) loop
    insert into public.mh_test_items (
      test_id, position, attack, block, acceptable_answers, max_points,
      task_label, question_type, choices, task_image_url, task_image_position
    ) values (
      p_test_id,
      (v_item->>'position')::integer,
      v_item->>'attack',
      v_item->>'block',
      array(select jsonb_array_elements_text(coalesce(v_item->'acceptable_answers', '[]'::jsonb))),
      coalesce((v_item->>'max_points')::numeric, 1),
      coalesce(v_item->>'task_label', ''),
      coalesce(v_item->>'question_type', 'short'),
      coalesce(v_item->'choices', '[]'::jsonb),
      nullif(v_item->>'task_image_url', ''),
      nullif(v_item->>'task_image_position', '')
    );
  end loop;
end;
$$;

revoke all on function public.mh_replace_test_items(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.mh_replace_test_items(uuid, jsonb) to service_role;

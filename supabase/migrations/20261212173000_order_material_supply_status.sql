begin;

alter table public.order_materials
  add column if not exists is_ordered boolean,
  add column if not exists is_received boolean;

update public.order_materials
set is_ordered = false
where is_ordered is null;

update public.order_materials
set is_received = false
where is_received is null;

update public.order_materials
set is_received = false
where is_ordered = false and is_received = true;

alter table public.order_materials
  alter column is_ordered set default false,
  alter column is_ordered set not null,
  alter column is_received set default false,
  alter column is_received set not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'order_materials_received_requires_order'
      and conrelid = 'public.order_materials'::regclass
  ) then
    alter table public.order_materials
      add constraint order_materials_received_requires_order
      check (not is_received or is_ordered);
  end if;
end $$;

notify pgrst, 'reload schema';

commit;

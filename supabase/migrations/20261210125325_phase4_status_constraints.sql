begin;

alter table public.orders
  add column if not exists source_order_id uuid references public.orders(id),
  add column if not exists source_sample_id uuid references public.samples(id),
  add column if not exists completed_at timestamptz;

alter table public.samples
  add column if not exists source_order_id uuid references public.orders(id),
  add column if not exists source_sample_id uuid references public.samples(id),
  add column if not exists completed_at timestamptz;

update public.orders
set status = case
  when status in ('Bekliyor') then 'Bekliyor'
  when status in ('Üretimde', 'Paketlemede') then 'Üretimde'
  when status in ('Boyada', 'Boyanıyor') then 'Boyada'
  when status in ('Sevke Hazır') then 'Sevke Hazır'
  when status in ('Sevk Edildi') then 'Sevk Edildi'
  when status in ('Üretim Tamamlandı', 'Tamamlandı') then 'Üretim Tamamlandı'
  else 'Bekliyor'
end
where status is distinct from case
  when status in ('Bekliyor') then 'Bekliyor'
  when status in ('Üretimde', 'Paketlemede') then 'Üretimde'
  when status in ('Boyada', 'Boyanıyor') then 'Boyada'
  when status in ('Sevke Hazır') then 'Sevke Hazır'
  when status in ('Sevk Edildi') then 'Sevk Edildi'
  when status in ('Üretim Tamamlandı', 'Tamamlandı') then 'Üretim Tamamlandı'
  else 'Bekliyor'
end;

update public.samples
set status = case
  when status in ('Bekliyor') then 'Bekliyor'
  when status in ('Üretimde', 'Paketlemede') then 'Üretimde'
  when status in ('Boyada', 'Boyanıyor') then 'Boyada'
  when status in ('Sevke Hazır') then 'Sevke Hazır'
  when status in ('Sevk Edildi') then 'Sevk Edildi'
  when status in ('Üretim Tamamlandı', 'Tamamlandı') then 'Üretim Tamamlandı'
  else 'Bekliyor'
end
where status is distinct from case
  when status in ('Bekliyor') then 'Bekliyor'
  when status in ('Üretimde', 'Paketlemede') then 'Üretimde'
  when status in ('Boyada', 'Boyanıyor') then 'Boyada'
  when status in ('Sevke Hazır') then 'Sevke Hazır'
  when status in ('Sevk Edildi') then 'Sevk Edildi'
  when status in ('Üretim Tamamlandı', 'Tamamlandı') then 'Üretim Tamamlandı'
  else 'Bekliyor'
end;

do $$
declare
  row record;
begin
  for row in
    select n.nspname as schema_name,
           c.relname as table_name,
           con.conname as constraint_name
    from pg_constraint con
    join pg_class c on c.oid = con.conrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in ('orders', 'samples')
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%status%'
  loop
    execute format(
      'alter table %I.%I drop constraint %I',
      row.schema_name,
      row.table_name,
      row.constraint_name
    );
  end loop;
end $$;

alter table public.orders
  add constraint orders_status_check
  check (status is null or status in (
    'Bekliyor',
    'Üretimde',
    'Boyada',
    'Sevke Hazır',
    'Sevk Edildi',
    'Üretim Tamamlandı'
  ));

alter table public.samples
  add constraint samples_status_check
  check (status is null or status in (
    'Bekliyor',
    'Üretimde',
    'Boyada',
    'Sevke Hazır',
    'Sevk Edildi',
    'Üretim Tamamlandı'
  ));

commit;

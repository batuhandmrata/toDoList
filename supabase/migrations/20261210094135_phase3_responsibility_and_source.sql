begin;

alter table public.orders
  add column if not exists source_order_id uuid references public.orders(id),
  add column if not exists source_sample_id uuid references public.samples(id);

alter table public.samples
  add column if not exists source_order_id uuid references public.orders(id),
  add column if not exists source_sample_id uuid references public.samples(id);

update public.orders
set status = 'Boyada'
where status in ('Boyanıyor', 'Boyada');

update public.orders
set status = 'Üretimde'
where status = 'Paketlemede';

update public.orders
set status = 'Üretim Tamamlandı'
where status = 'Tamamlandı';

update public.samples
set status = 'Boyada'
where status in ('Boyanıyor', 'Boyada');

update public.samples
set status = 'Üretimde'
where status = 'Paketlemede';

update public.samples
set status = 'Üretim Tamamlandı'
where status = 'Tamamlandı';

do $$
declare
  constraint_name text;
  allowed_statuses text := 'Bekliyor,Üretimde,Boyada,Sevke Hazır,Sevk Edildi,Üretim Tamamlandı';
begin
  for constraint_name in
    select c.conname
    from pg_constraint c
    where c.conrelid in ('public.orders'::regclass, 'public.samples'::regclass)
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%status%'
  loop
    execute format('alter table %s drop constraint %I', (
      select n.nspname || '.' || cl.relname
      from pg_constraint cc
      join pg_class cl on cl.oid = cc.conrelid
      join pg_namespace n on n.oid = cl.relnamespace
      where cc.conname = constraint_name
        and cc.conrelid in ('public.orders'::regclass, 'public.samples'::regclass)
      limit 1
    ), constraint_name);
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

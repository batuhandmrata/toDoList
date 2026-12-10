begin;

alter table public.order_materials
  add column if not exists is_ordered boolean not null default false,
  add column if not exists is_received boolean not null default false;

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

update public.orders
set status = 'Paketlemede'
where lower(trim(coalesce(status, ''))) in ('paketleme', 'paketleniyor', 'paket');

update public.samples
set status = 'Paketlemede'
where lower(trim(coalesce(status, ''))) in ('paketleme', 'paketleniyor', 'paket');

update public.orders
set status = 'Üretim Tamamlandı'
where trim(coalesce(status, '')) in ('Tamamlandı');

update public.samples
set status = 'Üretim Tamamlandı'
where trim(coalesce(status, '')) in ('Tamamlandı');

do $$
declare
  row record;
begin
  for row in
    select n.nspname as schema_name, c.relname as table_name, con.conname
    from pg_constraint con
    join pg_class c on c.oid = con.conrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in ('orders', 'samples')
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%status%'
  loop
    execute format('alter table %I.%I drop constraint %I',
      row.schema_name, row.table_name, row.conname);
  end loop;
end $$;

alter table public.orders
  add constraint orders_status_check
  check (status is null or status in (
    'Bekliyor',
    'Üretimde',
    'Boyada',
    'Paketlemede',
    'Sevke Hazır',
    'Sevk Edildi',
    'Üretim Tamamlandı',
    'Tamamlandı'
  ));

alter table public.samples
  add constraint samples_status_check
  check (status is null or status in (
    'Bekliyor',
    'Üretimde',
    'Boyada',
    'Paketlemede',
    'Sevke Hazır',
    'Sevk Edildi',
    'Üretim Tamamlandı',
    'Tamamlandı'
  ));

alter table public.record_attachments enable row level security;

insert into storage.buckets (id, name, public)
values ('mod-display-documents', 'mod-display-documents', false)
on conflict (id) do update set public = false;

commit;

begin;

-- 1. orders ve samples tamamlama / adet sütunlarını güvenle ekle
alter table public.orders
  add column if not exists completed_at timestamptz,
  add column if not exists produced_qty integer not null default 0,
  add column if not exists painted_qty integer not null default 0,
  add column if not exists ready_to_ship_qty integer not null default 0,
  add column if not exists shipped_qty integer not null default 0;

alter table public.samples
  add column if not exists completed_at timestamptz;

-- 2. production_logs soft-delete, düzenleme ve sevkiyat alanlarını güvenle ekle
alter table public.production_logs
  add column if not exists is_deleted boolean not null default false,
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid,
  add column if not exists edited_at timestamptz,
  add column if not exists edited_by uuid,
  add column if not exists action_type text,
  add column if not exists status_from text,
  add column if not exists status_to text,
  add column if not exists shipped_qty integer,
  add column if not exists shipped_at date;

-- 3. Eski status ve adet CHECK constraint'lerini kaldır (veri kaybı olmadan normalize edebilmek için)
do $$
declare
  constraint_row record;
begin
  for constraint_row in
    select n.nspname as schema_name, c.relname as table_name, con.conname
    from pg_constraint con
    join pg_class c on c.oid = con.conrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in ('orders', 'samples')
      and con.contype = 'c'
      and (
        pg_get_constraintdef(con.oid) ilike '%status%'
        or con.conname = 'orders_production_qty_check'
      )
  loop
    execute format(
      'alter table %I.%I drop constraint %I',
      constraint_row.schema_name,
      constraint_row.table_name,
      constraint_row.conname
    );
  end loop;
end $$;

alter table public.production_logs
  drop constraint if exists production_logs_shipped_qty_check;

-- 4. Mevcut kayıtların durumlarını yeni 5 durum modeline güvenle dönüştür
update public.orders
set status = case
  when btrim(coalesce(status, '')) = 'Bekliyor' then 'Bekliyor'
  when lower(btrim(coalesce(status, ''))) in ('üretimde', 'paketlemede', 'paketleme', 'paketleniyor', 'paket') then 'Üretimde'
  when lower(btrim(coalesce(status, ''))) in ('boyada', 'boyanıyor') then 'Boyada'
  when lower(btrim(coalesce(status, ''))) = 'sevke hazır' then 'Sevke Hazır'
  when lower(btrim(coalesce(status, ''))) = 'sevk edildi' then 'Sevk Edildi'
  when lower(btrim(coalesce(status, ''))) in ('üretim tamamlandı', 'tamamlandı') then
    case
      when coalesce(is_completed, false) then 'Sevk Edildi'
      else 'Sevke Hazır'
    end
  else 'Bekliyor'
end
where status is distinct from case
  when btrim(coalesce(status, '')) = 'Bekliyor' then 'Bekliyor'
  when lower(btrim(coalesce(status, ''))) in ('üretimde', 'paketlemede', 'paketleme', 'paketleniyor', 'paket') then 'Üretimde'
  when lower(btrim(coalesce(status, ''))) in ('boyada', 'boyanıyor') then 'Boyada'
  when lower(btrim(coalesce(status, ''))) = 'sevke hazır' then 'Sevke Hazır'
  when lower(btrim(coalesce(status, ''))) = 'sevk edildi' then 'Sevk Edildi'
  when lower(btrim(coalesce(status, ''))) in ('üretim tamamlandı', 'tamamlandı') then
    case
      when coalesce(is_completed, false) then 'Sevk Edildi'
      else 'Sevke Hazır'
    end
  else 'Bekliyor'
end;

update public.samples
set status = case
  when btrim(coalesce(status, '')) = 'Bekliyor' then 'Bekliyor'
  when lower(btrim(coalesce(status, ''))) in ('üretimde', 'paketlemede', 'paketleme', 'paketleniyor', 'paket') then 'Üretimde'
  when lower(btrim(coalesce(status, ''))) in ('boyada', 'boyanıyor') then 'Boyada'
  when lower(btrim(coalesce(status, ''))) = 'sevke hazır' then 'Sevke Hazır'
  when lower(btrim(coalesce(status, ''))) = 'sevk edildi' then 'Sevk Edildi'
  when lower(btrim(coalesce(status, ''))) in ('üretim tamamlandı', 'tamamlandı') then
    case
      when coalesce(is_completed, false) then 'Sevk Edildi'
      else 'Sevke Hazır'
    end
  else 'Bekliyor'
end
where status is distinct from case
  when btrim(coalesce(status, '')) = 'Bekliyor' then 'Bekliyor'
  when lower(btrim(coalesce(status, ''))) in ('üretimde', 'paketlemede', 'paketleme', 'paketleniyor', 'paket') then 'Üretimde'
  when lower(btrim(coalesce(status, ''))) in ('boyada', 'boyanıyor') then 'Boyada'
  when lower(btrim(coalesce(status, ''))) = 'sevke hazır' then 'Sevke Hazır'
  when lower(btrim(coalesce(status, ''))) = 'sevk edildi' then 'Sevk Edildi'
  when lower(btrim(coalesce(status, ''))) in ('üretim tamamlandı', 'tamamlandı') then
    case
      when coalesce(is_completed, false) then 'Sevk Edildi'
      else 'Sevke Hazır'
    end
  else 'Bekliyor'
end;

-- 5. Boş adet alanlarını varsayılan 0 ile güvenle doldur
update public.orders
set
  produced_qty = coalesce(produced_qty, 0),
  painted_qty = coalesce(painted_qty, 0),
  ready_to_ship_qty = coalesce(ready_to_ship_qty, 0),
  shipped_qty = coalesce(shipped_qty, 0)
where produced_qty is null
   or painted_qty is null
   or ready_to_ship_qty is null
   or shipped_qty is null;

-- Mevcut sevkiyat kayıtları varsa orders.shipped_qty ile tutarlı hale getir
update public.orders o
set shipped_qty = s.total_shipped
from (
  select
    order_id,
    coalesce(sum(shipped_qty), 0)::integer as total_shipped
  from public.production_logs
  where order_id is not null
    and action_type = 'shipment'
    and coalesce(is_deleted, false) = false
  group by order_id
) s
where o.id = s.order_id
  and o.shipped_qty is distinct from s.total_shipped;

-- 6. Yeni 5 durum ve adet kuralları CHECK constraint'leri
alter table public.orders
  add constraint orders_status_check
  check (
    status is null
    or status in (
      'Bekliyor',
      'Üretimde',
      'Boyada',
      'Sevke Hazır',
      'Sevk Edildi'
    )
  );

alter table public.samples
  add constraint samples_status_check
  check (
    status is null
    or status in (
      'Bekliyor',
      'Üretimde',
      'Boyada',
      'Sevke Hazır',
      'Sevk Edildi'
    )
  );

alter table public.orders
  add constraint orders_production_qty_check
  check (
    produced_qty >= 0
    and produced_qty <= quantity
    and painted_qty >= 0
    and painted_qty <= produced_qty
    and ready_to_ship_qty >= 0
    and shipped_qty >= 0
    and shipped_qty <= quantity
    and shipped_qty <= ready_to_ship_qty
  );

alter table public.production_logs
  add constraint production_logs_shipped_qty_check
  check (shipped_qty is null or shipped_qty > 0);

-- 7. Sade durum güncelleme fonksiyonu (not zorunluluğu olmadan)
create or replace function public.update_record_status(
  p_type text,
  p_record_id uuid,
  p_status text
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_author_id uuid := auth.uid();
  v_now timestamptz := now();
  v_row jsonb;
begin
  if v_author_id is null then
    raise exception 'Bu işlem için oturum açmanız gerekiyor.'
      using errcode = '42501';
  end if;

  if p_type not in ('orders', 'samples') then
    raise exception 'Geçersiz kayıt türü.';
  end if;

  if p_status is null or p_status not in (
    'Bekliyor',
    'Üretimde',
    'Boyada',
    'Sevke Hazır',
    'Sevk Edildi'
  ) then
    raise exception 'Geçersiz üretim durumu: %', coalesce(p_status, 'NULL')
      using errcode = '23514';
  end if;

  if p_type = 'orders' then
    update public.orders
    set
      status = p_status,
      is_completed = (p_status = 'Sevk Edildi'),
      completed_at = case
        when p_status = 'Sevk Edildi' then coalesce(completed_at, v_now)
        else null
      end,
      updated_at = v_now
    where id = p_record_id
    returning to_jsonb(orders.*) into v_row;

    if not found then
      raise exception 'Sipariş bulunamadı.';
    end if;
  else
    update public.samples
    set
      status = p_status,
      is_completed = (p_status = 'Sevk Edildi'),
      completed_at = case
        when p_status = 'Sevk Edildi' then coalesce(completed_at, v_now)
        else null
      end,
      updated_at = v_now
    where id = p_record_id
    returning to_jsonb(samples.*) into v_row;

    if not found then
      raise exception 'Numune bulunamadı.';
    end if;
  end if;

  return v_row;
end;
$$;

-- Eski imza ile uyumluluk için 5 durumlu update_production_status
create or replace function public.update_production_status(
  p_type text,
  p_record_id uuid,
  p_status text,
  p_note text default '',
  p_author_id uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_author_id uuid := auth.uid();
  v_row jsonb;
  v_note text := btrim(coalesce(p_note, ''));
  v_now timestamptz := now();
begin
  v_row := public.update_record_status(p_type, p_record_id, p_status);

  if v_note <> '' then
    if p_type = 'orders' then
      insert into public.production_logs (
        order_id, description, author_id, created_at, is_deleted, action_type, status_to
      )
      values (
        p_record_id, v_note, v_author_id, v_now, false, 'note', p_status
      );
    else
      insert into public.production_logs (
        sample_id, description, author_id, created_at, is_deleted, action_type, status_to
      )
      values (
        p_record_id, v_note, v_author_id, v_now, false, 'note', p_status
      );
    end if;
  end if;

  return v_row;
end;
$$;

-- 8. Aşama bazlı adet güncelleme fonksiyonu
create or replace function public.update_order_stage_quantities(
  p_order_id uuid,
  p_produced_qty integer,
  p_painted_qty integer,
  p_ready_to_ship_qty integer
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_author_id uuid := auth.uid();
  v_order public.orders%rowtype;
  v_row jsonb;
begin
  if v_author_id is null then
    raise exception 'Bu işlem için oturum açmanız gerekiyor.'
      using errcode = '42501';
  end if;

  select *
  into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Sipariş bulunamadı.';
  end if;

  if p_produced_qty is null or p_painted_qty is null or p_ready_to_ship_qty is null then
    raise exception 'Tüm adet alanları sayı olmalıdır.'
      using errcode = '23514';
  end if;

  if p_produced_qty < 0 or p_painted_qty < 0 or p_ready_to_ship_qty < 0 then
    raise exception 'Negatif adet girilemez.'
      using errcode = '23514';
  end if;

  if p_produced_qty > v_order.quantity then
    raise exception 'Üretilen miktar sipariş miktarını (%) geçemez.', v_order.quantity
      using errcode = '23514';
  end if;

  if p_painted_qty > p_produced_qty then
    raise exception 'Boyanan miktar üretilen miktarı (%) geçemez.', p_produced_qty
      using errcode = '23514';
  end if;

  if v_order.shipped_qty > p_ready_to_ship_qty then
    raise exception 'Sevke hazır miktar toplam sevk edilen miktardan (%) küçük olamaz.', v_order.shipped_qty
      using errcode = '23514';
  end if;

  update public.orders
  set
    produced_qty = p_produced_qty,
    painted_qty = p_painted_qty,
    ready_to_ship_qty = p_ready_to_ship_qty,
    updated_at = now()
  where id = p_order_id
  returning to_jsonb(orders.*) into v_row;

  return v_row;
end;
$$;

-- 9. Yeni sevkiyat kaydı ekleme fonksiyonu (orders.shipped_qty sevkiyat kayıtlarından hesaplanır)
create or replace function public.add_order_shipment(
  p_order_id uuid,
  p_shipped_qty integer,
  p_shipped_at date default null,
  p_note text default ''
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_author_id uuid := auth.uid();
  v_order public.orders%rowtype;
  v_now timestamptz := now();
  v_ship_date date := coalesce(p_shipped_at, (v_now at time zone 'Europe/Istanbul')::date);
  v_clean_note text := btrim(coalesce(p_note, ''));
  v_total_shipped integer;
  v_shipment_row jsonb;
  v_order_row jsonb;
begin
  if v_author_id is null then
    raise exception 'Bu işlem için oturum açmanız gerekiyor.'
      using errcode = '42501';
  end if;

  if p_shipped_qty is null or p_shipped_qty <= 0 then
    raise exception 'Sevk edilen adet 0''dan büyük bir tam sayı olmalıdır.'
      using errcode = '23514';
  end if;

  select *
  into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Sipariş bulunamadı.';
  end if;

  insert into public.production_logs (
    order_id,
    description,
    author_id,
    created_at,
    is_deleted,
    action_type,
    shipped_qty,
    shipped_at
  )
  values (
    p_order_id,
    v_clean_note,
    v_author_id,
    v_now,
    false,
    'shipment',
    p_shipped_qty,
    v_ship_date
  )
  returning to_jsonb(production_logs.*) into v_shipment_row;

  select coalesce(sum(shipped_qty), 0)::integer
  into v_total_shipped
  from public.production_logs
  where order_id = p_order_id
    and action_type = 'shipment'
    and coalesce(is_deleted, false) = false;

  if v_total_shipped > v_order.ready_to_ship_qty then
    raise exception 'Toplam sevk edilen miktar (%) sevke hazır miktarı (%) geçemez.', v_total_shipped, v_order.ready_to_ship_qty
      using errcode = '23514';
  end if;

  if v_total_shipped > v_order.quantity then
    raise exception 'Toplam sevk edilen miktar (%) sipariş miktarını (%) geçemez.', v_total_shipped, v_order.quantity
      using errcode = '23514';
  end if;

  update public.orders
  set
    shipped_qty = v_total_shipped,
    updated_at = v_now
  where id = p_order_id
  returning to_jsonb(orders.*) into v_order_row;

  return jsonb_build_object(
    'order', v_order_row,
    'shipment', v_shipment_row
  );
end;
$$;

-- 10. Sevkiyat kaydını soft-delete edip toplam sevk miktarını yeniden hesaplama fonksiyonu
create or replace function public.soft_delete_order_shipment(
  p_log_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_author_id uuid := auth.uid();
  v_now timestamptz := now();
  v_order_id uuid;
  v_total_shipped integer;
  v_order_row jsonb;
begin
  if v_author_id is null then
    raise exception 'Bu işlem için oturum açmanız gerekiyor.'
      using errcode = '42501';
  end if;

  select order_id
  into v_order_id
  from public.production_logs
  where id = p_log_id
    and action_type = 'shipment'
    and coalesce(is_deleted, false) = false
  for update;

  if not found or v_order_id is null then
    raise exception 'Sevkiyat kaydı bulunamadı.';
  end if;

  perform 1
  from public.orders
  where id = v_order_id
  for update;

  update public.production_logs
  set
    is_deleted = true,
    deleted_at = v_now,
    deleted_by = v_author_id
  where id = p_log_id;

  select coalesce(sum(shipped_qty), 0)::integer
  into v_total_shipped
  from public.production_logs
  where order_id = v_order_id
    and action_type = 'shipment'
    and coalesce(is_deleted, false) = false;

  update public.orders
  set
    shipped_qty = v_total_shipped,
    updated_at = v_now
  where id = v_order_id
  returning to_jsonb(orders.*) into v_order_row;

  return v_order_row;
end;
$$;

grant execute on function public.update_record_status(text, uuid, text) to authenticated;
grant execute on function public.update_production_status(text, uuid, text, text, uuid) to authenticated;
grant execute on function public.update_order_stage_quantities(uuid, integer, integer, integer) to authenticated;
grant execute on function public.add_order_shipment(uuid, integer, date, text) to authenticated;
grant execute on function public.soft_delete_order_shipment(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;

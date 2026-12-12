begin;

-- Do not replay older production migrations: they also rewrite sample statuses.
alter table public.orders
  add column if not exists completed_at timestamptz,
  add column if not exists produced_qty integer not null default 0,
  add column if not exists painted_qty integer not null default 0,
  add column if not exists ready_to_ship_qty integer not null default 0,
  add column if not exists shipped_qty integer not null default 0;
alter table public.samples add column if not exists completed_at timestamptz;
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

-- Stop rather than invent shipments or discard inconsistent historical quantities.
do $$
declare
  inconsistent_count bigint;
begin
  if exists (
    select 1 from public.orders
    where status is not null and btrim(status) <> ''
      and status not in ('Bekliyor', 'Üretimde', 'Boyada', 'Boyanıyor', 'Paketlemede',
                         'Paketleme', 'Paketleniyor', 'Paket', 'Üretim Tamamlandı',
                         'Tamamlandı', 'Sevke Hazır', 'Sevk Edildi')
  ) then
    raise exception 'Tanınmayan sipariş durumu var. Migration öncesinde durumları inceleyin.';
  end if;
  select count(*) into inconsistent_count
  from public.orders o
  left join (
    select order_id, sum(shipped_qty) as total
    from public.production_logs
    where action_type = 'shipment' and not coalesce(is_deleted, false)
    group by order_id
  ) s on s.order_id = o.id
  where (coalesce(o.shipped_qty, 0) <> 0 and o.shipped_qty <> coalesce(s.total, 0))
     or o.quantity is null or o.quantity < 1
     or o.produced_qty is null or o.painted_qty is null or o.ready_to_ship_qty is null
     or o.produced_qty < 0 or o.produced_qty > o.quantity
     or o.painted_qty < 0 or o.painted_qty > o.produced_qty
     or o.ready_to_ship_qty < 0 or o.ready_to_ship_qty > o.painted_qty
     or coalesce(s.total, 0) > o.ready_to_ship_qty
     or coalesce(s.total, 0) > o.quantity;
  if inconsistent_count > 0 then
    raise exception '% siparişte mevcut adetler veya sevkiyat toplamı tutarsız. Verileri silmeden önce tanılama sorgusuyla inceleyin.', inconsistent_count;
  end if;

  if exists (
    select 1 from public.production_logs
    where action_type = 'shipment'
      and (order_id is null or sample_id is not null or shipped_qty is null
           or shipped_qty <= 0 or shipped_at is null)
  ) then
    raise exception 'Eksik veya geçersiz sevkiyat kayıtları var. Migration öncesinde kayıtları inceleyin.';
  end if;
end $$;

-- Preserve the previous completion flag before reconciling it with shipments.
insert into public.production_logs
  (order_id, description, author_id, created_at, is_deleted, action_type)
select o.id,
       'Önceki sistemde tamamlanmış olarak işaretliydi. Önceki durum: '
       || coalesce(o.status, 'belirtilmemiş')
       || '. Önceki tamamlanma zamanı: '
       || coalesce(to_char(o.completed_at at time zone 'Europe/Istanbul', 'DD.MM.YYYY HH24:MI'), 'belirtilmemiş')
       || '. Tam sevkiyat kaydı bulunmadığından sipariş tekrar açık duruma alındı.',
       null, now(), false, 'legacy_completion'
from public.orders o
left join (
  select order_id, sum(shipped_qty) as total from public.production_logs
  where action_type = 'shipment' and not coalesce(is_deleted, false)
  group by order_id
) s on s.order_id = o.id
where o.is_completed
  and (o.status is distinct from 'Sevk Edildi' or coalesce(s.total, 0) <> o.quantity);

do $$
declare
  c record;
begin
  for c in
    select con.conname
    from pg_constraint con
    join pg_attribute a on a.attrelid = con.conrelid and a.attname = 'status'
    where con.conrelid = 'public.orders'::regclass
      and con.contype = 'c' and con.conkey = array[a.attnum]::smallint[]
  loop
    execute format('alter table public.orders drop constraint %I', c.conname);
  end loop;
end $$;

update public.orders
set status = case
  when status is null or btrim(status) = '' then 'Bekliyor'
  when status in ('Paketlemede', 'Paketleme', 'Paketleniyor', 'Paket') then 'Üretimde'
  when status = 'Boyanıyor' then 'Boyada'
  when status in ('Üretim Tamamlandı', 'Tamamlandı') then 'Sevke Hazır'
  else status
end
where status is null or btrim(status) = ''
   or status in ('Paketlemede', 'Paketleme', 'Paketleniyor', 'Paket',
                 'Boyanıyor', 'Üretim Tamamlandı', 'Tamamlandı');

-- A legacy completed status is not evidence that the whole order was shipped.
update public.orders o
set status = case when o.status = 'Sevk Edildi' and coalesce(s.total, 0) < o.quantity
                  then 'Sevke Hazır' else o.status end,
    is_completed = coalesce(o.status = 'Sevk Edildi' and coalesce(s.total, 0) = o.quantity, false),
    shipped_qty = coalesce(s.total, 0)::integer
from (
  select o2.id, sum(l.shipped_qty) filter (
    where l.action_type = 'shipment' and not coalesce(l.is_deleted, false)
  ) as total
  from public.orders o2
  left join public.production_logs l on l.order_id = o2.id
  group by o2.id
) s
where o.id = s.id
  and (o.shipped_qty is distinct from coalesce(s.total, 0)::integer
    or o.is_completed is distinct from coalesce(o.status = 'Sevk Edildi' and coalesce(s.total, 0) = o.quantity, false)
    or (o.status = 'Sevk Edildi' and coalesce(s.total, 0) < o.quantity));

alter table public.orders drop constraint if exists orders_production_qty_check;
alter table public.orders
  alter column status set default 'Bekliyor',
  alter column status set not null;
alter table public.orders add constraint orders_status_check
  check (status in ('Bekliyor', 'Üretimde', 'Boyada', 'Sevke Hazır', 'Sevk Edildi'));
alter table public.orders add constraint orders_production_qty_check check (
  quantity > 0
  and produced_qty >= 0 and produced_qty <= quantity
  and painted_qty >= 0 and painted_qty <= produced_qty
  and ready_to_ship_qty >= 0 and ready_to_ship_qty <= painted_qty
  and shipped_qty >= 0 and shipped_qty <= ready_to_ship_qty and shipped_qty <= quantity
);

alter table public.samples drop constraint if exists samples_status_check;
alter table public.samples add constraint samples_status_check check (
  status is null or status in (
    'Bekliyor', 'Üretimde', 'Boyada', 'Paketlemede',
    'Üretim Tamamlandı', 'Sevke Hazır', 'Sevk Edildi'
  )
);

alter table public.production_logs drop constraint if exists production_logs_shipped_qty_check;
alter table public.production_logs add constraint production_logs_shipped_qty_check
  check (shipped_qty is null or shipped_qty > 0);

create or replace function public.validate_order_production()
returns trigger language plpgsql security invoker
set search_path = public, pg_temp
as $$
declare
  v_total bigint;
begin
  select coalesce(sum(shipped_qty), 0) into v_total
  from public.production_logs
  where order_id = new.id and action_type = 'shipment'
    and not coalesce(is_deleted, false);

  if v_total > 2147483647 then
    raise exception 'Toplam sevkiyat miktarı çok büyük.' using errcode = '23514';
  end if;
  new.shipped_qty := v_total::integer;
  if new.produced_qty < 0 or new.painted_qty < 0 or new.ready_to_ship_qty < 0 then
    raise exception 'Adetler negatif olamaz.' using errcode = '23514';
  end if;
  if new.produced_qty > new.quantity then
    raise exception 'Üretilen miktar sipariş miktarını geçemez.' using errcode = '23514';
  end if;
  if new.painted_qty > new.produced_qty then
    raise exception 'Boyanan miktar üretilen miktarı geçemez.' using errcode = '23514';
  end if;
  if new.ready_to_ship_qty > new.painted_qty then
    raise exception 'Sevke hazır miktar boyanan miktarı geçemez.' using errcode = '23514';
  end if;
  if v_total > new.quantity or v_total > new.ready_to_ship_qty then
    raise exception 'Sevk edilen toplam, sipariş veya sevke hazır miktarı geçemez.' using errcode = '23514';
  end if;
  if new.status = 'Sevk Edildi' and v_total <> new.quantity then
    raise exception 'Siparişin tamamı sevk edilmeden Sevk Edildi seçilemez.' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and new.status is not distinct from old.status
     and new.is_completed is distinct from old.is_completed then
    raise exception 'Siparişin tamamlanma durumu, sevkiyat ve durum seçimiyle güncellenir.' using errcode = '23514';
  end if;
  new.is_completed := coalesce(new.status = 'Sevk Edildi', false);
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    new.completed_at := case when new.is_completed then now() else null end;
  end if;
  return new;
end $$;

drop trigger if exists orders_validate_production on public.orders;
create trigger orders_validate_production
before insert or update on public.orders
for each row execute function public.validate_order_production();

create or replace function public.lock_shipment_order()
returns trigger language plpgsql security invoker
set search_path = public, pg_temp
as $$
declare
  v_order_id uuid;
begin
  if tg_op = 'UPDATE' and (old.action_type = 'shipment' or new.action_type = 'shipment')
     and (old.order_id is distinct from new.order_id or old.action_type is distinct from new.action_type) then
    raise exception 'Sevkiyatın siparişi veya kayıt türü değiştirilemez.' using errcode = '23514';
  end if;
  if tg_op <> 'DELETE' and new.action_type = 'shipment' then
    if new.order_id is null or new.sample_id is not null or new.shipped_qty is null
       or new.shipped_qty <= 0 or new.shipped_at is null then
      raise exception 'Sevkiyat için sipariş, tarih ve pozitif adet gereklidir.' using errcode = '23514';
    end if;
    v_order_id := new.order_id;
  elsif tg_op = 'DELETE' and old.action_type = 'shipment' then
    v_order_id := old.order_id;
  end if;
  if v_order_id is not null then
    perform 1 from public.orders where id = v_order_id for update;
    if not found then
      raise exception 'Sevkiyata ait sipariş bulunamadı veya yetkiniz yok.' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

create or replace function public.sync_shipment_order()
returns trigger language plpgsql security invoker
set search_path = public, pg_temp
as $$
declare
  v_order_id uuid;
  v_total bigint;
begin
  if tg_op = 'DELETE' then
    if old.action_type is distinct from 'shipment' then return old; end if;
    v_order_id := old.order_id;
  else
    if new.action_type is distinct from 'shipment' then return new; end if;
    v_order_id := new.order_id;
  end if;
  select coalesce(sum(shipped_qty), 0) into v_total
  from public.production_logs
  where order_id = v_order_id and action_type = 'shipment'
    and not coalesce(is_deleted, false);
  update public.orders
  set status = case when status = 'Sevk Edildi' and v_total < quantity
                    then 'Sevke Hazır' else status end,
      updated_at = now()
  where id = v_order_id;
  if not found then
    raise exception 'Sevkiyata ait sipariş güncellenemedi.' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

drop trigger if exists production_logs_lock_shipment on public.production_logs;
create trigger production_logs_lock_shipment
before insert or update or delete on public.production_logs
for each row execute function public.lock_shipment_order();
drop trigger if exists production_logs_sync_shipment on public.production_logs;
create trigger production_logs_sync_shipment
after insert or update or delete on public.production_logs
for each row execute function public.sync_shipment_order();

create or replace function public.update_record_status(p_type text, p_record_id uuid, p_status text)
returns jsonb language plpgsql security invoker
set search_path = public, pg_temp
as $$
declare
  v_row jsonb;
begin
  if auth.uid() is null then
    raise exception 'Bu işlem için oturum açmanız gerekiyor.' using errcode = '42501';
  end if;
  if p_type = 'orders' then
    if p_status is null or p_status not in ('Bekliyor', 'Üretimde', 'Boyada', 'Sevke Hazır', 'Sevk Edildi') then
      raise exception 'Geçersiz sipariş durumu.' using errcode = '23514';
    end if;
    update public.orders set status = p_status, updated_at = now()
    where id = p_record_id returning to_jsonb(orders.*) into v_row;
  elsif p_type = 'samples' then
    if p_status is null or p_status not in ('Bekliyor', 'Üretimde', 'Boyada', 'Paketlemede', 'Üretim Tamamlandı', 'Sevke Hazır', 'Sevk Edildi') then
      raise exception 'Geçersiz numune durumu.' using errcode = '23514';
    end if;
    update public.samples set status = p_status,
      is_completed = case when p_status = 'Üretim Tamamlandı' then true else is_completed end,
      completed_at = case when p_status = 'Üretim Tamamlandı' then coalesce(completed_at, now()) else completed_at end,
      updated_at = now()
    where id = p_record_id returning to_jsonb(samples.*) into v_row;
  else
    raise exception 'Geçersiz kayıt türü.' using errcode = '23514';
  end if;
  if v_row is null then raise exception 'Kayıt bulunamadı veya yetkiniz yok.'; end if;
  return v_row;
end $$;

create or replace function public.update_order_stage_quantities(
  p_order_id uuid, p_produced_qty integer, p_painted_qty integer, p_ready_to_ship_qty integer
)
returns jsonb language plpgsql security invoker
set search_path = public, pg_temp
as $$
declare
  v_order jsonb;
begin
  if auth.uid() is null then
    raise exception 'Bu işlem için oturum açmanız gerekiyor.' using errcode = '42501';
  end if;
  if p_produced_qty is null or p_painted_qty is null or p_ready_to_ship_qty is null then
    raise exception 'Tüm adet alanları doldurulmalıdır.' using errcode = '23514';
  end if;
  update public.orders
  set produced_qty = p_produced_qty, painted_qty = p_painted_qty,
      ready_to_ship_qty = p_ready_to_ship_qty, updated_at = now()
  where id = p_order_id returning to_jsonb(orders.*) into v_order;
  if v_order is null then raise exception 'Sipariş bulunamadı veya yetkiniz yok.'; end if;
  return v_order;
end $$;

create or replace function public.add_order_shipment(
  p_order_id uuid, p_shipped_qty integer, p_shipped_at date default null, p_note text default ''
)
returns jsonb language plpgsql security invoker
set search_path = public, pg_temp
as $$
declare
  v_order jsonb;
  v_shipment jsonb;
begin
  if auth.uid() is null then
    raise exception 'Bu işlem için oturum açmanız gerekiyor.' using errcode = '42501';
  end if;
  if p_shipped_qty is null or p_shipped_qty <= 0 then
    raise exception 'Sevk edilen adet 0''dan büyük bir tam sayı olmalıdır.' using errcode = '23514';
  end if;
  perform 1 from public.orders where id = p_order_id for update;
  if not found then raise exception 'Sipariş bulunamadı veya yetkiniz yok.' using errcode = '42501'; end if;
  insert into public.production_logs
    (order_id, description, author_id, created_at, is_deleted, action_type, shipped_qty, shipped_at)
  values
    (p_order_id, btrim(coalesce(p_note, '')), auth.uid(), now(), false, 'shipment',
     p_shipped_qty, coalesce(p_shipped_at, (now() at time zone 'Europe/Istanbul')::date))
  returning to_jsonb(production_logs.*) into v_shipment;
  select to_jsonb(o) into v_order from public.orders o where id = p_order_id;
  return jsonb_build_object('order', v_order, 'shipment', v_shipment);
end $$;

create or replace function public.update_order_shipment(
  p_log_id uuid, p_shipped_qty integer, p_shipped_at date, p_note text default ''
)
returns jsonb language plpgsql security invoker
set search_path = public, pg_temp
as $$
declare
  v_order_id uuid;
  v_order jsonb;
begin
  if auth.uid() is null then
    raise exception 'Bu işlem için oturum açmanız gerekiyor.' using errcode = '42501';
  end if;
  if p_shipped_qty is null or p_shipped_qty <= 0 or p_shipped_at is null then
    raise exception 'Sevkiyat için geçerli tarih ve pozitif adet girin.' using errcode = '23514';
  end if;
  select order_id into v_order_id from public.production_logs
  where id = p_log_id and action_type = 'shipment' and not coalesce(is_deleted, false);
  if v_order_id is null then raise exception 'Sevkiyat kaydı bulunamadı.'; end if;
  perform 1 from public.orders where id = v_order_id for update;
  if not found then raise exception 'Sipariş bulunamadı veya yetkiniz yok.' using errcode = '42501'; end if;
  update public.production_logs
  set shipped_qty = p_shipped_qty, shipped_at = p_shipped_at,
      description = btrim(coalesce(p_note, '')), edited_at = now(), edited_by = auth.uid()
  where id = p_log_id and order_id = v_order_id and action_type = 'shipment'
    and not coalesce(is_deleted, false);
  if not found then raise exception 'Sevkiyat kaydı bulunamadı.'; end if;
  select to_jsonb(o) into v_order from public.orders o where id = v_order_id;
  return v_order;
end $$;

create or replace function public.soft_delete_order_shipment(p_log_id uuid)
returns jsonb language plpgsql security invoker
set search_path = public, pg_temp
as $$
declare
  v_order_id uuid;
  v_order jsonb;
begin
  if auth.uid() is null then
    raise exception 'Bu işlem için oturum açmanız gerekiyor.' using errcode = '42501';
  end if;
  select order_id into v_order_id from public.production_logs
  where id = p_log_id and action_type = 'shipment' and not coalesce(is_deleted, false);
  if v_order_id is null then raise exception 'Sevkiyat kaydı bulunamadı.'; end if;
  perform 1 from public.orders where id = v_order_id for update;
  if not found then raise exception 'Sipariş bulunamadı veya yetkiniz yok.' using errcode = '42501'; end if;
  update public.production_logs
  set is_deleted = true, deleted_at = now(), deleted_by = auth.uid()
  where id = p_log_id and order_id = v_order_id and action_type = 'shipment'
    and not coalesce(is_deleted, false);
  if not found then raise exception 'Sevkiyat kaydı bulunamadı.'; end if;
  select to_jsonb(o) into v_order from public.orders o where id = v_order_id;
  return v_order;
end $$;

grant execute on function public.update_record_status(text, uuid, text) to authenticated;
grant execute on function public.update_order_stage_quantities(uuid, integer, integer, integer) to authenticated;
grant execute on function public.add_order_shipment(uuid, integer, date, text) to authenticated;
grant execute on function public.update_order_shipment(uuid, integer, date, text) to authenticated;
grant execute on function public.soft_delete_order_shipment(uuid) to authenticated;
notify pgrst, 'reload schema';
commit;

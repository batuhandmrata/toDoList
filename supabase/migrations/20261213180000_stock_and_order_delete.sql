begin;

alter table public.order_materials
  drop constraint if exists order_materials_received_requires_order;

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
      if tg_op = 'DELETE' and pg_trigger_depth() > 1 then return old; end if;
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
begin
  if tg_op = 'DELETE' then
    if old.action_type is distinct from 'shipment' then return old; end if;
    v_order_id := old.order_id;
  else
    if new.action_type is distinct from 'shipment' then return new; end if;
    v_order_id := new.order_id;
  end if;
  update public.orders set updated_at = now() where id = v_order_id;
  if not found then
    if tg_op = 'DELETE' then return old; end if;
    raise exception 'Sevkiyata ait sipariş güncellenemedi.' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

commit;

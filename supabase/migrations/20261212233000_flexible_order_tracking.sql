begin;

alter table public.orders add column if not exists active_stages text[];

update public.orders
set active_stages = case
  when status in ('Üretimde', 'Boyada') then array[status]::text[]
  else array[]::text[]
end
where active_stages is null;

alter table public.orders
  alter column active_stages set default array[]::text[],
  alter column active_stages set not null;

alter table public.orders drop constraint if exists orders_active_stages_check;
alter table public.orders add constraint orders_active_stages_check
  check (active_stages <@ array['Üretimde', 'Boyada', 'Paketlemede', 'Kısmi Sevk']::text[]);

alter table public.orders drop constraint if exists orders_production_qty_check;
alter table public.orders add constraint orders_production_qty_check
  check (quantity > 0 and shipped_qty >= 0);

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
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status = 'Sevk Edildi' then
      new.is_completed := true;
      new.completed_at := coalesce(new.completed_at, now());
    elsif old.status = 'Sevk Edildi' then
      new.is_completed := false;
      new.completed_at := null;
    end if;
  end if;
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
    raise exception 'Sevkiyata ait sipariş güncellenemedi.' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

create or replace function public.set_order_stage(p_order_id uuid, p_stage text, p_enabled boolean)
returns jsonb language plpgsql security invoker
set search_path = public, pg_temp
as $$
declare
  v_order jsonb;
begin
  if auth.uid() is null then
    raise exception 'Bu işlem için oturum açmanız gerekiyor.' using errcode = '42501';
  end if;
  if p_stage is null or p_stage not in ('Üretimde', 'Boyada', 'Paketlemede', 'Kısmi Sevk')
     or p_enabled is null then
    raise exception 'Geçersiz üretim aşaması.' using errcode = '23514';
  end if;
  update public.orders
  set active_stages = case
        when p_enabled then array_append(array_remove(active_stages, p_stage), p_stage)
        else array_remove(active_stages, p_stage)
      end,
      updated_at = now()
  where id = p_order_id
  returning to_jsonb(orders.*) into v_order;
  if v_order is null then raise exception 'Sipariş bulunamadı veya yetkiniz yok.'; end if;
  return v_order;
end $$;

revoke all on function public.set_order_stage(uuid, text, boolean) from public;
grant execute on function public.set_order_stage(uuid, text, boolean) to authenticated;
notify pgrst, 'reload schema';
commit;

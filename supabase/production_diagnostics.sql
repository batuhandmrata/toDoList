-- Salt okunur: adet ve sevkiyat sütunları oluşturulduktan sonra çalıştırın.
with shipment_totals as (
  select order_id, sum(shipped_qty) as total
  from public.production_logs
  where action_type = 'shipment' and not coalesce(is_deleted, false)
  group by order_id
)
select o.id, o.quantity, o.status, o.is_completed, o.produced_qty, o.painted_qty,
       o.ready_to_ship_qty, o.shipped_qty as stored_shipped_qty,
       coalesce(s.total, 0) as shipment_total
from public.orders o
left join shipment_totals s on s.order_id = o.id
where (coalesce(o.shipped_qty, 0) <> 0 and o.shipped_qty <> coalesce(s.total, 0))
   or o.quantity is null or o.quantity < 1
   or o.produced_qty is null or o.painted_qty is null or o.ready_to_ship_qty is null
   or o.produced_qty < 0 or o.produced_qty > o.quantity
   or o.painted_qty < 0 or o.painted_qty > o.produced_qty
   or o.ready_to_ship_qty < 0 or o.ready_to_ship_qty > o.painted_qty
   or coalesce(s.total, 0) > o.ready_to_ship_qty
   or coalesce(s.total, 0) > o.quantity
   or (o.status = 'Sevk Edildi' and coalesce(s.total, 0) < o.quantity);

select id, order_id, sample_id, shipped_qty, shipped_at, is_deleted
from public.production_logs
where action_type = 'shipment'
  and (order_id is null or sample_id is not null or shipped_qty is null
       or shipped_qty <= 0 or shipped_at is null);

select c.relname, c.relrowsecurity, con.conname, pg_get_constraintdef(con.oid) as definition
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
left join pg_constraint con on con.conrelid = c.oid and con.contype = 'c'
where n.nspname = 'public'
  and c.relname in ('orders', 'samples', 'production_logs', 'record_attachments')
order by c.relname, con.conname;

select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where (schemaname = 'public' and tablename in ('orders', 'samples', 'production_logs', 'record_attachments'))
   or (schemaname = 'storage' and tablename = 'objects')
order by schemaname, tablename, policyname;

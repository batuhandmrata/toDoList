begin;

alter table public.order_materials
  drop constraint if exists order_materials_received_requires_order;

alter table public.order_materials
  add constraint order_materials_received_requires_order
  check (not is_received or is_ordered or is_customer_supplied);

commit;

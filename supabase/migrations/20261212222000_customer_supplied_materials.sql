begin;

alter table public.order_materials
  add column if not exists is_customer_supplied boolean not null default false;

commit;

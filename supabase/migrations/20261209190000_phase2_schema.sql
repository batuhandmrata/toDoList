begin;

alter table public.orders
  add column if not exists package_size text,
  add column if not exists pallet_info text,
  add column if not exists completed_at timestamptz,
  add column if not exists photo_1_path text,
  add column if not exists photo_2_path text,
  add column if not exists photo_3_path text,
  add column if not exists main_photo_slot smallint;

alter table public.samples
  add column if not exists package_size text,
  add column if not exists pallet_info text,
  add column if not exists completed_at timestamptz,
  add column if not exists photo_1_path text,
  add column if not exists photo_2_path text,
  add column if not exists photo_3_path text,
  add column if not exists main_photo_slot smallint;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'orders'
      and policyname = 'Authenticated select orders'
  ) then
    create policy "Authenticated select orders"
      on public.orders for select to authenticated
      using (auth.uid() is not null);
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'orders'
      and policyname = 'Authenticated insert orders'
  ) then
    create policy "Authenticated insert orders"
      on public.orders for insert to authenticated
      with check (auth.uid() is not null);
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'orders'
      and policyname = 'Authenticated update orders'
  ) then
    create policy "Authenticated update orders"
      on public.orders for update to authenticated
      using (auth.uid() is not null)
      with check (auth.uid() is not null);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'samples'
      and policyname = 'Authenticated select samples'
  ) then
    create policy "Authenticated select samples"
      on public.samples for select to authenticated
      using (auth.uid() is not null);
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'samples'
      and policyname = 'Authenticated insert samples'
  ) then
    create policy "Authenticated insert samples"
      on public.samples for insert to authenticated
      with check (auth.uid() is not null);
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'samples'
      and policyname = 'Authenticated update samples'
  ) then
    create policy "Authenticated update samples"
      on public.samples for update to authenticated
      using (auth.uid() is not null)
      with check (auth.uid() is not null);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'production_logs'
      and policyname = 'Authenticated select production logs'
  ) then
    create policy "Authenticated select production logs"
      on public.production_logs for select to authenticated
      using (auth.uid() is not null);
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'production_logs'
      and policyname = 'Authenticated insert production logs'
  ) then
    create policy "Authenticated insert production logs"
      on public.production_logs for insert to authenticated
      with check (auth.uid() is not null);
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'orders_main_photo_slot_check'
      and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders
      add constraint orders_main_photo_slot_check
      check (main_photo_slot is null or main_photo_slot between 1 and 3);
  end if;
  if not exists (
    select 1
    from pg_constraint
    where conname = 'samples_main_photo_slot_check'
      and conrelid = 'public.samples'::regclass
  ) then
    alter table public.samples
      add constraint samples_main_photo_slot_check
      check (main_photo_slot is null or main_photo_slot between 1 and 3);
  end if;
end $$;

alter table public.production_logs
  add column if not exists is_deleted boolean not null default false,
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid,
  add column if not exists edited_at timestamptz,
  add column if not exists edited_by uuid;

create table if not exists public.order_materials (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  part_name text not null,
  material_type text,
  measure text,
  quantity integer not null check (quantity > 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sample_materials (
  id uuid primary key default gen_random_uuid(),
  sample_id uuid not null references public.samples(id) on delete cascade,
  part_name text not null,
  material_type text,
  measure text,
  quantity integer not null check (quantity > 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.order_materials enable row level security;
alter table public.sample_materials enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'order_materials'
      and policyname = 'Authenticated manage order materials'
  ) then
    create policy "Authenticated manage order materials"
      on public.order_materials
      for all
      to authenticated
      using (auth.uid() is not null)
      with check (auth.uid() is not null);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'sample_materials'
      and policyname = 'Authenticated manage sample materials'
  ) then
    create policy "Authenticated manage sample materials"
      on public.sample_materials
      for all
      to authenticated
      using (auth.uid() is not null)
      with check (auth.uid() is not null);
  end if;
end $$;

insert into storage.buckets (id, name, public)
values ('mod-display-products', 'mod-display-products', false)
on conflict (id) do update set public = false;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and policyname = 'Authenticated read product photos'
  ) then
    create policy "Authenticated read product photos"
    on storage.objects
    for select
    to authenticated
    using (
      bucket_id = 'mod-display-products'
      and auth.uid() is not null
    );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and policyname = 'Authenticated upload product photos'
  ) then
    create policy "Authenticated upload product photos"
    on storage.objects
    for insert
    to authenticated
    with check (
      bucket_id = 'mod-display-products'
      and auth.uid() is not null
    );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and policyname = 'Authenticated replace product photos'
  ) then
    create policy "Authenticated replace product photos"
    on storage.objects
    for update
    to authenticated
    using (
      bucket_id = 'mod-display-products'
      and auth.uid() is not null
    )
    with check (
      bucket_id = 'mod-display-products'
      and auth.uid() is not null
    );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and policyname = 'Authenticated delete product photos'
  ) then
    create policy "Authenticated delete product photos"
    on storage.objects
    for delete
    to authenticated
    using (
      bucket_id = 'mod-display-products'
      and auth.uid() is not null
    );
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'orders'
      and policyname = 'Authenticated delete orders'
  ) then
    create policy "Authenticated delete orders"
      on public.orders
      for delete
      to authenticated
      using (auth.uid() is not null);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'samples'
      and policyname = 'Authenticated delete samples'
  ) then
    create policy "Authenticated delete samples"
      on public.samples
      for delete
      to authenticated
      using (auth.uid() is not null);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'production_logs'
      and policyname = 'Authenticated update production logs'
  ) then
    create policy "Authenticated update production logs"
      on public.production_logs
      for update
      to authenticated
      using (auth.uid() is not null)
      with check (auth.uid() is not null);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'production_logs'
      and policyname = 'Authenticated delete production logs'
  ) then
    create policy "Authenticated delete production logs"
      on public.production_logs
      for delete
      to authenticated
      using (auth.uid() is not null);
  end if;
end $$;

commit;

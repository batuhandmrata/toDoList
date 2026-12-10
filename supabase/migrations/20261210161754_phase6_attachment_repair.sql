begin;

alter table public.orders
  add column if not exists source_order_id uuid,
  add column if not exists source_sample_id uuid,
  add column if not exists completed_at timestamptz;

alter table public.samples
  add column if not exists source_order_id uuid,
  add column if not exists source_sample_id uuid,
  add column if not exists completed_at timestamptz;

create table if not exists public.record_attachments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.orders(id) on delete cascade,
  sample_id uuid references public.samples(id) on delete cascade,
  file_name text not null,
  storage_path text not null,
  mime_type text not null,
  file_size bigint not null default 0 check (file_size >= 0),
  category text not null default 'Diğer',
  created_at timestamptz not null default now(),
  created_by uuid
);

alter table public.record_attachments
  add column if not exists order_id uuid references public.orders(id) on delete cascade,
  add column if not exists sample_id uuid references public.samples(id) on delete cascade,
  add column if not exists file_name text,
  add column if not exists storage_path text,
  add column if not exists mime_type text,
  add column if not exists file_size bigint,
  add column if not exists category text,
  add column if not exists created_at timestamptz,
  add column if not exists created_by uuid;

alter table public.record_attachments
  alter column file_name set not null,
  alter column storage_path set not null,
  alter column mime_type set not null,
  alter column file_size set default 0,
  alter column file_size set not null,
  alter column category set default 'Diğer',
  alter column category set not null,
  alter column created_at set default now(),
  alter column created_at set not null;

create unique index if not exists record_attachments_storage_path_key
  on public.record_attachments(storage_path);

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'record_attachments_one_record_check'
      and conrelid = 'public.record_attachments'::regclass
  ) then
    alter table public.record_attachments
      add constraint record_attachments_one_record_check
      check (
        (order_id is not null and sample_id is null)
        or (order_id is null and sample_id is not null)
      );
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'record_attachments_category_check'
      and conrelid = 'public.record_attachments'::regclass
  ) then
    alter table public.record_attachments
      add constraint record_attachments_category_check
      check (category in (
        'Teknik Çizim',
        'Montaj Talimatı',
        'Ürün Görseli',
        'Müşteri Dokümanı',
        'Diğer'
      ));
  end if;
end $$;

alter table public.record_attachments enable row level security;

insert into storage.buckets (id, name, public)
values ('mod-display-documents', 'mod-display-documents', false)
on conflict (id) do update set public = false;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'record_attachments'
      and policyname = 'Authenticated manage record attachments'
  ) then
    create policy "Authenticated manage record attachments"
      on public.record_attachments
      for all
      to authenticated
      using (auth.uid() is not null)
      with check (auth.uid() is not null);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and policyname = 'Authenticated read document files'
  ) then
    create policy "Authenticated read document files"
      on storage.objects for select to authenticated
      using (bucket_id = 'mod-display-documents' and auth.uid() is not null);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and policyname = 'Authenticated upload document files'
  ) then
    create policy "Authenticated upload document files"
      on storage.objects for insert to authenticated
      with check (bucket_id = 'mod-display-documents' and auth.uid() is not null);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and policyname = 'Authenticated delete document files'
  ) then
    create policy "Authenticated delete document files"
      on storage.objects for delete to authenticated
      using (bucket_id = 'mod-display-documents' and auth.uid() is not null);
  end if;
end $$;

commit;

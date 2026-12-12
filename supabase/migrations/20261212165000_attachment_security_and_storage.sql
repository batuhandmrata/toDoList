begin;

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

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'mod-display-documents',
  'mod-display-documents',
  false,
  20971520,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Authenticated manage record attachments"
  on public.record_attachments;
drop policy if exists "Attachment select own or legacy"
  on public.record_attachments;
drop policy if exists "Attachment insert own"
  on public.record_attachments;
drop policy if exists "Attachment update own"
  on public.record_attachments;
drop policy if exists "Attachment delete own"
  on public.record_attachments;

create policy "Attachment select own or legacy"
  on public.record_attachments
  for select
  to authenticated
  using (created_by is null or created_by = auth.uid());

create policy "Attachment insert own"
  on public.record_attachments
  for insert
  to authenticated
  with check (created_by = auth.uid());

create policy "Attachment update own"
  on public.record_attachments
  for update
  to authenticated
  using (created_by is null or created_by = auth.uid())
  with check (created_by = auth.uid());

create policy "Attachment delete own"
  on public.record_attachments
  for delete
  to authenticated
  using (created_by is null or created_by = auth.uid());

drop policy if exists "Authenticated read document files"
  on storage.objects;
drop policy if exists "Authenticated upload document files"
  on storage.objects;
drop policy if exists "Authenticated delete document files"
  on storage.objects;
drop policy if exists "Document read own user folder"
  on storage.objects;
drop policy if exists "Document upload own user folder"
  on storage.objects;
drop policy if exists "Document delete own user folder"
  on storage.objects;

create policy "Document read own user folder"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'mod-display-documents'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "Document upload own user folder"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'mod-display-documents'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "Document delete own user folder"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'mod-display-documents'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

notify pgrst, 'reload schema';

commit;

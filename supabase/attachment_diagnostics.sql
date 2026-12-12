-- Salt okunur Supabase teşhis sorguları

-- 1) record_attachments tablosu ve PostgREST erişimi
select to_regclass('public.record_attachments') as table_relation;

select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name = 'record_attachments'
order by ordinal_position;

-- 2) Kısıtlamalar
select conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid = 'public.record_attachments'::regclass
order by conname;

-- 3) RLS durumu
select relrowsecurity, relforcerowsecurity
from pg_class
where oid = 'public.record_attachments'::regclass;

-- 4) record_attachments RLS politikaları
select policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename = 'record_attachments'
order by policyname;

-- 5) Belgeler bucket'ı
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
where id = 'mod-display-documents';

-- 6) Storage dosya sayıları
select count(*) as object_count,
       min(created_at) as oldest_object,
       max(created_at) as newest_object
from storage.objects
where bucket_id = 'mod-display-documents';

-- 7) Storage RLS politikaları
select policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'storage'
  and tablename = 'objects'
  and (
    policyname like '%document%'
    or qual::text like '%mod-display-documents%'
  )
order by policyname;

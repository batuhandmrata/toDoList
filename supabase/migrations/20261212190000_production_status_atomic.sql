begin;

alter table public.orders
  add column if not exists completed_at timestamptz;

alter table public.samples
  add column if not exists completed_at timestamptz;

alter table public.production_logs
  add column if not exists is_deleted boolean not null default false,
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid,
  add column if not exists edited_at timestamptz,
  add column if not exists edited_by uuid,
  add column if not exists action_type text,
  add column if not exists status_from text,
  add column if not exists status_to text;

-- Eski status CHECK constraint'lerini önce kaldır ki mevcut kayıtları normalize ederken hata çıkmasın.
do $$
declare
  constraint_row record;
begin
  for constraint_row in
    select n.nspname as schema_name, c.relname as table_name, con.conname
    from pg_constraint con
    join pg_class c on c.oid = con.conrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in ('orders', 'samples')
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%status%'
  loop
    execute format(
      'alter table %I.%I drop constraint %I',
      constraint_row.schema_name,
      constraint_row.table_name,
      constraint_row.conname
    );
  end loop;
end $$;

update public.orders
set status = case
  when btrim(coalesce(status, '')) = 'Bekliyor' then 'Bekliyor'
  when btrim(coalesce(status, '')) = 'Üretimde' then 'Üretimde'
  when lower(btrim(coalesce(status, ''))) in ('boyada', 'boyanıyor') then 'Boyada'
  when lower(btrim(coalesce(status, ''))) in ('paketlemede', 'paketleme', 'paketleniyor', 'paket') then 'Paketlemede'
  when lower(btrim(coalesce(status, ''))) in ('üretim tamamlandı', 'tamamlandı') then 'Üretim Tamamlandı'
  when lower(btrim(coalesce(status, ''))) = 'sevke hazır' then 'Sevke Hazır'
  when lower(btrim(coalesce(status, ''))) = 'sevk edildi' then 'Sevk Edildi'
  else 'Bekliyor'
end
where status is distinct from case
  when btrim(coalesce(status, '')) = 'Bekliyor' then 'Bekliyor'
  when btrim(coalesce(status, '')) = 'Üretimde' then 'Üretimde'
  when lower(btrim(coalesce(status, ''))) in ('boyada', 'boyanıyor') then 'Boyada'
  when lower(btrim(coalesce(status, ''))) in ('paketlemede', 'paketleme', 'paketleniyor', 'paket') then 'Paketlemede'
  when lower(btrim(coalesce(status, ''))) in ('üretim tamamlandı', 'tamamlandı') then 'Üretim Tamamlandı'
  when lower(btrim(coalesce(status, ''))) = 'sevke hazır' then 'Sevke Hazır'
  when lower(btrim(coalesce(status, ''))) = 'sevk edildi' then 'Sevk Edildi'
  else 'Bekliyor'
end;

update public.samples
set status = case
  when btrim(coalesce(status, '')) = 'Bekliyor' then 'Bekliyor'
  when btrim(coalesce(status, '')) = 'Üretimde' then 'Üretimde'
  when lower(btrim(coalesce(status, ''))) in ('boyada', 'boyanıyor') then 'Boyada'
  when lower(btrim(coalesce(status, ''))) in ('paketlemede', 'paketleme', 'paketleniyor', 'paket') then 'Paketlemede'
  when lower(btrim(coalesce(status, ''))) in ('üretim tamamlandı', 'tamamlandı') then 'Üretim Tamamlandı'
  when lower(btrim(coalesce(status, ''))) = 'sevke hazır' then 'Sevke Hazır'
  when lower(btrim(coalesce(status, ''))) = 'sevk edildi' then 'Sevk Edildi'
  else 'Bekliyor'
end
where status is distinct from case
  when btrim(coalesce(status, '')) = 'Bekliyor' then 'Bekliyor'
  when btrim(coalesce(status, '')) = 'Üretimde' then 'Üretimde'
  when lower(btrim(coalesce(status, ''))) in ('boyada', 'boyanıyor') then 'Boyada'
  when lower(btrim(coalesce(status, ''))) in ('paketlemede', 'paketleme', 'paketleniyor', 'paket') then 'Paketlemede'
  when lower(btrim(coalesce(status, ''))) in ('üretim tamamlandı', 'tamamlandı') then 'Üretim Tamamlandı'
  when lower(btrim(coalesce(status, ''))) = 'sevke hazır' then 'Sevke Hazır'
  when lower(btrim(coalesce(status, ''))) = 'sevk edildi' then 'Sevk Edildi'
  else 'Bekliyor'
end;

alter table public.orders
  add constraint orders_status_check
  check (
    status is null
    or status in (
      'Bekliyor',
      'Üretimde',
      'Boyada',
      'Paketlemede',
      'Üretim Tamamlandı',
      'Sevke Hazır',
      'Sevk Edildi'
    )
  );

alter table public.samples
  add constraint samples_status_check
  check (
    status is null
    or status in (
      'Bekliyor',
      'Üretimde',
      'Boyada',
      'Paketlemede',
      'Üretim Tamamlandı',
      'Sevke Hazır',
      'Sevk Edildi'
    )
  );

create or replace function public.update_production_status(
  p_type text,
  p_record_id uuid,
  p_status text,
  p_note text default '',
  p_author_id uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_author_id uuid := auth.uid();
  old_status text;
  status_changed boolean;
  clean_note text;
  record_row jsonb;
  log_description text;
  log_action_type text;
  timestamp_now timestamptz := now();
begin
  if v_author_id is null then
    raise exception 'Bu işlem için oturum açmanız gerekiyor.'
      using errcode = '42501';
  end if;

  if p_type not in ('orders', 'samples') then
    raise exception 'Geçersiz kayıt türü';
  end if;

  if p_status is null or p_status not in (
    'Bekliyor',
    'Üretimde',
    'Boyada',
    'Paketlemede',
    'Üretim Tamamlandı',
    'Sevke Hazır',
    'Sevk Edildi'
  ) then
    raise exception 'Geçersiz üretim aşaması: %', coalesce(p_status, 'NULL')
      using errcode = '23514';
  end if;

  clean_note := btrim(coalesce(p_note, ''));

  if p_type = 'orders' then
    select coalesce(status, 'Bekliyor')
    into old_status
    from public.orders
    where id = p_record_id
    for update;

    if not found then
      raise exception 'Sipariş bulunamadı';
    end if;

    status_changed := old_status is distinct from p_status;

    if not status_changed and clean_note = '' then
      raise exception 'Durum değişmedi ve işlem notu boş.';
    end if;

    update public.orders
    set
      status = p_status,
      is_completed = case
        when not status_changed then is_completed
        when p_status = 'Üretim Tamamlandı' then true
        when p_status in ('Sevke Hazır', 'Sevk Edildi') then is_completed
        else false
      end,
      completed_at = case
        when not status_changed then completed_at
        when p_status = 'Üretim Tamamlandı' then coalesce(completed_at, timestamp_now)
        when p_status in ('Sevke Hazır', 'Sevk Edildi') then completed_at
        else null
      end,
      updated_at = timestamp_now
    where id = p_record_id;

    select to_jsonb(r)
    into record_row
    from public.orders r
    where r.id = p_record_id;

    if status_changed and clean_note <> '' then
      log_description := clean_note || ' | Durum: ' || old_status || ' → ' || p_status;
      log_action_type := 'status_note';
    elsif status_changed then
      log_description := 'Durum değişti: ' || old_status || ' → ' || p_status;
      log_action_type := 'status';
    else
      log_description := clean_note;
      log_action_type := 'note';
    end if;

    insert into public.production_logs (
      order_id,
      description,
      author_id,
      created_at,
      is_deleted,
      action_type,
      status_from,
      status_to
    )
    values (
      p_record_id,
      log_description,
      v_author_id,
      timestamp_now,
      false,
      log_action_type,
      old_status,
      p_status
    );
  else
    select coalesce(status, 'Bekliyor')
    into old_status
    from public.samples
    where id = p_record_id
    for update;

    if not found then
      raise exception 'Numune bulunamadı';
    end if;

    status_changed := old_status is distinct from p_status;

    if not status_changed and clean_note = '' then
      raise exception 'Durum değişmedi ve işlem notu boş.';
    end if;

    update public.samples
    set
      status = p_status,
      is_completed = case
        when not status_changed then is_completed
        when p_status = 'Üretim Tamamlandı' then true
        when p_status in ('Sevke Hazır', 'Sevk Edildi') then is_completed
        else false
      end,
      completed_at = case
        when not status_changed then completed_at
        when p_status = 'Üretim Tamamlandı' then coalesce(completed_at, timestamp_now)
        when p_status in ('Sevke Hazır', 'Sevk Edildi') then completed_at
        else null
      end,
      updated_at = timestamp_now
    where id = p_record_id;

    select to_jsonb(r)
    into record_row
    from public.samples r
    where r.id = p_record_id;

    if status_changed and clean_note <> '' then
      log_description := clean_note || ' | Durum: ' || old_status || ' → ' || p_status;
      log_action_type := 'status_note';
    elsif status_changed then
      log_description := 'Durum değişti: ' || old_status || ' → ' || p_status;
      log_action_type := 'status';
    else
      log_description := clean_note;
      log_action_type := 'note';
    end if;

    insert into public.production_logs (
      sample_id,
      description,
      author_id,
      created_at,
      is_deleted,
      action_type,
      status_from,
      status_to
    )
    values (
      p_record_id,
      log_description,
      v_author_id,
      timestamp_now,
      false,
      log_action_type,
      old_status,
      p_status
    );
  end if;

  return record_row;
end;
$$;

grant execute on function public.update_production_status(text, uuid, text, text, uuid)
  to authenticated;

notify pgrst, 'reload schema';

commit;

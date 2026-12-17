begin;

-- Existing production logs do not retain previous quantities or status changes.
create table public.activity_events (
  id bigint generated always as identity primary key,
  record_type text not null check (record_type in ('orders', 'samples')),
  record_id uuid not null,
  order_id uuid references public.orders(id) on delete cascade,
  sample_id uuid references public.samples(id) on delete cascade,
  log_id uuid references public.production_logs(id) on delete cascade,
  occurred_at timestamptz not null default now(),
  actor_id uuid,
  changes jsonb not null,
  check ((record_type = 'orders' and order_id is not null and order_id = record_id and sample_id is null)
    or (record_type = 'samples' and sample_id is not null and sample_id = record_id and order_id is null))
);

alter table public.activity_events enable row level security;
revoke all on public.activity_events from public, anon, authenticated;
grant select on public.activity_events to authenticated;
create policy "Authenticated read related activity" on public.activity_events
  for select to authenticated using (
    auth.uid() is not null and (
      (record_type = 'orders' and exists (select 1 from public.orders where id = record_id))
      or (record_type = 'samples' and exists (select 1 from public.samples where id = record_id))
    )
    and (log_id is null or exists (
      select 1 from public.production_logs l
      where l.id = activity_events.log_id and l.order_id = activity_events.record_id
        and not coalesce(l.is_deleted, false)
    ))
  );
create index activity_events_recent_idx on public.activity_events (occurred_at desc, id desc);
create index activity_events_order_idx on public.activity_events (order_id) where order_id is not null;
create index activity_events_sample_idx on public.activity_events (sample_id) where sample_id is not null;
create index activity_events_log_idx on public.activity_events (log_id, occurred_at, id)
  where log_id is not null;
create index production_logs_live_recent_idx on public.production_logs (created_at desc, id desc)
  where not coalesce(is_deleted, false);
create index orders_live_created_idx on public.orders (created_at desc, id desc);
create index samples_live_created_idx on public.samples (created_at desc, id desc);

create function public.capture_record_activity() returns trigger
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  before_row jsonb := to_jsonb(old);
  after_row jsonb := to_jsonb(new);
  changes jsonb := '{}'::jsonb;
  field text;
begin
  foreach field in array array['status', 'active_stages', 'produced_qty', 'painted_qty',
    'ready_to_ship_qty', 'is_completed', 'is_archived']
  loop
    if before_row ? field and after_row -> field is distinct from before_row -> field then
      changes := changes || jsonb_build_object(field, jsonb_build_object(
        'old', before_row -> field, 'new', after_row -> field));
    end if;
  end loop;
  if changes <> '{}'::jsonb then
    insert into public.activity_events(record_type, record_id, order_id, sample_id, actor_id, changes)
    values (tg_table_name, new.id, case when tg_table_name = 'orders' then new.id end,
      case when tg_table_name = 'samples' then new.id end, auth.uid(), changes);
  end if;
  return new;
end $$;
revoke all on function public.capture_record_activity() from public, anon, authenticated;
create trigger orders_capture_activity after update on public.orders
  for each row execute function public.capture_record_activity();
create trigger samples_capture_activity after update on public.samples
  for each row execute function public.capture_record_activity();

create function public.capture_shipment_edit_activity() returns trigger
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  changes jsonb := '{}'::jsonb;
  field text;
  before_row jsonb := to_jsonb(old);
  after_row jsonb := to_jsonb(new);
begin
  if new.action_type <> 'shipment' or coalesce(new.is_deleted, false) or new.order_id is null then
    return new;
  end if;
  foreach field in array array['shipped_qty', 'shipped_at', 'description']
  loop
    if after_row -> field is distinct from before_row -> field then
      changes := changes || jsonb_build_object(field, jsonb_build_object(
        'old', before_row -> field, 'new', after_row -> field));
    end if;
  end loop;
  if changes <> '{}'::jsonb then
    insert into public.activity_events(record_type, record_id, order_id, log_id, actor_id, changes)
    values ('orders', new.order_id, new.order_id, new.id, auth.uid(), changes);
  end if;
  return new;
end $$;
revoke all on function public.capture_shipment_edit_activity() from public, anon, authenticated;
create trigger production_logs_capture_shipment_edit after update on public.production_logs
  for each row execute function public.capture_shipment_edit_activity();

-- Each source is capped before merging; no historic rows are removed.
create function public.live_activity_feed()
returns table (
  event_key text, occurred_at timestamptz, record_type text, customer text,
  record_name text, kind text, description text, quantity integer,
  actor_id uuid, changes jsonb
)
language sql stable security invoker set search_path = pg_catalog, public
as $$
  select * from (
    (select 'order-' || o.id::text as event_key, o.created_at as occurred_at,
       'orders'::text as record_type, o.customer, o.order_name as record_name,
       'created'::text as kind, null::text as description, o.quantity::integer as quantity,
       null::uuid as actor_id, null::jsonb as changes
     from public.orders o where o.created_at is not null
     order by o.created_at desc, o.id desc limit 15)
    union all
    (select 'sample-' || s.id::text, s.created_at, 'samples'::text, s.customer, s.product_name,
       'created'::text, null::text, s.quantity::integer, null::uuid, null::jsonb
     from public.samples s where s.created_at is not null
     order by s.created_at desc, s.id desc limit 15)
    union all
    (select 'log-' || l.id::text, l.created_at,
       case when l.order_id is not null then 'orders' else 'samples' end,
       coalesce(o.customer, s.customer), coalesce(o.order_name, s.product_name),
       coalesce(l.action_type, 'note'),
       case when initial_description.changes is not null then initial_description.changes -> 'description' ->> 'old' else l.description end,
       case when initial_quantity.changes is not null then (initial_quantity.changes -> 'shipped_qty' ->> 'old')::integer else l.shipped_qty end,
       l.author_id, null::jsonb
     from public.production_logs l
     left join public.orders o on o.id = l.order_id and l.sample_id is null
     left join public.samples s on s.id = l.sample_id and l.order_id is null
     left join lateral (
       select e.changes from public.activity_events e
       where e.log_id = l.id and e.record_id = l.order_id and e.record_type = 'orders' and e.changes ? 'description'
       order by e.occurred_at, e.id limit 1
     ) initial_description on l.action_type = 'shipment'
     left join lateral (
       select e.changes from public.activity_events e
       where e.log_id = l.id and e.record_id = l.order_id and e.record_type = 'orders' and e.changes ? 'shipped_qty'
       order by e.occurred_at, e.id limit 1
     ) initial_quantity on l.action_type = 'shipment'
     where not coalesce(l.is_deleted, false) and l.created_at is not null
       and (o.id is not null or s.id is not null)
     order by l.created_at desc, l.id desc limit 15)
    union all
    (select 'event-' || e.id::text, e.occurred_at, e.record_type,
       coalesce(o.customer, s.customer), coalesce(o.order_name, s.product_name),
       case when e.log_id is null then 'change' else 'shipment_edit' end,
       null::text, null::integer, e.actor_id, e.changes
     from public.activity_events e
     left join public.orders o on e.record_type = 'orders' and o.id = e.record_id
     left join public.samples s on e.record_type = 'samples' and s.id = e.record_id
     left join public.production_logs l on l.id = e.log_id and l.order_id = e.record_id
     where (o.id is not null or s.id is not null)
       and (e.log_id is null or (l.id is not null and not coalesce(l.is_deleted, false)))
       and not (
         e.log_id is null and e.changes ? 'status'
         and not (e.changes ?| array['produced_qty', 'painted_qty', 'ready_to_ship_qty', 'active_stages', 'is_archived'])
         and exists (
           select 1 from public.production_logs duplicate
           where duplicate.created_at = e.occurred_at
             and duplicate.action_type in ('status', 'status_note')
             and ((e.record_type = 'orders' and duplicate.order_id = e.record_id and duplicate.sample_id is null)
               or (e.record_type = 'samples' and duplicate.sample_id = e.record_id and duplicate.order_id is null))
         )
       )
     order by e.occurred_at desc, e.id desc limit 15)
  ) feed
  order by occurred_at desc, event_key desc limit 15;
$$;
revoke all on function public.live_activity_feed() from public, anon;
grant execute on function public.live_activity_feed() to authenticated;
notify pgrst, 'reload schema';
commit;

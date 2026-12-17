import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("canlı akış mevcut geçmişi ve yeni değişiklikleri türleri karıştırmadan sınırlar", async () => {
  const db = new PGlite();
  const order = "11111111-1111-4111-8111-111111111111";
  const sample = "22222222-2222-4222-8222-222222222222";
  const note = "33333333-3333-4333-8333-333333333333";
  const shipment = "44444444-4444-4444-8444-444444444444";
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$
        select 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid
      $$;
      grant usage on schema auth to authenticated;
      create table public.orders (
        id uuid primary key, customer text, order_name text, quantity integer,
        created_at timestamptz, status text, active_stages text[], produced_qty integer,
        painted_qty integer, ready_to_ship_qty integer, is_completed boolean, is_archived boolean
      );
      create table public.samples (
        id uuid primary key, customer text, product_name text, quantity integer,
        created_at timestamptz, status text, is_completed boolean, is_archived boolean
      );
      create table public.production_logs (
        id uuid primary key, order_id uuid, sample_id uuid, created_at timestamptz,
        action_type text, description text, shipped_qty integer, shipped_at date,
        author_id uuid, is_deleted boolean default false
      );
      grant select, insert, update on public.orders, public.samples, public.production_logs to authenticated;
    `);
    await db.exec(await readFile(new URL("../supabase/migrations/20261217170000_live_activity.sql", import.meta.url), "utf8"));
    await db.exec("set role authenticated");
    await db.query("insert into orders values ($1,'Müşteri A','Sipariş A',5000,now(),'Bekliyor',array[]::text[],0,0,0,false,false)", [order]);
    await db.query("insert into samples values ($1,'Müşteri B','Numune B',2,now(),'Bekliyor',false,false)", [sample]);
    await db.query("insert into production_logs(id,order_id,created_at,action_type,description) values ($1,$2,now(),'note','Üretim notu')", [note, order]);
    await db.query("insert into production_logs(id,order_id,created_at,action_type,shipped_qty,shipped_at) values ($1,$2,now(),'shipment',500,'2026-12-17')", [shipment, order]);
    await db.query("update orders set produced_qty=1500,painted_qty=1000,ready_to_ship_qty=500 where id=$1", [order]);
    await db.query("update production_logs set description='Yeni sevk notu' where id=$1", [shipment]);
    await db.query("update production_logs set shipped_qty=600 where id=$1", [shipment]);
    await db.query("update samples set status='Sevk Edildi',is_completed=true,is_archived=true where id=$1", [sample]);

    let rows = (await db.query("select * from public.live_activity_feed()")).rows;
    assert(rows.some((row) => row.kind === "created" && row.record_type === "orders" && row.record_name === "Sipariş A"));
    assert(rows.some((row) => row.kind === "created" && row.record_type === "samples" && row.record_name === "Numune B"));
    assert(rows.some((row) => row.kind === "note" && row.description === "Üretim notu"));
    assert(rows.some((row) => row.kind === "shipment" && row.quantity === 500 && row.customer === "Müşteri A"));
    assert(rows.some((row) => row.kind === "shipment_edit" && row.changes.shipped_qty.old === 500 && row.changes.shipped_qty.new === 600));
    const quantities = rows.find((row) => row.changes?.produced_qty);
    assert.deepEqual(quantities.changes.produced_qty, { old: 0, new: 1500 });
    assert.equal(quantities.changes.painted_qty.new, 1000);
    assert.equal(quantities.changes.ready_to_ship_qty.new, 500);
    assert(rows.some((row) => row.record_type === "samples" && row.changes?.status?.new === "Sevk Edildi" && row.changes.is_archived.new));
    await assert.rejects(db.exec("insert into activity_events(record_type,record_id,changes) values ('orders','11111111-1111-4111-8111-111111111111','{}')"), /permission denied/);
    await db.exec("reset role; alter table samples enable row level security; create policy hidden_samples on samples for select to authenticated using (false); set role authenticated;");
    rows = (await db.query("select * from public.live_activity_feed()")).rows;
    assert(!rows.some((row) => row.record_type === "samples"));
    await db.exec("reset role; drop policy hidden_samples on samples; alter table samples disable row level security; set role authenticated;");
    await db.exec("reset role; alter table production_logs enable row level security; create policy visible_notes on production_logs for select to authenticated using (action_type <> 'shipment'); set role authenticated;");
    assert.equal((await db.query("select count(*)::int as total from activity_events where log_id=$1", [shipment])).rows[0].total, 0);
    rows = (await db.query("select * from public.live_activity_feed()")).rows;
    assert(!rows.some((row) => row.kind === "shipment" || row.kind === "shipment_edit"));
    await db.exec("reset role; drop policy visible_notes on production_logs; alter table production_logs disable row level security; set role authenticated;");
    await db.exec("begin");
    await db.query("update samples set status='Boyada' where id=$1", [sample]);
    const statusLog = "55555555-5555-4555-8555-555555555555";
    await db.query("insert into production_logs(id,sample_id,created_at,action_type,description) values ($1,$2,now(),'status','Durum değişti')", [statusLog, sample]);
    await db.exec("commit");
    rows = (await db.query("select * from public.live_activity_feed()")).rows;
    assert.equal(rows.filter((row) => row.record_type === "samples" && (row.kind === "status" || row.changes?.status?.new === "Boyada")).length, 1);
    await db.query("update production_logs set is_deleted=true where id=$1", [statusLog]);
    rows = (await db.query("select * from public.live_activity_feed()")).rows;
    assert(!rows.some((row) => row.kind === "status" || row.changes?.status?.new === "Boyada"));
    await db.query("update production_logs set is_deleted=true where id=$1", [shipment]);
    rows = (await db.query("select * from public.live_activity_feed()")).rows;
    assert(!rows.some((row) => row.kind === "shipment" || row.kind === "shipment_edit"));
    assert(rows.some((row) => row.record_type === "samples" && row.kind === "created"));

    await db.query(`insert into production_logs(id,order_id,created_at,action_type,description)
      select gen_random_uuid(), $1::uuid, now() + (n || ' seconds')::interval, 'note', n::text
      from generate_series(1,20) n`, [order]);
    rows = (await db.query("select * from public.live_activity_feed()")).rows;
    assert.equal(rows.length, 15);
    assert.equal(rows[0].description, "20");
    assert.equal(rows.at(-1).description, "6");
    assert.equal((await db.query("select count(*)::int as total from production_logs")).rows[0].total, 23);
    await db.exec("reset role");
    await db.query("delete from samples where id=$1", [sample]);
    assert.equal((await db.query("select count(*)::int as total from activity_events where sample_id=$1", [sample])).rows[0].total, 0);
  } finally {
    await db.close();
  }
});

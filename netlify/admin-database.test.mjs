import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { createAdminHandler } from "./functions/admin.mjs";
import { createBackupHandler } from "./functions/backup.mjs";

test("gercek postgres fonksiyonlari yonetici yetkisini, deneme sinirini ve normal cikisi uygular", async () => {
  const db = new PGlite();
  const userId = "22222222-2222-4222-8222-222222222222";
  const sessionId = "11111111-1111-4111-8111-111111111111";
  const token = `header.${Buffer.from(JSON.stringify({ session_id: sessionId })).toString("base64url")}.signature`;
  const env = {
    SUPABASE_URL: "https://example.test", SUPABASE_ANON_KEY: "public",
    SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test", MODDISPLAY_AUTH_EMAIL: "shared@example.test",
    BACKUP_ADMIN_PASSWORD: "a-different-long-password",
  };
  try {
    await db.exec("create role anon; create role authenticated; create role service_role; create schema auth; create table auth.sessions (id uuid primary key, user_id uuid, not_after timestamptz);");
    await db.query("insert into auth.sessions (id,user_id) values ($1,$2)", [sessionId, userId]);
    const migration = await readFile(new URL("../supabase/migrations/20261216110000_backup_admin.sql", import.meta.url), "utf8");
    await db.exec(migration);
    await db.exec(migration);
    await db.exec("set role authenticated");
    await assert.rejects(db.query("select * from backup_admin_private.sessions"), /permission denied/);
    await assert.rejects(db.query("select public.backup_admin_attempt($1)", ["a".repeat(64)]), /permission denied/);
    await db.exec("reset role");
    const service = {
      async rpc(name, args) {
        try {
          const values = Object.values(args);
          const result = await db.query(`select public.${name}(${values.map((_, i) => `$${i + 1}`).join(",")}) as value`, values);
          const value = result.rows[0].value;
          return { data: value instanceof Date ? value.toISOString() : value, error: null };
        } catch (error) {
          return { data: null, error };
        }
      },
      from() { return { select: async () => ({ error: null }) }; },
    };
    const makeClient = (_url, key) => key === "public"
      ? { auth: { getUser: async () => ({ data: { user: { id: userId, email: env.MODDISPLAY_AUTH_EMAIL } }, error: null }) } }
      : service;
    const admin = createAdminHandler({ env, makeClient });
    const backup = createBackupHandler({ env, makeClient });
    function request(body, cookie = "") {
      return new Request("https://app.test/.netlify/functions/admin", {
        method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", cookie }, body: JSON.stringify(body),
      });
    }

    for (let i = 0; i < 5; i++) {
      assert.equal((await admin(request({ action: "login", password: "wrong" }), { ip: "10.0.0.1" })).status, 401);
    }
    assert.equal((await admin(request({ action: "login", password: env.BACKUP_ADMIN_PASSWORD }), { ip: "10.0.0.1" })).status, 429);
    const login = await admin(request({ action: "login", password: env.BACKUP_ADMIN_PASSWORD }), { ip: "10.0.0.2" });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie");
    assert.equal((await backup(request({ action: "check" }, cookie))).status, 200);
    await db.exec("delete from auth.sessions");
    assert.equal((await backup(request({ action: "check" }, cookie))).status, 403);
    assert.equal((await (await admin(request({ action: "status" }, cookie))).json()).active, false);
  } finally {
    await db.close();
  }
});

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { test } from "node:test";
import { createAdminHandler } from "./functions/admin.mjs";

const userId = "22222222-2222-4222-8222-222222222222";
const sessionId = "11111111-1111-4111-8111-111111111111";
const token = `header.${Buffer.from(JSON.stringify({ session_id: sessionId })).toString("base64url")}.signature`;
const env = {
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_ANON_KEY: "public",
  SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test",
  MODDISPLAY_AUTH_EMAIL: "shared@example.test",
  BACKUP_ADMIN_PASSWORD: "a-different-long-password",
};

function harness({ email = env.MODDISPLAY_AUTH_EMAIL, invalid = false } = {}) {
  const sessions = new Map();
  let attempts = 0;
  const service = {
    async rpc(name, args) {
      if (name === "backup_admin_attempt") return { data: ++attempts > 5 ? 900 : 0 };
      if (name === "backup_admin_create_session") {
        const expiry = new Date(Date.now() + 1800000).toISOString();
        sessions.set(args.p_token_hash, { ...args, expiry });
        return { data: expiry };
      }
      if (name === "backup_admin_session") {
        const session = sessions.get(args.p_token_hash);
        return { data: session && session.p_auth_session_id === args.p_auth_session_id &&
          session.p_user_id === args.p_user_id ? session.expiry : null };
      }
      if (name === "backup_admin_end_session") {
        sessions.delete(args.p_token_hash);
        return { data: null };
      }
      throw new Error("unexpected rpc");
    },
  };
  const makeClient = (_url, key) => key === env.SUPABASE_ANON_KEY
    ? { auth: { getUser: async () => ({ data: { user: invalid ? null : { id: userId, email } }, error: invalid ? {} : null }) } }
    : service;
  return { handler: createAdminHandler({ env, makeClient }), sessions };
}

function request(body, { cookie = "", accessToken = token, origin = "https://app.test" } = {}) {
  return new Request("https://app.test/.netlify/functions/admin", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}`, cookie, origin },
    body: JSON.stringify(body),
  });
}

test("hatali sifre ve yetkisiz kullanici yonetici olamaz, denemeler sinirlanir", async () => {
  const { handler } = harness();
  for (let i = 0; i < 5; i++) {
    const response = await handler(request({ action: "login", password: "wrong" }), { ip: "127.0.0.1" });
    assert.equal(response.status, 401);
    assert(!response.headers.get("set-cookie"));
  }
  assert.equal((await handler(request({ action: "login", password: env.BACKUP_ADMIN_PASSWORD }), { ip: "127.0.0.1" })).status, 429);
  assert.equal((await harness({ email: "other@example.test" }).handler(request({ action: "login", password: env.BACKUP_ADMIN_PASSWORD }))).status, 401);
  assert.equal((await harness({ invalid: true }).handler(request({ action: "login", password: env.BACKUP_ADMIN_PASSWORD }))).status, 401);
  assert.equal((await handler(request({ action: "status" }, { origin: "https://other.test" }))).status, 403);
});

test("sunucuda dogrulanan sureli oturum bagli kullanici icin acilir ve iptal edilir", async () => {
  const { handler, sessions } = harness();
  const response = await handler(request({ action: "login", password: env.BACKUP_ADMIN_PASSWORD }), { ip: "127.0.0.1" });
  assert.equal(response.status, 200);
  const cookie = response.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly; Secure; SameSite=Strict; Max-Age=1800/);
  assert(!JSON.stringify(await response.json()).includes(env.BACKUP_ADMIN_PASSWORD));
  assert.equal((await (await handler(request({ action: "status" }, { cookie }))).json()).active, true);
  const otherSession = `header.${Buffer.from(JSON.stringify({ session_id: "33333333-3333-4333-8333-333333333333" })).toString("base64url")}.signature`;
  assert.equal((await (await handler(request({ action: "status" }, { cookie, accessToken: otherSession }))).json()).active, false);
  const entry = [...sessions.values()][0];
  entry.expiry = new Date(Date.now() - 1000).toISOString();
  assert.equal((await (await handler(request({ action: "status" }, { cookie }))).json()).active, false);
  entry.expiry = new Date(Date.now() + 1000).toISOString();
  const logout = await handler(request({ action: "logout" }, { cookie }));
  assert.match(logout.headers.get("set-cookie"), /Max-Age=0/);
  assert.equal((await (await handler(request({ action: "status" }, { cookie }))).json()).active, false);
});

import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { backupDatabase, databaseTarget } from "./database-backup.mjs";

const ref = "abcdefghijklmnopqrst";
const password = "test-password-only";
const dump = `CREATE SCHEMA "auth";
COPY "auth"."users" ("id") FROM stdin;
user-1
\\.
COPY "auth"."identities" ("id") FROM stdin;
identity-1
\\.
COPY "public"."orders" ("id") FROM stdin;
order-1
order-2
\\.
`;

async function root(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "database-backup-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function fakeRunner({ wrongCount = false, missingAuth = false, changedTables = false } = {}) {
  let queries = 0;
  const calls = [];
  async function run(command, args, options) {
    calls.push({ command, args });
    assert.equal(args.join(" ").includes(password), false);
    if (command === "supabase") {
      assert.equal(options.environment.PGPASSWORD, password);
      assert.match(args.find((arg) => arg.startsWith("--remote=")), /^--remote=postgresql:\/\/postgres\./);
      await writeFile(args[args.indexOf("-f") + 1], "roles");
    } else if (options.outputFile) {
      await writeFile(options.outputFile, missingAuth ? dump.replace('COPY "auth"."identities" ("id") FROM stdin;\nidentity-1\n\\.\n', "") : dump);
    } else {
      queries += 1;
      assert.ok(options.input.startsWith(`${password}\n`));
      if (queries < 3) {
        return [
          '["auth","users"]',
          '["auth","identities"]',
          changedTables && queries === 2 ? '["public","changed"]' : '["public","orders"]',
        ].join("\n");
      }
      return [[0, "1"], [1, "1"], [2, wrongCount ? "3" : "2"]].map((row) => JSON.stringify(row)).join("\n");
    }
    return "";
  }
  return { run, calls };
}

test("dogrudan baglanti bilgileri yalnizca ayni Supabase projesini hedefler", () => {
  assert.match(databaseTarget(ref, "aws-0-eu-west-1.pooler.supabase.com").url, /sslmode=verify-full/);
  assert.throws(() => databaseTarget(ref, "wrong.example"), /eslesmiyor/);
  assert.throws(() => databaseTarget(ref, "db.other.supabase.co"), /eslesmiyor/);
});

test("Auth dahil dokum katalog ve kayit sayilariyla karsilastirilir", async (t) => {
  const directory = await root(t);
  const fake = fakeRunner();
  const tables = await backupDatabase({ projectRef: ref, host: "aws-0-eu-west-1.pooler.supabase.com", password, directory }, fake.run);
  assert.equal(tables.length, 3);
  assert.equal(tables[2].count, 2);
  assert.equal(fake.calls[0].args.some((arg) => arg.includes(ref)), true);
  assert.ok(fake.calls.filter((call) => call.command === "docker").every((call) => !call.args.includes("--remote")));
});

test("eksik Auth, degisen katalog veya uyusmayan kayitlar reddedilir", async (t) => {
  for (const scenario of [{ missingAuth: true }, { changedTables: true }, { wrongCount: true }]) {
    const directory = await root(t);
    await assert.rejects(backupDatabase({ projectRef: ref, host: `db.${ref}.supabase.co`, password, directory }, fakeRunner(scenario).run));
  }
});

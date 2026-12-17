import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { commandInvocation } from "./backup.mjs";

const IMAGE = "public.ecr.aws/supabase/postgres:17.12.0.002";
const CLI_PACKAGE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "node_modules", "supabase");
const QUOTED_IDENTIFIER = '"(?:[^"\\r\\n]|"")+"';
const COPY_LINE = new RegExp(`^COPY (${QUOTED_IDENTIFIER}\\.${QUOTED_IDENTIFIER}) \\(.*\\) FROM stdin;$`);

export function databaseTarget(projectRef, host) {
  if (!/^[a-z0-9]{20}$/.test(projectRef || "") || typeof host !== "string") {
    throw new Error("Proje referansi veya veritabani sunucusu gecersiz.");
  }
  const direct = host === `db.${projectRef}.supabase.co`;
  const pooler = /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(host);
  if (!direct && !pooler) throw new Error("Veritabani sunucusu Supabase projesiyle eslesmiyor.");
  const user = direct ? "postgres" : `postgres.${projectRef}`;
  return { host, user, url: `postgresql://${user}@${host}:5432/postgres?sslmode=verify-full` };
}

function cleanEnvironment() {
  const env = {};
  const allowed = /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|SYSTEMDRIVE|USERPROFILE|HOME|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|TEMP|TMP|DOCKER_HOST|DOCKER_CONTEXT|DOCKER_CONFIG|DOCKER_CERT_PATH|DOCKER_TLS_VERIFY|LANG|LC_ALL)$/i;
  for (const [key, value] of Object.entries(process.env)) {
    if (allowed.test(key) && value !== undefined) env[key] = value;
  }
  return env;
}

async function run(command, args, { input = "", outputFile, environment = {} } = {}) {
  const invocation = commandInvocation(command, args);
  const child = spawn(invocation.executable, invocation.args, {
    shell: false,
    env: { ...cleanEnvironment(), ...environment },
    stdio: ["pipe", "pipe", "ignore"],
  });
  let output = "";
  const exit = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve() : reject(new Error("Komut basarisiz.")));
  });
  const sink = outputFile ? createWriteStream(outputFile, { flags: "wx" }) : null;
  const read = sink ? pipeline(child.stdout, sink) : (async () => {
    for await (const chunk of child.stdout) {
      output += chunk.toString("utf8");
      if (output.length > 16 * 1024 * 1024) throw new Error("Yanit cok buyuk.");
    }
  })();
  try {
    await Promise.all([exit, read, pipeline(Readable.from([input]), child.stdin)]);
  } catch {
    child.kill();
    throw new Error(`${command}: veritabani yedekleme islemi tamamlanamadi.`);
  }
  return output;
}

export async function copyCounts(file) {
  const counts = new Map();
  let current = null;
  const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  for await (const line of lines) {
    if (current !== null) {
      if (line === "\\.") current = null;
      else {
        const next = counts.get(current) + 1;
        if (!Number.isSafeInteger(next)) throw new Error("Veritabani kayit sayisi desteklenen siniri asiyor.");
        counts.set(current, next);
      }
      continue;
    }
    const match = COPY_LINE.exec(line);
    if (match) {
      current = match[1];
      if (counts.has(current)) throw new Error("Veritabani dokumunde tekrarlanan tablo var.");
      counts.set(current, 0);
    } else if (line.startsWith("COPY ")) {
      throw new Error("Veritabani dokumunde desteklenmeyen COPY bicimi var.");
    }
  }
  if (current !== null || !counts.has('"auth"."users"') || !counts.has('"auth"."identities"')) {
    throw new Error("Veritabani dokumu eksik veya Auth tablolari bulunamadi.");
  }
  return counts;
}

function dockerArgs(target, executable) {
  return [
    "run", "--rm", "-i", "--pull=never",
    "-e", `PGHOST=${target.host}`, "-e", "PGPORT=5432", "-e", `PGUSER=${target.user}`,
    "-e", "PGDATABASE=postgres", "-e", "PGSSLMODE=verify-full",
    "-e", "PGSSLROOTCERT=/etc/ssl/certs/ca-certificates.crt",
    "-e", "PGOPTIONS=-c default_transaction_read_only=on",
    "--entrypoint", "sh", IMAGE, "-c",
    `IFS= read -r PGPASSWORD || exit 1; export PGPASSWORD; exec ${executable}`,
  ];
}

function parseRows(text) {
  try {
    return text.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    throw new Error("Veritabani sayim yaniti okunamadi.");
  }
}

function quoteIdentifier(value) {
  return `"${value.replaceAll('"', '""')}"`;
}

export const TABLES_SQL = `SELECT json_build_array(n.nspname, c.relname)::text
FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'f') AND n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\\_%' ESCAPE '\\'
ORDER BY n.nspname, c.relname;`;

export async function backupDatabase({ projectRef, host, password, directory }, runCommand = run) {
  const target = databaseTarget(projectRef, host);
  if (typeof password !== "string" || !password || /[\r\n]/.test(password)) {
    throw new Error("Veritabani parolasi gecersiz.");
  }
  const cli = JSON.parse(await readFile(path.join(CLI_PACKAGE, "package.json"), "utf8"));
  if (cli.version !== "3.6.0" || !(await stat(path.join(CLI_PACKAGE, "dist", "supabase.js"))).isFile()) {
    throw new Error("Dogrulanmis proje ici Supabase CLI 3.6.0 gereklidir.");
  }
  const pgDump = dockerArgs(target, "pg_dump --no-password --quote-all-identifiers");
  const psql = dockerArgs(target, "psql --no-password -X -q -A -t -v ON_ERROR_STOP=1");
  const query = async (sql) => parseRows(await runCommand("docker", psql, { input: `${password}\n${sql}\n` }));

  const roles = path.join(directory, "roles.sql");
  await runCommand("supabase", ["db", "dump", `--remote=${target.url}`, "-f", roles, "--role-only"], {
    environment: { PGPASSWORD: password },
  });
  if (!(await stat(roles)).size) throw new Error("Veritabani rolleri bos.");
  const before = await query(TABLES_SQL);
  const full = path.join(directory, "database.sql");
  await runCommand("docker", pgDump, { input: `${password}\n`, outputFile: full });
  if (!(await stat(full)).size) throw new Error("Veritabani dokumu bos.");
  const counts = await copyCounts(full);
  const after = await query(TABLES_SQL);
  if (JSON.stringify(before) !== JSON.stringify(after) || !after.length) {
    throw new Error("Yedekleme sirasinda veritabani tablolari degisti.");
  }
  for (const row of after) {
    if (!Array.isArray(row) || row.length !== 2 || row.some((value) => typeof value !== "string") ||
        !counts.has(`${quoteIdentifier(row[0])}.${quoteIdentifier(row[1])}`)) {
      throw new Error("Veritabani dokumunde beklenen bir tablo bulunamadi.");
    }
  }
  const tables = [...counts.keys()];
  const sql = tables.map((table, i) => `SELECT json_build_array(${i}, count(*)::text)::text FROM ${table}`).join(" UNION ALL ") + ";";
  const sourceCounts = await query(sql);
  if (sourceCounts.length !== tables.length || sourceCounts.some((row) =>
    !Array.isArray(row) || !Number.isSafeInteger(row[0]) || row[0] < 0 || row[0] >= tables.length ||
    !/^\d+$/.test(row[1]) || BigInt(row[1]) !== BigInt(counts.get(tables[row[0]])))) {
    throw new Error("Veritabani kayit sayilari dokumle uyusmuyor.");
  }
  if (new Set(sourceCounts.map((row) => row[0])).size !== tables.length) {
    throw new Error("Veritabani sayim yaniti eksik.");
  }
  return tables.map((table) => ({ table, count: counts.get(table) }));
}

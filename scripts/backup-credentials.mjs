import { spawn } from "node:child_process";
import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const DPAPI = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$data = [Convert]::FromBase64String([Console]::In.ReadToEnd())
$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser
$result = [System.Security.Cryptography.ProtectedData]::OPERATION($data, $null, $scope)
[Console]::Out.Write([Convert]::ToBase64String($result))`;

async function dpapi(operation, bytes) {
  if (process.platform !== "win32") throw new Error("Windows kimlik korumasi yalnizca Windows'ta kullanilabilir.");
  const command = DPAPI.replace("OPERATION", operation);
  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], {
    stdio: ["pipe", "pipe", "ignore"],
    windowsHide: true,
  });
  let output = "";
  const exit = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve() : reject(new Error("DPAPI islemi basarisiz.")));
  });
  const read = (async () => {
    for await (const chunk of child.stdout) {
      output += chunk.toString("ascii");
      if (output.length > 1024 * 1024) throw new Error("DPAPI yaniti cok buyuk.");
    }
  })();
  try {
    await Promise.all([exit, read, pipeline(Readable.from([bytes.toString("base64")]), child.stdin)]);
  } catch {
    child.kill();
    throw new Error("Windows kimlik bilgileri sifrelenemedi veya acilamadi.");
  }
  if (!output || !/^[A-Za-z0-9+/]+={0,2}$/.test(output)) {
    throw new Error("Windows kimlik bilgileri yaniti gecersiz.");
  }
  return Buffer.from(output, "base64");
}

export async function saveCredentials(file, credentials, { replace = false } = {}) {
  const encrypted = await dpapi("Protect", Buffer.from(JSON.stringify(credentials), "utf8"));
  await mkdir(path.dirname(file), { recursive: true });
  if (!replace) {
    await writeFile(file, encrypted, { flag: "wx" });
    return;
  }
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, encrypted, { flag: "wx" });
  try {
    await rename(temporary, file);
  } catch (error) {
    await unlink(temporary);
    throw error;
  }
}

export async function loadCredentials(file) {
  const encrypted = await readFile(file);
  const decrypted = await dpapi("Unprotect", encrypted);
  try {
    return JSON.parse(decrypted.toString("utf8"));
  } catch {
    throw new Error("Windows kimlik bilgileri dosyasi gecersiz.");
  } finally {
    decrypted.fill(0);
  }
}

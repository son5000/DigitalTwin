import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const desktop = import.meta.dirname;
const { version } = JSON.parse(await readFile(path.join(desktop, "package.json"), "utf8"));
const name = "checkD-Setup-" + version + "-x64.msi";
const source = path.join(desktop, "dist", name);
const folder = path.join(desktop, "dist", "checkD-USB-" + version + "-x64");
const staged = path.join(folder, name);

async function sha256(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

await mkdir(folder, { recursive: true });
const expected = await sha256(source);
await copyFile(source, staged);
if (await sha256(staged) !== expected) throw new Error("USB 배포용 MSI 복사본을 확인하세요.");
const template = await readFile(path.join(desktop, "Install.cmd.in"), "utf8");
const script = template.replaceAll("@MSI@", name).replaceAll("@SHA256@", expected).replace(/\r?\n/g, "\r\n");
await writeFile(path.join(folder, "Install.cmd"), script);
console.log(folder, expected);

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { get } from "node:http";
import { loadConfig, startServer } from "../desktop/server.cjs";

function tempFolder(t) {
  const dir = mkdtempSync(join(tmpdir(), "checkd-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("현장 설치본은 로컬 18446 포트를 기본으로 사용하고 설정한 두 API 주소를 우선한다", (t) => {
  const file = join(tempFolder(t), "server.json");
  const defaults = { VITE_PROJECT_API_BASE: "http://127.0.0.1:18446/api/v1", VITE_MONITORING_API_BASE: "http://127.0.0.1:18446/api/fe/v1" };
  assert.deepEqual(loadConfig(file), defaults);
  writeFileSync(file, JSON.stringify({ VITE_PROJECT_API_BASE: "", VITE_MONITORING_API_BASE: "" }));
  assert.deepEqual(loadConfig(file), defaults);
  const config = { VITE_PROJECT_API_BASE: "http://192.168.1.2:8080/api/v1", VITE_MONITORING_API_BASE: "https://intranet/api/fe/v1" };
  writeFileSync(file, "\uFEFF" + JSON.stringify({ ...config, VITE_PROJECT_API_BASE: config.VITE_PROJECT_API_BASE + "/", ignored: true }));
  assert.deepEqual(loadConfig(file), config);
  for (const value of ["file:///test", "http://user:pass@host/", "https://host/api?token=1", "invalid"]) {
    writeFileSync(file, JSON.stringify({ VITE_PROJECT_API_BASE: value }));
    assert.throws(() => loadConfig(file));
  }
});

test("로컬 서버는 앱 경로, 한글 파일, 글꼴을 제공하며 외부 호스트와 경로 이탈을 차단한다", async (t) => {
  const dir = tempFolder(t);
  const root = join(dir, "web");
  mkdirSync(root);
  writeFileSync(join(root, "index.html"), "checkD");
  writeFileSync(join(root, "설비 (앞).obj"), "mesh");
  writeFileSync(join(root, "test.woff2"), "font");
  const config = loadConfig(join(dir, "server.json"));
  const { origin, server } = await startServer(root, config, 0);
  t.after(() => server.close());
  assert.equal(server.address().address, "127.0.0.1");
  for (const url of ["/", "/projects", "/viewer?project=test", "/editor", "/custom/buildings/new"]) {
    const response = await fetch(origin + url);
    assert.equal(await response.text(), "checkD");
  }
  assert.equal(await (await fetch(origin + "/설비 (앞).obj?rev=1")).text(), "mesh");
  const font = await fetch(origin + "/test.woff2", { method: "HEAD" });
  assert.equal(font.headers.get("content-type"), "font/woff2");
  assert.equal(font.headers.get("content-length"), "4");
  const settings = await fetch(origin + "/checkd-config.js");
  assert.equal(await settings.text(), `globalThis.checkDConfig = Object.freeze(${JSON.stringify(config)});`);
  assert.equal(settings.headers.get("cache-control"), "no-store");
  for (const url of ["/missing.js", "/api/v1/projects", "/..%2fserver.json", "/..%5cserver.json"]) {
    assert.equal((await fetch(origin + url)).status, 404);
  }
  assert.equal((await fetch(origin + "/%xx")).status, 400);
  assert.equal((await fetch(origin, { method: "POST" })).status, 405);
  const rejected = await new Promise((resolve, reject) => {
    get(origin, { headers: { Host: "other.invalid" } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on("error", reject);
  });
  assert.equal(rejected, 403);
});

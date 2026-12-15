import test from "node:test";
import assert from "node:assert/strict";
import { createSaveFailureReport, diagnosticRequest, dismissSaveFailure, getSaveFailure, reportSaveFailure, responseError, SAVE_LOG_KEY, sanitizeDiagnostic } from "../src/features/portal/projects/projectSaveDiagnostics.js";

test("HTTP validation errors preserve request IDs, fields, timings and safe request metadata", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ request_id: "server-trace", error: { code: "BAD_LAYOUT", message: "wrong version", fields: [{ path: "layout.version", expected: 18 }], token: "private" } }, { status: 422 });
  try {
    await assert.rejects(diagnosticRequest("https://api.invalid/draft?token=private", { method: "PUT", body: JSON.stringify({ clientRequestId: "client-trace", baseRevision: 3, layout: { privateContent: "not-logged" } }) }), (error) => {
      const report = createSaveFailureReport(error, { localSaved: true });
      const request = report.causes[0].request;
      assert.equal(error.status, 422); assert.equal(error.fields[0].path, "layout.version");
      assert.equal(request.requestId, "server-trace"); assert.equal(request.clientRequestId, "client-trace");
      assert.equal(request.baseRevision, 3); assert.ok(request.bodyBytes > 0); assert.ok(request.durationMs >= 0);
      assert.equal(request.url, "https://api.invalid/draft");
      assert.doesNotMatch(JSON.stringify(report), /private|not-logged/);
      return true;
    });
  } finally { globalThis.fetch = original; }
});

test("non-JSON proxy responses and nested wrapped errors remain diagnosable", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response("<h1>upstream too large</h1>", { status: 413, headers: { "x-request-id": "proxy-id" } });
  try {
    let failure; try { await diagnosticRequest("https://api.invalid/assets"); } catch (error) { failure = error; }
    const wrapped = new Error("asset upload failed", { cause: failure });
    wrapped.saveStage = "자산 업로드";
    const report = createSaveFailureReport(wrapped);
    assert.equal(report.stage, "자산 업로드"); assert.equal(report.causes[1].request.requestId, "proxy-id");
    assert.match(report.causes[1].request.responseBody, /upstream too large/);
    assert.match(report.hint, /크기 제한/);
  } finally { globalThis.fetch = original; }
});

test("timeout, user cancellation and unreadable network failures are distinct", async () => {
  const original = globalThis.fetch;
  const keepAlive = setInterval(() => {}, 100);
  try {
    globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };
    await assert.rejects(diagnosticRequest("https://api.invalid/draft"), (error) => {
      assert.equal(error.requestInfo.failureType, "NETWORK");
      assert.match(createSaveFailureReport(error).hint, /확정할 수 없습니다/); return true;
    });
    globalThis.fetch = async (url, { signal }) => new Promise((resolve, reject) => {
      if (signal.aborted) reject(signal.reason);
      else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    await assert.rejects(diagnosticRequest("https://api.invalid/draft", {}, 5), (error) => error.requestInfo.failureType === "TIMEOUT");
    const controller = new AbortController(); controller.abort();
    await assert.rejects(diagnosticRequest("https://api.invalid/draft", { signal: controller.signal }), (error) => error.requestInfo.failureType === "ABORTED");
  } finally { clearInterval(keepAlive); globalThis.fetch = original; }
});

test("successful HTTP with invalid application result retains response details", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ request_id: "success-but-invalid", data: { revision: -1 } });
  try {
    const { body } = await diagnosticRequest("https://api.invalid/draft");
    const error = responseError("invalid revision", body.data);
    assert.equal(error.requestInfo.status, 200); assert.equal(error.requestInfo.requestId, "success-but-invalid");
  } finally { globalThis.fetch = original; }
});

test("native upload uses separate idle windows for sending and validation, with no total timer", async (t) => {
  const original = globalThis.XMLHttpRequest;
  t.after(() => { globalThis.XMLHttpRequest = original; });
  const delays = [];
  const schedule = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (fn, delay) => {
    delays.push(delay);
    return schedule(fn, delay);
  });
  globalThis.XMLHttpRequest = class {
    upload = {};
    status = 413;
    responseText = "Request Entity Too Large";
    getResponseHeader(key) { return key === "x-request-id" ? "proxy-413" : null; }
    open(method) { assert.equal(method, "POST"); }
    send() {
      this.upload.onprogress({ loaded: 1024 });
      this.upload.onload();
      this.onprogress();
      this.onload();
      this.onloadend();
    }
  };
  await assert.rejects(diagnosticRequest("/project-assets", {
    method: "POST", body: new FormData(), nativeUpload: { maxFileBytes: 2147483648 },
  }, null), (error) => {
    const report = createSaveFailureReport(error);
    assert.equal(report.status, 413);
    assert.equal(report.requestId, "proxy-413");
    assert.equal(report.message, "Request Entity Too Large");
    assert.equal(report.limits.maxFileBytes, 2147483648);
    assert.equal(error.requestInfo.timeoutMs, null);
    assert.deepEqual(delays, [150000, 150000, 1860000, 1860000]);
    return true;
  });
});

test("logs redact credentials, stay bounded and survive a storage write failure", () => {
  assert.deepEqual(sanitizeDiagnostic({ password: "secret", headers: { Authorization: "Bearer hidden" } }), { password: "[REDACTED]", headers: { Authorization: "[REDACTED]" } });
  assert.equal(sanitizeDiagnostic("x".repeat(20000)).length, 16000);
  const oldStorage = globalThis.sessionStorage, oldConsole = console.error;
  let stored = "[]"; const logs = [];
  globalThis.sessionStorage = { getItem: () => stored, setItem: (key, value) => { assert.equal(key, SAVE_LOG_KEY); stored = value; } };
  console.error = (...args) => logs.push(args);
  try {
    for (let i = 0; i < 12; i++) reportSaveFailure(new Error(`failure ${i}`), { localSaved: true });
    assert.equal(JSON.parse(stored).length, 10); assert.equal(logs.length, 12);
    globalThis.sessionStorage.setItem = () => { throw new Error("quota"); };
    reportSaveFailure(new Error("last failure"));
    assert.match(getSaveFailure().logStorageNotice, /저장 실패/);
    dismissSaveFailure(); assert.equal(getSaveFailure(), null);
  } finally { globalThis.sessionStorage = oldStorage; console.error = oldConsole; }
});

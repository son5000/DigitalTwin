import test from "node:test";
import assert from "node:assert/strict";
import { subscribeCommunication, reportCommunicationError, getCommunication, dismissCommunication, viewerFetch } from "../src/features/portal/viewer/viewerCommunication.js";

test("viewer errors deduplicate across polling channels and clear when leaving", () => {
  reportCommunicationError(); assert.equal(getCommunication(), null);
  const stop = subscribeCommunication(() => {});
  try {
    reportCommunicationError({ name: "AbortError" }); assert.equal(getCommunication(), null);
    reportCommunicationError(); const first = getCommunication(); assert.match(first.message, /서버와 통신/);
    reportCommunicationError({}, { media: true }); const second = getCommunication();
    reportCommunicationError(); assert.equal(getCommunication(), second);
    dismissCommunication(); reportCommunicationError(); assert.equal(getCommunication(), null);
  } finally { stop(); }
  assert.equal(getCommunication(), null);
});

test("HTTP, network and timeout errors notify; mapping absence and cancellation do not", async () => {
  const original = globalThis.fetch;
  async function check(mock, options, expected, url = "https://example.invalid/frame") {
    const stop = subscribeCommunication(() => {}); globalThis.fetch = mock;
    try { await viewerFetch(url, options).catch(() => {}); assert.equal(Boolean(getCommunication()), expected); }
    finally { stop(); }
  }
  try {
    await check(async () => new Response(null, { status: 503 }), {}, true);
    await check(async () => new Response(null, { status: 404 }), {}, false, "https://example.invalid/equipment-mappings?projectId=a");
    await check(async () => new Response(null, { status: 404 }), {}, true);
    await check(async () => { throw new TypeError("Failed to fetch"); }, {}, true);
    await check(async () => { throw new DOMException("timeout", "TimeoutError"); }, {}, true);
    const controller = new AbortController(); controller.abort();
    await check(async () => { throw controller.signal.reason; }, { signal: controller.signal }, false);
  } finally { globalThis.fetch = original; }
});

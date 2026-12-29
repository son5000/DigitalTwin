import test from "node:test";
import assert from "node:assert/strict";
import { createOperationsCommand, loadOperations, saveOperationsCommand, validateOperationsSnapshot } from "../src/features/portal/viewer/operationsApi.js";
import { createOperationsStore } from "../src/features/portal/viewer/operationsStore.js";
import { createOperationsReport, emptyOperations, operationsKey, readStoredViewerPreferences, saveOperationRecord, updateNotification, viewerPreferencesKey } from "../src/features/portal/viewer/operationsModel.js";

const storage = () => { const entries = new Map(); return { entries, getItem: (key) => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value) }; };
const snapshot = (operations = emptyOperations(), revision = 0) => ({ projectId: "server/id", revision, operations });
const remote = (db, api) => createOperationsStore({ projectId: "local", serverProjectId: "server/id", storage: db, api });

test("GET encodes the server ID and rejects mismatched or malformed snapshots", async () => {
  const result = await loadOperations("server/id", undefined, async (path) => {
    assert.equal(path, "/projects/server%2Fid/operations"); return snapshot();
  });
  assert.equal(result.revision, 0);
  assert.equal(result.data.preferences, undefined);
  const { profile, ...withoutProfile } = emptyOperations();
  assert.deepEqual(validateOperationsSnapshot(snapshot(withoutProfile), "server/id").data.profile, {});
  assert.throws(() => validateOperationsSnapshot(snapshot({ ...emptyOperations(), assets: [{ id: "broken", name: null }] }), "server/id"));
  assert.throws(() => validateOperationsSnapshot(snapshot({ ...emptyOperations(), assets: [{ id: "broken", name: "자산", history: [null] }] }), "server/id"));
  assert.throws(() => validateOperationsSnapshot(snapshot(), "local"));
  assert.throws(() => validateOperationsSnapshot(snapshot(), "server/id", 0));
  assert.throws(() => validateOperationsSnapshot(snapshot({ ...emptyOperations(), reports: [{ id: "bad" }] }), "server/id"));
  assert.throws(() => validateOperationsSnapshot(snapshot({ ...emptyOperations(), people: [{ id: "bad", targets: {} }] }), "server/id"));
});

test("record updates send only editable fields and use authoritative returned history", async () => {
  const previous = emptyOperations();
  const next = saveOperationRecord(previous, "assets", { id: "floor/A:fan", name: "팬", status: "정상", sourceId: "derived", missing: true }, "forged");
  const command = createOperationsCommand(previous, next);
  const result = await saveOperationsCommand("server/id", 0, command, undefined, async (path, options) => {
    assert.equal(path, "/projects/server%2Fid/operations/assets/floor%2FA%3Afan");
    assert.equal(options.method, "PUT");
    const body = JSON.parse(options.body);
    assert.equal(body.baseRevision, 0);
    assert.ok(body.clientRequestId);
    for (const key of ["history", "createdAt", "sourceId", "missing", "actor"]) assert.equal(body[key], undefined);
    return snapshot({ ...next, assets: [{ ...next.assets[0], history: [{ actor: "authenticated" }] }] }, 1);
  });
  assert.equal(result.data.assets[0].history[0].actor, "authenticated");
});

test("contacts, tickets, reports and notifications have distinct commands without profile editing", () => {
  const previous = emptyOperations();
  const person = saveOperationRecord(previous, "people", { name: "AS", kind: "AS센터", archived: true });
  assert.match(createOperationsCommand(previous, person).path, /^\/people\//);
  const ticket = saveOperationRecord(previous, "tickets", { title: "정비", assetId: "fan", priority: "보통", status: "접수", description: "소음" });
  assert.match(createOperationsCommand(previous, ticket).path, /^\/tickets\//);
  const report = createOperationsReport(previous, [{ id: "fan" }], { title: "월간", from: "2026-11-01", to: "2026-11-30", assetId: "fan" });
  const command = createOperationsCommand(previous, { ...previous, reports: [report] });
  assert.equal(command.method, "POST");
  assert.equal(command.record.assetId, "fan");
  assert.equal(command.record.assets, undefined);
  assert.equal(command.record.timeZone, "Asia/Seoul");
  const notified = { ...previous, notifications: [{ id: "server-alarm", status: "미확인" }] };
  assert.deepEqual(createOperationsCommand(notified, updateNotification(notified, "server-alarm", "확인", "forged")).record, { status: "확인", note: "" });
  assert.throws(() => createOperationsCommand(previous, notified));
  assert.throws(() => createOperationsCommand(previous, { ...previous, profile: { name: "표시명" } }));
  assert.throws(() => createOperationsCommand(person, previous));
});

test("server source never imports legacy business data or generated viewer notifications", async () => {
  const db = storage();
  db.setItem(operationsKey("local"), JSON.stringify({ ...emptyOperations(), assets: [{ id: "legacy" }], profile: { name: "legacy" }, preferences: { theme: "dark" } }));
  const before = db.getItem(operationsKey("local"));
  const store = remote(db, { load: async () => ({ data: emptyOperations(), revision: 0 }), save: () => assert.fail("unexpected write") });
  await store.reload();
  store.ingest([{ id: "synthetic-alert" }]);
  assert.equal(store.snapshot().data.assets.length, 0);
  assert.deepEqual(store.snapshot().data.profile, {});
  assert.equal(store.snapshot().data.preferences.theme, "dark");
  await store.change((data) => ({ ...data, preferences: { theme: "light", secret: "excluded" } }));
  assert.equal(db.getItem(operationsKey("local")), before);
  assert.deepEqual(JSON.parse(db.getItem(viewerPreferencesKey("local"))), { theme: "light" });
});

test("operations load failures show user guidance without raw server messages", async () => {
  for (const [details, expected] of [
    [{ status: 404 }, /운영대장 API에서 404.*API 경로 또는 서버 배포 상태/],
    [{ status: 401 }, /로그인/],
    [{ status: 403 }, /조회할 권한/],
    [{ requestInfo: { failureType: "NETWORK" } }, /인터넷 연결/],
    [{ status: 503 }, /잠시 후/],
  ]) {
    const store = remote(storage(), { load: async () => { throw Object.assign(new Error("API resource was not found"), details); } });
    assert.equal(await store.reload(), false);
    assert.match(store.snapshot().error, expected);
    assert.doesNotMatch(store.snapshot().error, /API resource was not found/);
  }
});

test("unavailable server does not fall back, but local viewer settings still save", async () => {
  const db = storage();
  const store = remote(db, { load: async () => { throw new Error("404"); } });
  assert.equal(await store.reload(), false);
  assert.equal(store.snapshot().ready, false);
  assert.equal(await store.change((data) => saveOperationRecord(data, "assets", { name: "팬", status: "정상" })), false);
  assert.ok(await store.change((data) => ({ ...data, preferences: { theme: "dark" } })));
  assert.equal(db.getItem(operationsKey("local")), null);
});

test("duplicate submission is blocked, failed save preserves state and forces reload", async () => {
  let rejectWrite, calls = 0;
  const db = storage();
  const store = remote(db, { load: async () => ({ data: emptyOperations(), revision: 5 }), save: async () => { calls++; return new Promise((resolve, reject) => { rejectWrite = reject; }); } });
  await store.reload();
  const update = (data) => saveOperationRecord(data, "assets", { name: "팬", status: "정상" });
  const pending = store.change(update);
  assert.equal(store.snapshot().saving, true);
  assert.equal(await store.change(update), false);
  rejectWrite(Object.assign(new Error("conflict"), { status: 409 }));
  assert.equal(await pending, false);
  assert.match(store.snapshot().error, /최신 내용/);
  assert.doesNotMatch(store.snapshot().error, /conflict/);
  assert.equal(store.snapshot().data.assets.length, 0);
  assert.equal(store.snapshot().ready, false);
  assert.equal(await store.change(update), false);
  assert.equal(calls, 1);
  assert.equal(db.entries.size, 0);
  assert.equal(await store.reload(), true);
});

test("validation rejection allows correction; successful mutation uses server response", async () => {
  let reject = true;
  const store = remote(storage(), { load: async () => ({ data: emptyOperations(), revision: 0 }), save: async () => {
    if (reject) throw Object.assign(new Error("validation"), { status: 422 });
    return { data: { ...emptyOperations(), assets: [{ id: "fan", name: "서버 자산" }] }, revision: 1 };
  } });
  await store.reload();
  const update = (data) => saveOperationRecord(data, "assets", { id: "fan", name: "팬", status: "정상" });
  assert.equal(await store.change(update), false);
  assert.match(store.snapshot().error, /입력한 내용/);
  assert.doesNotMatch(store.snapshot().error, /validation/);
  assert.equal(store.snapshot().ready, true);
  reject = false;
  assert.equal((await store.change(update)).assets[0].name, "서버 자산");
  assert.equal(store.snapshot().revision, 1);
});

test("local projects retain their ledger and corrupted preferences cannot overwrite the source", async () => {
  const db = storage();
  const store = createOperationsStore({ projectId: "local", storage: db });
  await store.reload();
  assert.ok(await store.change((data) => saveOperationRecord(data, "assets", { name: "팬", status: "정상" })));
  assert.equal(JSON.parse(db.getItem(operationsKey("local"))).assets.length, 1);
  db.setItem(viewerPreferencesKey("local"), "broken");
  assert.throws(() => readStoredViewerPreferences(db, "local"));
  assert.equal(db.getItem(viewerPreferencesKey("local")), "broken");
});

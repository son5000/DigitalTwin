import test from "node:test";
import assert from "node:assert/strict";
import { belongsToAsset, getAssetContext, operationsForAsset } from "../src/features/portal/viewer/assetOperations.js";
import { createOperationsReport, emptyOperations, getOperationsDirectory, mergeOperationsAssets, reportCsv } from "../src/features/portal/viewer/operationsModel.js";

const asset = { id: "equipment:A", worldKey: "equipment:A", sourceId: "A", name: "같은 이름", locationId: "room", locationIds: ["room", "floor"], managerId: "manager", centerId: "center" };
const other = { id: "equipment:B", name: "같은 이름", locationId: "room" };
const now = "2026-11-30T03:00:00Z";
const data = () => ({ ...emptyOperations(),
  people: [
    { id: "manager", targets: [] }, { id: "center", archived: true },
    { id: "asset-contact", targets: [asset.id, other.id] }, { id: "floor-contact", targets: ["floor"] },
    { id: "unrelated", targets: [other.id] },
  ],
  tickets: [
    { id: "ta", assetId: asset.id, title: "A 접수", createdAt: now, status: "접수" },
    { id: "tb", assetId: other.id, title: "B 접수", createdAt: now },
    { id: "location", locationId: "room", title: "위치만 지정", createdAt: now },
    { id: "old", assetId: asset.id, title: "이전 접수", createdAt: "2026-10-01T00:00:00Z" },
  ],
  notifications: [{ id: "na", equipmentId: "A", createdAt: now }, { id: "nb", equipmentId: "B", createdAt: now }],
});

test("asset scope uses explicit IDs, never a shared name or location", () => {
  assert.equal(belongsToAsset({ assetId: asset.id }, asset), true);
  assert.equal(belongsToAsset({ equipmentId: "A" }, asset), true);
  assert.equal(belongsToAsset({ assetId: other.id, equipmentId: "A" }, asset), false);
  assert.equal(belongsToAsset({ name: asset.name, locationId: "room" }, asset), false);
  const original = data();
  const scoped = operationsForAsset(original, asset);
  assert.deepEqual(scoped.tickets.map((item) => item.id), ["ta", "old"]);
  assert.deepEqual(scoped.notifications.map((item) => item.id), ["na"]);
  assert.deepEqual(scoped.people.map((item) => item.id), ["manager", "center", "asset-contact", "floor-contact"]);
  assert.equal(scoped.people[1].archived, true);
  assert.deepEqual(original.people[2].targets, [asset.id, other.id]);
  assert.equal(operationsForAsset(original, null), original, "unassigned records remain in the all-assets view");
});

test("asset reports freeze only that asset and period; legacy reports are scoped without changing the original", () => {
  const original = data();
  const fields = { title: "11월 보고서", from: "2026-11-01", to: "2026-11-30", author: "운영자" };
  const selected = createOperationsReport(original, [asset, other], { ...fields, assetId: asset.id }, now);
  assert.deepEqual(selected.assets.map((item) => item.id), [asset.id]);
  assert.deepEqual(selected.tickets.map((item) => item.id), ["ta"]);
  assert.deepEqual(selected.notifications.map((item) => item.id), ["na"]);
  original.tickets[0].status = "완료";
  assert.equal(selected.tickets[0].status, "접수");
  const legacy = createOperationsReport(original, [asset, other], fields, now);
  original.reports.push(legacy);
  const before = structuredClone(legacy);
  const scoped = operationsForAsset(original, asset).reports[0];
  assert.deepEqual(scoped.assets.map((item) => item.id), [asset.id]);
  assert.equal(scoped.tickets.length, 1);
  assert.equal(reportCsv(scoped).includes("B 접수"), false);
  assert.deepEqual(legacy, before);
  assert.equal(operationsForAsset(original, { id: "missing" }).reports.length, 0);
  assert.throws(() => createOperationsReport(original, [asset], { ...fields, assetId: "missing" }), /대상 자산/);
});

test("directory derives ancestor contacts and only unambiguous source IDs; current world associations win", () => {
  const nodes = new Map([
    ["floor", { key: "floor", id: "f", type: "FLOOR", label: "1층" }],
    ["room", { key: "room", id: "r", type: "ROOM", parentKey: "floor", label: "전기실" }],
    ["ea", { key: "ea", id: "dup", type: "EQUIPMENT", parentKey: "room", label: "설비" }],
    ["eb", { key: "eb", id: "dup", type: "EQUIPMENT", parentKey: "room", label: "설비" }],
    ["ec", { key: "ec", id: "unique", type: "EQUIPMENT", parentKey: "room", label: "다른 설비" }],
  ]);
  const directory = getOperationsDirectory({ nodes });
  assert.equal(directory.assets[0].sourceId, null);
  assert.equal(directory.assets[1].sourceId, null);
  assert.equal(directory.assets[2].sourceId, "unique");
  assert.deepEqual(directory.assets[2].locationIds, ["room", "floor"]);
  const current = directory.assets[2];
  const merged = mergeOperationsAssets([current], [{ ...current, sourceId: "stale", locationIds: ["old"], managerId: "keep" }])[0];
  assert.equal(merged.sourceId, "unique");
  assert.deepEqual(merged.locationIds, ["room", "floor"]);
  assert.equal(merged.managerId, "keep");
});

test("asset and child tab context supports legacy entry and ignores unknown tabs", () => {
  assert.deepEqual(getAssetContext("?asset=equipment%3AA&tab=tickets"), { assetId: asset.id, tab: "tickets" });
  assert.equal(getAssetContext("", "people").tab, "people");
  assert.equal(getAssetContext("?tab=unknown").tab, "overview");
});

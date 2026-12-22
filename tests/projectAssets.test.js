import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readAssetDownload } from "../src/features/portal/projects/assetTransfer.js";
import { checkNativeUploadSize, downloadAssetFile, downloadNativeAssetBundle, MAX_NATIVE_REQUEST_BYTES, sha256, uploadNativeAssetBundle, validateAssetManifest } from "../src/features/portal/projects/projectAssetTransport.js";
import { loadDisplayAsset, parseDisplayAsset } from "../src/features/portal/projects/displayAssetApi.js";
import { assertAssetsComplete, restoreAssetRecords, validateNativeAssets } from "../src/features/portal/projects/projectAssetRestore.js";
import { encodeProjectZip, decodeProjectFile } from "../src/features/portal/projects/projectBundleFiles.js";
import { readProjectArchive } from "../src/features/portal/projects/projectArchive.js";
import { createProjectConfigurationPayload } from "../src/features/portal/projects/projectConfigurationApi.js";
import { parseProjectConfiguration } from "../src/features/portal/projects/projectViewerApi.js";
import { equipmentScanBindings } from "../src/features/digitalTwin/editor/model/equipmentScanBindings.js";
import { installViewerStorage } from "./fixtures/viewerStorage.js";
import { removeAbandonedViewerFiles } from "../src/features/portal/projects/viewerArchiveFile.js";

const hash = "a".repeat(64);
const emptyAssets = () => ({ equipment: [], textures: [], custom: [] });

test("native upload and download allow 2 GiB, display assets retain the 512 MiB cap", async () => {
  const limit = 2_147_483_648;
  assert.equal(MAX_NATIVE_REQUEST_BYTES, 2_148_532_224);
  assert.doesNotThrow(() => checkNativeUploadSize(limit, 300));
  assert.throws(() => checkNativeUploadSize(limit + 1), /2GiB/);
  assert.throws(() => checkNativeUploadSize(limit, 1024 * 1024 + 1), /2,148,532,224/);
  const fetchWithSize = (size, native) => downloadAssetFile("/test", undefined, {
    base: "/api", native, fetcher: async () => new Response("asset", { headers: { "content-length": String(size) } }),
  });
  await assert.rejects(fetchWithSize(536_870_913, false), /512MiB/);
  await assert.rejects(fetchWithSize(limit + 1, true), /2GiB/);
  assert.equal(await (await fetchWithSize(limit, true)).text(), "asset");
});

test("incremental SHA-256 never reads the entire archive and agrees with Node crypto", async () => {
  const bytes = new Uint8Array(3 * 1024 * 1024 + 15).fill(77);
  const blob = new Blob([bytes]);
  blob.arrayBuffer = () => assert.fail("whole-archive read");
  assert.equal(await sha256(blob), createHash("sha256").update(bytes).digest("hex"));
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(sha256(blob, controller.signal), { name: "AbortError" });
});

test("native download counts unannounced chunks, verifies while receiving and resets the read timeout", async (t) => {
  const schedule = globalThis.setTimeout;
  let reads = 0;
  t.mock.method(globalThis, "setTimeout", (callback, delay) => {
    if (delay === 1_860_000) reads++;
    return schedule(callback, delay);
  });
  const stream = async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2]));
      controller.enqueue(new Uint8Array([3]));
      controller.close();
    },
  }));
  const received = [];
  const downloaded = await readAssetDownload(stream, "/file", undefined, {
    native: true, maxBytes: 3, onBytes: (bytes, total) => received.push([bytes, total]),
  });
  assert.deepEqual(received, [[2, 0], [3, 0]]);
  assert.equal(reads, 4);
  downloaded.slice = () => assert.fail("download must not be read again for its hash");
  assert.equal(await sha256(downloaded), createHash("sha256").update(new Uint8Array([1, 2, 3])).digest("hex"));
  await assert.rejects(readAssetDownload(stream, "/file", undefined, { native: true, maxBytes: 2 }), /2GiB/);
});

test("native downloads cross multiple storage parts without spooling a streamed response", async (t) => {
  const data = new Uint8Array(8 * 1024 * 1024 + 123);
  data.fill(73, 0, 4194303);
  data.fill(111, 4194303, 8388608);
  data.fill(67, 8388608);
  t.mock.method(Response.prototype, "blob", () => assert.fail("native files should not use Response.blob()"));
  const received = [];
  const blob = await readAssetDownload(async (_url, options) => {
    assert.equal(options.cache, "no-store");
    return new Response(new ReadableStream({ start(c) {
      c.enqueue(data.subarray(0, 13));
      c.enqueue(data.subarray(13));
      c.close();
    } }), { headers: { "Content-Type": "application/zip", "Content-Length": String(data.length) } });
  }, "/file", undefined, { native: true, maxBytes: data.length, onBytes: (bytes, total) => received.push([bytes, total]) });
  assert.deepEqual(received, [[13, data.length], [data.length, data.length]]);
  assert.equal(blob.type, "application/zip");
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), data);
  assert.equal(await sha256(blob), createHash("sha256").update(data).digest("hex"));
});

test("viewer archive scratch files batch writes, exclude active tabs and release on failure", async (t) => {
  const { files, held, storage } = installViewerStorage(t);
  const stale = "scan-00000000-0000-0000-0000-000000000000.zip";
  files.set(stale, []);
  files.set("other.zip", []);
  const data = new Uint8Array(4 * 1024 * 1024 + 42).fill(55);
  const release = [];
  const download = (options = {}, headers) => readAssetDownload(async () => new Response(data, { headers }), "/file",
    undefined, { native: true, onViewerFile: (dispose) => release.push(dispose), maxBytes: data.byteLength, ...options });
  const blob = await download();
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  await removeAbandonedViewerFiles();
  assert.equal(files.has(stale), false);
  assert.deepEqual([...files.values()].at(-1).map((part) => part.length), [4194304, 42]);
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), data);
  assert.equal(await sha256(blob), createHash("sha256").update(data).digest("hex"));
  await download();
  await removeAbandonedViewerFiles();
  assert.equal(held.size, 2);
  assert.equal(files.size, 3);
  for (const dispose of release) dispose();
  await tick();
  await assert.rejects(download({ maxBytes: 10 }), /2GiB/);
  await tick();
  assert.equal(held.size, 0);
  assert.deepEqual([...files.keys()], ["other.zip"]);
  await download({}, { "Content-Length": String(data.length) });
  await download({ onViewerFile: undefined });
  storage.getDirectory = async () => { throw new Error("denied"); };
  assert.equal((await download()).size, data.length);
  assert.equal(release.length, 2);
});

test("storage failures are distinguished from network failures and cancellation", async (t) => {
  const download = (fetcher, signal) => readAssetDownload(fetcher, "/file", signal, { native: true, maxBytes: 10 });
  const offline = new TypeError("Failed to fetch");
  await assert.rejects(download(async () => { throw offline; }), (error) => error === offline);
  const controller = new AbortController();
  await assert.rejects(download(async () => {
    controller.abort();
    return new Response(new Uint8Array([1]));
  }, controller.signal), { name: "AbortError" });
  t.mock.method(Blob.prototype, "arrayBuffer", async () => { throw offline; });
  await assert.rejects(download(async () => new Response(new Uint8Array([1]))),
    (error) => error.code === "ASSET_STORAGE" && error.cause === offline);
});

test("native ZIP upload uses multipart and passes the immutable reference into the draft", async () => {
  const archive = await encodeProjectZip({ format: "digital-twin-assets", version: 2, assets: emptyAssets() });
  const archiveHash = await sha256(archive);
  const manifestHash = await sha256(await (await readProjectArchive(archive)).read("project.json", "application/json"));
  const reference = { kind: "NATIVE_BUNDLE", asset_id: "native-1", manifest_sha256: manifestHash, archive_sha256: archiveHash };
  const uploaded = await uploadNativeAssetBundle("local-1", archive, undefined, async (path, options) => {
    assert.equal(path, "/project-assets");
    assert.equal(options.method, "POST");
    assert.equal(options.timeout, null);
    assert.ok(options.body instanceof FormData);
    assert.equal(options.headers, undefined); // Browser supplies the multipart boundary.
    assert.equal(await sha256(options.body.get("file")), archiveHash);
    const metadata = JSON.parse(options.body.get("metadata"));
    assert.equal(metadata.archive_sha256, archiveHash);
    assert.equal(metadata.externalProjectId, "local-1");
    return { asset: reference };
  });
  const payload = createProjectConfigurationPayload({ version: 18, hierarchy: { nodes: [] } }, 2, [uploaded]);
  assert.deepEqual(payload.assetManifest, [reference]);
  const restored = await downloadNativeAssetBundle(reference, undefined, async (path) => {
    assert.equal(path, "/project-assets/native-1/file"); return archive;
  });
  assert.equal(await sha256(restored), archiveHash);
  await assert.rejects(downloadNativeAssetBundle(reference, undefined, async () => new Blob(["tampered"])), /SHA-256/);
  await assert.rejects(uploadNativeAssetBundle("local-1", archive, undefined, async () => { throw Object.assign(new Error(), { status: 404 }); }), /아직 준비되지/);
});

test("native archive preserves OBJ, texture bytes and custom definitions and checks missing dependencies", async () => {
  const assets = emptyAssets();
  assets.equipment.push({ id: "scan", primaryFileName: "model.obj", files: [{ name: "model.obj", blob: new Blob(["v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3"]) }] });
  assets.textures.push({ id: "image", blob: new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }) });
  assets.custom.push({ id: "custom", textureAssetId: "image", parts: [{ id: "part", width: 2 }] });
  const zip = await encodeProjectZip({ format: "digital-twin-assets", version: 2, projectId: "local", assets });
  const restored = validateNativeAssets(await decodeProjectFile(zip, () => {}));
  assert.equal(await restored.equipment[0].files[0].blob.text(), await assets.equipment[0].files[0].blob.text());
  assert.deepEqual(new Uint8Array(await restored.textures[0].blob.arrayBuffer()), new Uint8Array([1, 2, 3]));
  assert.deepEqual(restored.custom, assets.custom);
  const layout = { bindings: [{ sourceType: "UPLOAD", assetId: "scan" }], customAssetId: "custom" };
  assertAssetsComplete(layout, restored);
  assert.throws(() => assertAssetsComplete(layout, { ...restored, textures: [] }), /image/);
});

test("partial local restoration rolls back previous values, including cancellation", async () => {
  const records = new Map([["a", { id: "a", value: "old" }]]);
  const controller = new AbortController();
  const repository = { get: async (id) => records.get(id), remove: async (id) => records.delete(id),
    put: async (asset) => { records.set(asset.id, asset); if (asset.id === "b") controller.abort(); } };
  const assets = { ...emptyAssets(), textures: [{ id: "a", value: "new" }, { id: "b" }] };
  await assert.rejects(restoreAssetRecords(assets, { textures: repository }, controller.signal), { name: "AbortError" });
  assert.deepEqual([...records.values()], [{ id: "a", value: "old" }]);
});

test("display asset download verifies every member and never uses server-supplied download URLs", async () => {
  const model = new Blob([JSON.stringify({ asset: { version: "2.0" }, scenes: [] })], { type: "model/gltf+json" });
  const member = { member_id: "model", kind: "MODEL", sha256: await sha256(model), size_bytes: model.size };
  const reference = { asset_id: "display-1", manifest_sha256: hash };
  const data = { ...reference, manifest: { asset_id: "display-1", format_version: "1.0", model_member: "model", materials: [], members: [member] },
    members: [{ ...member, url: "https://untrusted.invalid/file" }] };
  const record = await loadDisplayAsset(reference, undefined, { request: async () => data, download: async (path) => {
    assert.equal(path, "/display-assets/display-1/files/model"); return model;
  } });
  assert.equal(record.assetType, "GLTF");
  assert.equal(record.primaryFileName, "model");
  assert.throws(() => parseDisplayAsset({ ...data, manifest_sha256: "b".repeat(64) }, reference), /일치하지/);
  await assert.rejects(loadDisplayAsset(reference, undefined, { request: async () => data, download: async () => new Blob(["bad"]) }), /SHA-256/);
});

test("fetch is bounded to the configured API and rejects HTTP errors", async () => {
  const blob = await downloadAssetFile("/display-assets/id/files/model", undefined, { base: "https://backend.invalid/api/v1",
    fetcher: async (url, options) => {
      assert.equal(url, "https://backend.invalid/api/v1/display-assets/id/files/model");
      assert.equal(options.redirect, "error"); return new Response("model");
    } });
  assert.equal(await blob.text(), "model");
  await assert.rejects(downloadAssetFile("/file", undefined, { base: "/api", fetcher: async () => new Response("", { status: 404 }) }), /404/);
});

test("synthetic demo is rejected for missing hierarchy; supported display bindings are scan candidates", () => {
  assert.throws(() => parseProjectConfiguration({ project: { id: "demo", revision: 1,
    layout: { version: 18, equipment_id: "equipment" }, assetManifest: [] } }, "demo"), /hierarchy.nodes/);
  assert.throws(() => validateAssetManifest([{ asset_id: "x", manifest_sha256: hash }, { asset_id: "x", manifest_sha256: hash }]), /중복/);
  assert.throws(() => validateAssetManifest([{ asset_id: "x", manifest_sha256: hash, kind: "UNKNOWN" }]));
  const binding = { id: "b", equipmentId: "equipment", assetType: "GLTF" };
  assert.deepEqual(equipmentScanBindings({ id: "equipment" }, [binding]), [binding]);
});

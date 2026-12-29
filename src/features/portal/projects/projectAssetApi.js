import { assertProjectId } from "./projectConfigurationApi.js";
import { collectProjectAssets, encodeProjectAssets } from "./projectBundle.js";
import { decodeProjectArchive } from "./projectBundleFiles.js";
import { sha256 } from "./assetTransfer.js";
import { downloadNativeArchive, NATIVE_ASSET_KIND, prepareNativeUpload, uploadNativeAssetBundle, validateAssetManifest } from "./projectAssetTransport.js";
import { loadDisplayAsset } from "./displayAssetApi.js";
import { assertAssetsComplete, restoreAssetRecords, validateNativeAssets } from "./projectAssetRestore.js";
import { equipmentAssetRepository } from "../../digitalTwin/editor/api/equipmentAssetRepository.js";
import { textureAssetRepository } from "../../digitalTwin/editor/api/textureAssetRepository.js";
import { customAssetRepository } from "../../customAssets/storage/customAssetRepository";
import { setRuntimeCustomAssets } from "../../customAssets/core/customAssetRegistry.js";
import { restoreRepresentativeImages } from "./projectRepresentativeImages.js";

// Keep the verified file signature out of persisted draft checkpoints.
const verifiedSignatures = new WeakMap();
export const verifiedBundleSignature = (manifest) => verifiedSignatures.get(manifest);
async function assetSignature(assets, representativeIds, signal) {
  const files = [];
  const metadata = JSON.stringify(["equipment", "textures", "custom"].map((kind) =>
    [...assets[kind]].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map((asset) => {
      // Representative IDs are SHA-256(header + bytes), verified on restore and rebuilt on save.
      if (kind === "textures" && representativeIds.has(asset.id)) return asset.id;
      return asset;
    })), (key, value) => {
    if (key === "objectUrl") return undefined;
    if (value instanceof Blob) return { file: files.push(value), type: value.type, size: value.size };
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return Object.fromEntries(Object.keys(value).sort().map((name) => [name, value[name]]));
    }
    return value;
  });
  // Hash in archive order, one file at a time. sha256 streams and caches immutable Blobs.
  const hashes = [];
  for (const file of files) hashes.push(await sha256(file, signal));
  return metadata + ":" + hashes.join(":");
}

export async function uploadProjectAssets(projectId, layout, signal, { retry, onPrepared, images, serverBundle, onUpload } = {}) {
  assertProjectId(projectId);
  signal?.throwIfAborted();
  let upload = retry;
  if (!upload) {
    const assets = await collectProjectAssets(layout, images);
    signal?.throwIfAborted();
    const signature = images && await assetSignature(assets, new Set(images.textures.map(({ id }) => id)), signal);
    if (serverBundle?.projectId === projectId && signature && serverBundle.signature === signature) {
      verifiedSignatures.set(serverBundle.manifest, signature);
      return serverBundle.manifest;
    }
    if (Object.values(assets).every((items) => !items.length)) return [];
    onUpload?.();
    const archive = await encodeProjectAssets(projectId, assets);
    if (!archive) return [];
    const metadata = await prepareNativeUpload(projectId, archive, signal);
    upload = { archive, metadata, signature };
    onPrepared?.(upload);
  }
  if (retry) onUpload?.();
  const manifest = [await uploadNativeAssetBundle(projectId, upload.archive, signal, undefined, upload.metadata)];
  if (upload.signature) verifiedSignatures.set(manifest, upload.signature);
  return manifest;
}

export async function loadProjectAssets(projectId, revision, layout, signal, assetManifest = [], { sessionOnly = false, onProgress, onViewerFile } = {}) {
  assertProjectId(projectId);
  if (!Number.isInteger(revision) || revision < 1) throw new Error("프로젝트 버전을 확인해 주세요.");
  validateAssetManifest(assetManifest);
  signal?.throwIfAborted();
  const assets = { equipment: [], textures: [], custom: [] };
  const bindings = (layout.equipmentAssetBindings ?? layout.observationConfig?.equipmentAssetBindings ?? []).map((binding) => ({ ...binding }));
  for (const [index, reference] of assetManifest.entries()) {
    const report = (fraction) => {
      if (!signal?.aborted) onProgress?.((index + fraction) / assetManifest.length);
    };
    if (reference.kind === NATIVE_ASSET_KIND) {
      const { archive, manifest } = await downloadNativeArchive(reference, signal, {
        onViewerFile: sessionOnly ? onViewerFile : undefined,
        onBytes: onProgress && ((bytes, length) => {
          const total = length || reference.size_bytes;
          if (total > 0) report(.7 * Math.min(1, bytes / total));
        }),
      });
      report(.7);
      const restored = validateNativeAssets(await decodeProjectArchive(archive, {
        verifiedManifest: manifest, signal,
        onFileRead: (done, total) => report(.7 + .3 * done / total),
      }));
      for (const kind of Object.keys(assets)) assets[kind].push(...restored[kind]);
    } else {
      const targets = bindings.filter((binding) => (binding.backendAsset?.asset_id ?? binding.assetId) === reference.asset_id);
      if (!targets.length) throw new Error(`표시 자산 ${reference.asset_id}에 연결된 설비 모델 설정이 없습니다. equipmentAssetBindings를 포함해 다시 저장해 주세요.`);
      const record = await loadDisplayAsset(reference, signal, { onProgress: onProgress && report });
      for (const target of targets) {
        const id = target.assetId || reference.asset_id;
        if (!assets.equipment.some((item) => item.id === id)) assets.equipment.push({ ...record, id });
        Object.assign(target, { assetId: id, assetType: record.assetType, sourceType: "UPLOAD", sourceKey: record.primaryFileName,
          backendAsset: { ...reference }, status: "READY" });
      }
    }
    report(1);
  }
  let restoredLayout = { ...layout, equipmentAssetBindings: bindings,
    observationConfig: { ...layout.observationConfig, equipmentAssetBindings: bindings } };
  // A single native archive was already checked above. Only combined or
  // converted display assets need another cross-record ID and shape check.
  const nativeOnly = assetManifest.length === 1 && assetManifest[0].kind === NATIVE_ASSET_KIND;
  if (!nativeOnly) validateNativeAssets({ format: "digital-twin-assets", version: 2, assets });
  assertAssetsComplete(restoredLayout, assets);
  restoredLayout = await restoreRepresentativeImages(restoredLayout, assets.textures, signal);
  // The caller attaches verified model and texture slices to the open project
  // in one step. Only the shared custom catalogue needs its own repository.
  const sessionAssets = sessionOnly && assetManifest.some(({ kind }) => kind === NATIVE_ASSET_KIND)
    ? { equipment: assets.equipment, textures: assets.textures } : undefined;
  if (sessionAssets && nativeOnly) {
    const ids = new Set(assets.textures.filter(({ id }) => /^representative-image-[a-f0-9]{64}$/.test(id)).map(({ id }) => id));
    sessionAssets.serverBundle = { projectId, revision, manifest: structuredClone(assetManifest), signature: await assetSignature(assets, ids, signal) };
  }
  if (!sessionAssets || assets.custom.length) {
    await restoreAssetRecords(sessionAssets ? { equipment: [], textures: [], custom: assets.custom } : assets,
      { equipment: equipmentAssetRepository, textures: textureAssetRepository, custom: customAssetRepository }, signal);
  }
  if (assets.custom.length) setRuntimeCustomAssets(await customAssetRepository.list());
  signal?.throwIfAborted();
  Object.assign(layout, restoredLayout);
  return sessionAssets;
}

export const loadViewerProjectAssets = loadProjectAssets;

import { assertProjectId } from "./projectConfigurationApi.js";
import { createProjectAssetArchive } from "./projectBundle.js";
import { decodeProjectFile } from "./projectBundleFiles.js";
import { downloadNativeAssetBundle, NATIVE_ASSET_KIND, prepareNativeUpload, uploadNativeAssetBundle, validateAssetManifest } from "./projectAssetTransport.js";
import { loadDisplayAsset } from "./displayAssetApi.js";
import { assertAssetsComplete, restoreAssetRecords, validateNativeAssets } from "./projectAssetRestore.js";
import { equipmentAssetRepository } from "../../digitalTwin/editor/api/equipmentAssetRepository.js";
import { textureAssetRepository } from "../../digitalTwin/editor/api/textureAssetRepository.js";
import { customAssetRepository } from "../../customAssets/storage/customAssetRepository";
import { setRuntimeCustomAssets } from "../../customAssets/core/customAssetRegistry.js";
import { restoreRepresentativeImages } from "./projectRepresentativeImages.js";

export async function uploadProjectAssets(projectId, layout, signal, { retry, onPrepared, images } = {}) {
  assertProjectId(projectId);
  signal?.throwIfAborted();
  let upload = retry;
  if (!upload) {
    const archive = await createProjectAssetArchive(projectId, layout, images);
    if (!archive) return [];
    const metadata = await prepareNativeUpload(projectId, archive, signal);
    upload = { archive, metadata };
    onPrepared?.(upload);
  }
  return [await uploadNativeAssetBundle(projectId, upload.archive, signal, undefined, upload.metadata)];
}

export async function loadProjectAssets(projectId, revision, layout, signal, assetManifest = [], { sessionOnly = false } = {}) {
  assertProjectId(projectId);
  if (!Number.isInteger(revision) || revision < 1) throw new Error("프로젝트 버전을 확인해 주세요.");
  validateAssetManifest(assetManifest);
  signal?.throwIfAborted();
  const assets = { equipment: [], textures: [], custom: [] };
  const bindings = (layout.equipmentAssetBindings ?? layout.observationConfig?.equipmentAssetBindings ?? []).map((binding) => ({ ...binding }));
  for (const reference of assetManifest) {
    if (reference.kind === NATIVE_ASSET_KIND) {
      const archive = await downloadNativeAssetBundle(reference, signal);
      const restored = validateNativeAssets(await decodeProjectFile(archive, () => {}));
      for (const kind of Object.keys(assets)) assets[kind].push(...restored[kind]);
    } else {
      const targets = bindings.filter((binding) => (binding.backendAsset?.asset_id ?? binding.assetId) === reference.asset_id);
      if (!targets.length) throw new Error(`표시 자산 ${reference.asset_id}에 연결된 설비 모델 설정이 없습니다. equipmentAssetBindings를 포함해 다시 저장해 주세요.`);
      const record = await loadDisplayAsset(reference, signal);
      for (const target of targets) {
        const id = target.assetId || reference.asset_id;
        if (!assets.equipment.some((item) => item.id === id)) assets.equipment.push({ ...record, id });
        Object.assign(target, { assetId: id, assetType: record.assetType, sourceType: "UPLOAD", sourceKey: record.primaryFileName,
          backendAsset: { ...reference }, status: "READY" });
      }
    }
  }
  let restoredLayout = { ...layout, equipmentAssetBindings: bindings,
    observationConfig: { ...layout.observationConfig, equipmentAssetBindings: bindings } };
  validateNativeAssets({ format: "digital-twin-assets", version: 2, assets });
  assertAssetsComplete(restoredLayout, assets);
  restoredLayout = await restoreRepresentativeImages(restoredLayout, assets.textures, signal);
  // The caller attaches verified model and texture slices to the open project
  // in one step. Only the shared custom catalogue needs its own repository.
  const sessionAssets = sessionOnly && assetManifest.some(({ kind }) => kind === NATIVE_ASSET_KIND)
    ? { equipment: assets.equipment, textures: assets.textures } : undefined;
  await restoreAssetRecords(sessionAssets ? { equipment: [], textures: [], custom: assets.custom } : assets,
    { equipment: equipmentAssetRepository, textures: textureAssetRepository, custom: customAssetRepository }, signal);
  if (assets.custom.length) setRuntimeCustomAssets(await customAssetRepository.list());
  signal?.throwIfAborted();
  Object.assign(layout, restoredLayout);
  return sessionAssets;
}

export const loadViewerProjectAssets = loadProjectAssets;

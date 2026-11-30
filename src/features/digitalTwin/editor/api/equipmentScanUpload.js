import { equipmentAssetRepository } from "./equipmentAssetRepository.js";
import { prepareScanUpload, SCAN_MODEL_EXTENSIONS } from "../model/scanAssetResources.js";
import { fileExtension } from "../model/equipmentAssetFiles.js";

export async function saveEquipmentScanFiles({ equipmentId, files, existingBinding, primaryFilePath, relatedOnly = false, repository = equipmentAssetRepository }) {
  const append = !Array.from(files).some((file) => SCAN_MODEL_EXTENSIONS.has(fileExtension(file.name)));
  if (existingBinding && existingBinding.equipmentId !== equipmentId) throw new Error("관련 파일을 추가할 설비를 다시 선택하세요.");
  const previousRecord = append && existingBinding?.sourceType === "UPLOAD" ? await repository.get(existingBinding.assetId) : null;
  const prepared = await prepareScanUpload(files, { previousRecord, primaryFilePath, relatedOnly });
  await repository.put(prepared.record);
  return prepared;
}

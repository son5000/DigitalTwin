import { loadLatestProjectConfiguration } from "./projectViewerApi.js";
import { loadProjectAssets } from "./projectAssetApi.js";

export async function loadEditableProject(projectId, signal) {
  const result = await loadLatestProjectConfiguration(projectId, signal);
  await loadProjectAssets(projectId, result.revision, result.layout, signal, result.assetManifest);
  if (signal?.aborted) throw new DOMException("프로젝트 열기가 취소되었습니다.", "AbortError");
  return result;
}

import * as repository from "./projectRepository.js";
import * as configuration from "./projectConfigurationApi.js";
import { uploadProjectAssets, verifiedBundleSignature } from "./projectAssetApi.js";
import { listProjectConfigurations } from "./projectListApi.js";
import { prepareRepresentativeImages } from "./projectRepresentativeImages.js";
import { beginProtectedSave } from "../../../navigationGuard.js";
import { getPendingUpload, getServerBundle, setPendingUpload, setServerBundle } from "./projectSession.js";

export const projectPersistenceDeps = { ...repository, ...configuration, uploadProjectAssets, listProjectConfigurations };

// Compare JSON values, not object insertion order. Arrays remain ordered.
export function sameProjectValue(a, b) {
  const canonical = (value) => Array.isArray(value) ? value.map(canonical)
    : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

export async function persistImportedProject(localId, deps = projectPersistenceDeps, options = {}) {
  const { signal, storage = window.localStorage } = options;
  let stage = "저장 요청 사전 검증";
  const timeline = [{ stage, at: new Date().toISOString() }];
  const onProgress = (message) => { stage = message; guard.update(message); timeline.push({ stage, at: new Date().toISOString() }); options.onProgress?.(message); };
  const project = deps.readProjects(storage).projects.find((item) => item.id === localId);
  if (!project) throw new Error("로컬 프로젝트를 찾을 수 없습니다.");
  let checkpoint = options.checkpoint ?? project.pendingSave;
  if (checkpoint && checkpoint.localId !== localId) throw new Error("다른 프로젝트의 저장 작업입니다.");
  // A rejected or not-yet-sent archive must not block a smaller edited project.
  if (checkpoint?.assetManifest === null && (!checkpoint.nativeUpload || checkpoint.uploadRejected)
    && !sameProjectValue({ ...checkpoint.layout, savedAt: null }, { ...project.layout, savedAt: null })) {
    setPendingUpload(localId, null, storage);
    checkpoint = null;
  }
  if (!checkpoint) {
    const serverProjectId = project.serverProjectId ?? (project.storageMode === "SERVER" ? project.id : null);
    const expectedRevision = project.savedRevision ?? (serverProjectId ? null : 0);
    if (!Number.isInteger(expectedRevision) || expectedRevision < 0) throw new Error("서버 편집본의 기준 버전을 먼저 확인하세요.");
    checkpoint = { localId, layout: structuredClone(project.layout), serverProjectId, expectedRevision, assetManifest: null, imageAssetsVersion: 1 };
  }
  if (options.layout && !sameProjectValue({ ...checkpoint.layout, savedAt: null }, { ...options.layout, savedAt: null })) {
    if (!project.pendingSave && !options.checkpoint) throw new Error("편집 내용을 임시 보관한 뒤 다시 저장하세요.");
    // Resolve an uncertain previous write before sending the user's newer edits.
    // A conflict stops here; never guess a revision or overwrite another writer.
    await persistImportedProject(localId, deps, { ...options, layout: undefined, checkpoint });
    return persistImportedProject(localId, deps, { ...options, checkpoint: undefined });
  }
  const remember = () => deps.setProjectPendingSave(localId, checkpoint, storage);
  const guard = options.navigationGuard ?? beginProtectedSave("서버 저장을 준비하는 중입니다.");
  try {
    signal?.throwIfAborted();
    // Old in-flight saves retain their original wire format and reconciliation rules.
    const images = checkpoint.imageAssetsVersion === 1 ? await prepareRepresentativeImages(checkpoint.layout, signal) : null;
    const wireLayout = images?.layout ?? checkpoint.layout;
    // Enforce the same 1 MiB limit after extracting images, before any HTTP mutation.
    if (deps.createProjectConfigurationPayload) deps.createProjectConfigurationPayload(wireLayout, checkpoint.expectedRevision, checkpoint.assetManifest ?? []);
    // Persist intent before each HTTP mutation, including uncertain outcomes.
    remember();
    if (checkpoint.assetManifest === null) {
      const bundle = checkpoint.serverProjectId && getServerBundle(localId, storage);
      const canReuse = bundle && bundle.projectId === checkpoint.serverProjectId && bundle.revision === checkpoint.expectedRevision;
      const uploading = () => onProgress("대표 이미지·모델·텍스처를 서버에 저장하는 중입니다.");
      if (canReuse) onProgress("변경된 파일을 확인하고 있습니다.");
      else uploading();
      const retry = checkpoint.nativeUpload && getPendingUpload(localId, storage);
      if (checkpoint.nativeUpload && !sameProjectValue(retry?.metadata, checkpoint.nativeUpload)) {
        throw new Error("최초 전송 파일을 찾을 수 없습니다. 저장을 시작한 탭에서 다시 시도해 주세요.");
      }
      if (checkpoint.uploadRejected) {
        delete checkpoint.uploadRejected;
        remember();
      }
      checkpoint.assetManifest = await deps.uploadProjectAssets(checkpoint.serverProjectId ?? localId, checkpoint.layout, signal, {
        images, retry, serverBundle: canReuse ? bundle : null, onUpload: canReuse ? uploading : undefined,
        onPrepared(upload) {
          checkpoint.nativeUpload = upload.metadata;
          setPendingUpload(localId, upload, storage);
          remember();
        },
      });
      remember();
      setPendingUpload(localId, null, storage);
    }
    signal?.throwIfAborted();
    if (!checkpoint.serverProjectId && checkpoint.createAttempted) {
      onProgress("이전 프로젝트 생성 결과를 확인하는 중입니다.");
      let cursor = null;
      const matches = [], seen = new Set();
      do {
        const page = await deps.listProjectConfigurations({ cursor, limit: 100, signal });
        matches.push(...page.items.filter((item) => item.externalProjectId === localId));
        cursor = page.nextCursor;
        if (cursor && seen.has(cursor)) throw new Error("서버 목록의 페이지 정보를 확인할 수 없습니다.");
        seen.add(cursor);
      } while (cursor);
      if (matches.length !== 1) throw new Error("이전 생성 결과가 확인되지 않았습니다. externalProjectId로 서버 확인이 필요합니다. 로컬 저장본은 유지됩니다.");
      checkpoint.serverProjectId = matches[0].projectId;
      // A recovered create may already have a draft: reconcile it below.
      checkpoint.draftAttempted = true;
      remember();
    }
    if (!checkpoint.serverProjectId) {
      onProgress("서버 프로젝트를 생성하는 중입니다.");
      checkpoint.createAttempted = true;
      remember();
      const created = await deps.createBackendProject(localId, checkpoint.layout, signal);
      checkpoint.serverProjectId = created.id;
      remember();
      if (created.revision !== 0 || created.externalProjectId !== localId) throw new Error("신규 프로젝트의 식별자·초기 버전이 일치하지 않습니다.");
    }
    deps.linkProjectServerId(localId, checkpoint.serverProjectId, storage);
    if (!checkpoint.saved && checkpoint.draftAttempted) {
      onProgress("서버 저장 결과와 버전을 대조하는 중입니다.");
      const { project: remote } = await deps.projectRequest(`/projects/${encodeURIComponent(checkpoint.serverProjectId)}?mode=editor`, { signal });
      if (remote?.id !== checkpoint.serverProjectId || !Number.isInteger(remote.revision)) throw new Error("서버 편집본의 버전을 확인할 수 없습니다.");
      if (remote.revision === checkpoint.expectedRevision + 1
        && sameProjectValue(remote.layout, wireLayout) && sameProjectValue(remote.assetManifest ?? [], checkpoint.assetManifest)) {
        checkpoint.saved = { projectId: remote.id, revision: remote.revision };
        remember();
      } else if (remote.revision !== checkpoint.expectedRevision) {
        const error = new Error("서버 편집본이 변경되었습니다. 로컬 파일을 보관한 후 서버본을 열어 변경 내용을 확인하세요. 자동으로 덮어쓰지 않습니다.");
        error.code = "VERSION_CONFLICT";
        throw error;
      }
    }
    if (!checkpoint.saved) {
      signal?.throwIfAborted();
      checkpoint.draftAttempted = true;
      remember();
      onProgress("현재 구성을 서버에 저장하는 중입니다.");
      checkpoint.saved = await deps.saveProjectConfiguration(checkpoint.serverProjectId, wireLayout, signal,
        checkpoint.expectedRevision, checkpoint.assetManifest);
      remember();
    }
    onProgress("서버 저장 확인 후 브라우저 상태를 갱신하는 중입니다.");
    deps.markProjectSavedRevision(localId, options.layout ?? checkpoint.layout, checkpoint.saved.revision, storage, checkpoint.serverProjectId);
    // Only advance the reusable file set after the server has accepted this draft.
    const signature = verifiedBundleSignature(checkpoint.assetManifest);
    if (signature) setServerBundle(localId, {
      projectId: checkpoint.serverProjectId, revision: checkpoint.saved.revision, manifest: checkpoint.assetManifest, signature,
    }, storage);
    deps.setProjectPendingSave(localId, null, storage);
    return { localImported: true, serverSaved: true, projectId: checkpoint.serverProjectId, revision: checkpoint.saved.revision };
  } catch (error) {
    if ((error.status === 413 || error.zipMemberLimit) && checkpoint.assetManifest === null) {
      checkpoint.uploadRejected = true;
      remember();
    }
    error.importCheckpoint = checkpoint;
    error.saveStage = stage;
    error.saveTimeline = timeline;
    throw error;
  } finally {
    if (!options.navigationGuard) guard.release();
  }
}

export async function persistViewerProjectLayout(localId, layout, { signal, storage = window.localStorage, navigationGuard } = {}) {
  const project = projectPersistenceDeps.readProjects(storage).projects.find((item) => item.id === localId);
  if (!project || project.storageMode !== "SERVER") throw new Error("서버 프로젝트를 찾을 수 없습니다. 프로젝트를 다시 연 뒤 저장해 주세요.");
  return persistImportedProject(localId, projectPersistenceDeps, { signal, storage, layout, navigationGuard });
}

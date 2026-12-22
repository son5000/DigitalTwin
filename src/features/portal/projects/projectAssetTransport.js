import { isRecord, projectApiBase, projectRequest } from "./projectConfigurationApi.js";
import { MAX_ARCHIVE_BYTES, readProjectArchive } from "./projectArchive.js";
import { readAssetDownload, sha256 } from "./assetTransfer.js";
import { responseError } from "./projectSaveDiagnostics.js";
import { viewerFetch } from "../viewer/viewerCommunication.js";

export const NATIVE_ASSET_KIND = "NATIVE_BUNDLE";
export const MAX_REMOTE_ASSET_BYTES = 512 * 1024 * 1024;
export const MAX_NATIVE_REQUEST_BYTES = MAX_ARCHIVE_BYTES + 1024 * 1024;
const HASH = /^[a-f0-9]{64}$/i;
export function assertAssetReference(reference) {
  if (!isRecord(reference) || typeof reference.asset_id !== "string" || !reference.asset_id.trim()
    || !HASH.test(reference.manifest_sha256 ?? "")
    || (reference.kind != null && ![NATIVE_ASSET_KIND, "DISPLAY_ASSET"].includes(reference.kind))
    || (reference.kind === NATIVE_ASSET_KIND && !HASH.test(reference.archive_sha256 ?? ""))) {
    throw new Error("서버 자산의 ID·종류·SHA-256 형식을 확인해 주세요.");
  }
  return reference;
}

export function validateAssetManifest(manifest = []) {
  if (!Array.isArray(manifest)) throw new Error("서버의 자산 목록 형식을 확인해 주세요.");
  const ids = new Set();
  for (const reference of manifest) {
    assertAssetReference(reference);
    if (ids.has(reference.asset_id)) throw new Error("서버 자산 목록에 중복 ID가 있습니다.");
    ids.add(reference.asset_id);
  }
  if (manifest.filter((item) => item.kind === NATIVE_ASSET_KIND).length > 1) throw new Error("프로젝트 원본 자산 압축파일은 하나만 연결할 수 있습니다.");
  return manifest;
}

export { sha256 };
export async function verifyAssetBlob(blob, expectedHash, expectedSize, { native = false, signal } = {}) {
  const maxBytes = native ? MAX_ARCHIVE_BYTES : MAX_REMOTE_ASSET_BYTES;
  if (!(blob instanceof Blob) || blob.size > maxBytes || !HASH.test(expectedHash ?? "")
    || (expectedSize != null && blob.size !== expectedSize)
    || await sha256(blob, signal) !== expectedHash.toLowerCase()) throw new Error("서버 자산 파일의 크기 또는 SHA-256이 일치하지 않습니다.");
  return blob;
}

// Pin file downloads to API paths. Never follow an arbitrary URL from a manifest.
export async function downloadAssetFile(path, signal, { base = projectApiBase, fetcher = viewerFetch, native = false, onBytes, onViewerFile } = {}) {
  if (!base) throw new Error("프로젝트 API 주소가 설정되지 않았습니다.");
  return readAssetDownload(fetcher, `${base}${path}`, signal, { native, maxBytes: native ? MAX_ARCHIVE_BYTES : MAX_REMOTE_ASSET_BYTES, onBytes, onViewerFile });
}

export function checkNativeUploadSize(fileBytes, metadataBytes = 0) {
  if (fileBytes > MAX_ARCHIVE_BYTES) throw new Error("서버에 저장할 원본 자산 압축파일은 2GiB 이하여야 합니다.");
  // Fixed field names, filename and MIME type. Reserve space for the browser's
  // multipart headers and boundaries without serializing a second file body.
  const framingAllowance = 1024;
  if (fileBytes + metadataBytes + framingAllowance > MAX_NATIVE_REQUEST_BYTES) {
    throw new Error("파일과 전송 정보를 합친 요청은 2,148,532,224바이트 이하여야 합니다.");
  }
}

export async function prepareNativeUpload(projectId, blob, signal) {
  checkNativeUploadSize(blob.size);
  const archive = await readProjectArchive(blob);
  const manifestHash = await sha256(await archive.read("project.json", "application/json"), signal);
  const archiveHash = await sha256(blob, signal);
  const clientRequestId = crypto.randomUUID();
  return Object.freeze({ projectId, archiveHash, manifestHash, clientRequestId, sizeBytes: blob.size });
}

export async function uploadNativeAssetBundle(projectId, blob, signal, request = projectRequest, prepared) {
  const upload = prepared ?? await prepareNativeUpload(projectId, blob, signal);
  if (upload.projectId !== projectId || upload.sizeBytes !== blob.size) throw new Error("최초 전송한 자산 파일을 확인해 주세요.");
  const { archiveHash, manifestHash, clientRequestId } = upload;
  const metadata = JSON.stringify({ externalProjectId: projectId, format: "digital-twin-assets", version: 2,
    archive_sha256: archiveHash, clientRequestId });
  checkNativeUploadSize(blob.size, new Blob([metadata]).size);
  signal?.throwIfAborted();
  const form = new FormData();
  form.append("file", blob, "project-assets.zip");
  form.append("metadata", metadata);
  let result;
  try {
    result = await request("/project-assets", {
      method: "POST", body: form, signal, timeout: null,
      nativeUpload: { maxFileBytes: MAX_ARCHIVE_BYTES, maxRequestBytes: MAX_NATIVE_REQUEST_BYTES },
    });
  } catch (error) {
    const memberLimit = (message) => typeof message === "string" && /ZIP member size limit/i.test(message);
    if (error.status === 422 && (memberLimit(error.message)
      || (Array.isArray(error.fields) && error.fields.some((field) => memberLimit(field?.message))))) {
      const details = error.requestInfo?.responseBody?.error?.details;
      const limit = Number(details?.max_member_bytes);
      error.zipMemberLimit = {
        maxMemberBytes: Number.isSafeInteger(limit) && limit > 0 ? limit : undefined,
      };
      // Read only the ZIP directory. The largest attachment is a clue, not a server-confirmed offender.
      try {
        const { entries } = await readProjectArchive(blob);
        for (const [path, entry] of entries) {
          if (path.startsWith("files/") && entry.size > (error.zipMemberLimit.largestAttachment?.bytes ?? -1)) {
            error.zipMemberLimit.largestAttachment = { path, bytes: entry.size };
          }
        }
      } catch { /* Keep the original HTTP error if the local file is no longer readable. */ }
    }
    if ([404, 405, 501].includes(error.status)) throw new Error("백엔드의 원본 자산 저장 API(POST /api/v1/project-assets)가 아직 준비되지 않았습니다. 현재 구성은 유지됩니다.", { cause: error });
    throw error;
  }
  let reference;
  try { reference = assertAssetReference(result?.asset); }
  catch (error) { throw responseError(error.message, result); }
  if (reference.kind !== NATIVE_ASSET_KIND || reference.archive_sha256.toLowerCase() !== archiveHash
    || reference.manifest_sha256.toLowerCase() !== manifestHash) throw responseError("서버가 저장한 원본 압축파일의 해시를 확인할 수 없습니다.", result);
  return reference;
}

export async function downloadNativeAssetBundle(reference, signal, download = downloadAssetFile) {
  return (await downloadNativeArchive(reference, signal, { download })).blob;
}

export async function downloadNativeArchive(reference, signal, { download = downloadAssetFile, onBytes, onViewerFile } = {}) {
  assertAssetReference(reference);
  const blob = await download(`/project-assets/${encodeURIComponent(reference.asset_id)}/file`, signal, { native: true, onBytes, onViewerFile });
  await verifyAssetBlob(blob, reference.archive_sha256, undefined, { native: true, signal });
  const archive = await readProjectArchive(blob);
  const manifest = await archive.read("project.json", "application/json", signal);
  await verifyAssetBlob(manifest, reference.manifest_sha256, undefined, { signal });
  return { blob, archive, manifest };
}

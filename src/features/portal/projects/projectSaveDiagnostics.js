import { viewerFetch } from "../viewer/viewerCommunication.js";
import { sendAssetForm } from "./assetTransfer.js";
export const SAVE_LOG_KEY = "digital-twin-save-failures-v1";
// Kept independent of DEV/PROD so production diagnostics can be removed later here.
export const SHOW_SAVE_FAILURE_DETAILS = true;
const SECRET = /authorization|cookie|password|passwd|secret|token|api.?key|credential/i;
const LIMIT = 16000;
const responseInfo = new WeakMap();
export function responseError(message, result) {
  const error = new Error(message);
  error.requestInfo = result && typeof result === "object" ? responseInfo.get(result) : undefined;
  return error;
}
function cleanText(value) {
  return String(value).replace(/Bearer\s+[^\s"<>]+/gi, "Bearer [REDACTED]")
    .replace(/((?:password|token|secret|api_key|authorization)["']?\s*[:=]\s*["']?)[^\s"'&,<>]+/gi, "$1[REDACTED]")
    .replace(/data:[^\s"']+/g, "[embedded data omitted]");
}
export function sanitizeDiagnostic(value, depth = 0) {
  if (depth > 8) return "[depth limit]";
  if (typeof value === "string") return cleanText(value).slice(0, LIMIT);
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => sanitizeDiagnostic(item, depth + 1));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).slice(0, 100).map(([key, item]) => [key,
    SECRET.test(key) ? "[REDACTED]" : sanitizeDiagnostic(item, depth + 1)]));
  return value;
}
function safeUrl(value) {
  try { const url = new URL(value, globalThis.location?.origin); url.username = ""; url.password = ""; url.search = ""; url.hash = ""; return url.href; }
  catch { return cleanText(value); }
}
function requestSummary(body) {
  if (typeof body === "string") {
    let json; try { json = JSON.parse(body); } catch { /* Not JSON. */ }
    return { bodyBytes: new Blob([body]).size, clientRequestId: json?.clientRequestId, baseRevision: json?.baseRevision };
  }
  if (body instanceof Blob) return { bodyBytes: body.size, contentType: body.type };
  if (body instanceof FormData) {
    const files = []; let bytes = 0, clientRequestId;
    for (const [field, value] of body) {
      bytes += value instanceof Blob ? value.size : new Blob([value]).size;
      if (value instanceof Blob) files.push({ field, name: value.name, bytes: value.size, type: value.type });
      if (field === "metadata" && typeof value === "string") { try { clientRequestId = JSON.parse(value).clientRequestId; } catch { /* Not JSON. */ } }
    }
    return { bodyBytesExcludingMultipartOverhead: bytes, files, clientRequestId };
  }
  return {};
}
function uploadLimits(body, defaults) {
  const details = body?.error?.details ?? body?.details ?? body?.error ?? body;
  const valid = (value) => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : undefined;
  return {
    maxFileBytes: valid(details?.max_file_bytes ?? details?.maxFileBytes ?? details?.max_file_size_bytes ?? details?.max_zip_bytes) ?? defaults?.maxFileBytes,
    maxRequestBytes: valid(details?.max_request_bytes ?? details?.maxRequestBytes ?? details?.max_multipart_bytes) ?? defaults?.maxRequestBytes,
    allowedBytes: valid(details?.max_bytes ?? details?.limit_bytes ?? details?.allowed_bytes ?? details?.maxBytes ?? details?.limitBytes ?? details?.allowedBytes ?? details?.limit),
  };
}

export async function diagnosticRequest(url, options = {}, timeout = 30000) {
  const started = performance.now();
  const { nativeUpload, ...requestOptions } = options;
  const timer = timeout == null ? null : AbortSignal.timeout(timeout);
  const signal = timer && options.signal ? AbortSignal.any([options.signal, timer]) : options.signal ?? timer;
  const info = { url: safeUrl(url), method: options.method ?? "GET", timeoutMs: timeout, ...requestSummary(options.body) };
  try {
    const response = nativeUpload && typeof XMLHttpRequest === "function"
      ? await sendAssetForm(url, requestOptions, info)
      : await viewerFetch(url, { ...requestOptions, signal });
    Object.assign(info, { status: response.status, statusText: response.statusText, responseUrl: safeUrl(response.url || url),
      contentType: response.headers.get("content-type"), requestId: response.headers.get("x-request-id") ?? response.headers.get("x-correlation-id") });
    const text = response.status === 204 ? "" : await response.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { /* Preserve non-JSON proxy errors. */ }
    Object.assign(info, { durationMs: Math.round(performance.now() - started), requestId: body?.request_id || body?.requestId || body?.error?.request_id || info.requestId,
      responseBody: sanitizeDiagnostic(body ?? text), responseTruncated: text.length > LIMIT });
    if (!response.ok) {
      const tooLarge = response.status === 413;
      if (tooLarge) info.limits = uploadLimits(body, nativeUpload);
      const plainMessage = tooLarge && !body ? text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 500) : "";
      const error = new Error(body?.error?.message || body?.message || plainMessage || (tooLarge
        ? "전송한 파일이 서버의 허용 크기를 초과했습니다." : `프로젝트 서버 요청에 실패했습니다 (${response.status} ${response.statusText}).`));
      Object.assign(error, { status: response.status, code: body?.error?.code, fields: body?.error?.fields, requestId: info.requestId });
      throw error;
    }
    if (body && typeof body === "object") {
      responseInfo.set(body, info);
      if (body.data && typeof body.data === "object") responseInfo.set(body.data, info);
    }
    return { body, response, info };
  } catch (error) {
    error.requestInfo = { ...info, durationMs: Math.round(performance.now() - started),
      failureType: options.signal?.aborted ? "ABORTED" : timer?.aborted || error.name === "TimeoutError" ? "TIMEOUT" : info.status ? "HTTP_OR_RESPONSE" : "NETWORK",
      responseReadable: Object.hasOwn(info, "responseBody") };
    throw error;
  }
}

let current = null;
const listeners = new Set();
export const subscribeSaveFailure = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
export const getSaveFailure = () => current;
export function dismissSaveFailure() { current = null; listeners.forEach((listener) => listener()); }

export function createSaveFailureReport(error, context = {}) {
  const causes = []; let cause = error;
  while (cause && causes.length < 5) {
    causes.push({ name: cause.name, message: cause.message, code: cause.code, status: cause.status, fields: cause.fields,
      requestId: cause.requestId, request: cause.requestInfo, validationIssues: cause.validationIssues, stack: cause.stack });
    cause = cause.cause;
  }
  const checkpoint = error.importCheckpoint;
  const request = causes.find((item) => item.request)?.request;
  const status = causes.find((item) => item.status)?.status;
  const hint = error.zipMemberLimit ? "첨부 파일의 크기를 줄이거나 관리자에게 서버 요청 ID를 전달해 개별 파일의 허용 크기를 확인해 주세요."
    : request?.failureType === "TIMEOUT" ? "요청 제한 시간을 초과했습니다. 서버가 저장했을 수도 있으므로 재시도 시 기존 저장 결과를 먼저 확인합니다."
    : request?.failureType === "NETWORK" ? "브라우저가 응답을 읽지 못했습니다. 네트워크·DNS·TLS·CORS·프록시 차단 등이 가능하며 브라우저 정보만으로 확정할 수 없습니다. Network 탭과 서버 로그를 함께 확인하세요."
      : [401, 403].includes(status) ? "로그인 상태·프로젝트 권한과 인증 전달 설정을 확인하세요."
        : [409, 412].includes(status) ? "서버 버전 또는 상태 충돌입니다. 서버본을 확인한 후 저장하세요."
          : status === 413 ? "서버의 크기 제한을 초과했습니다. 첨부 파일 크기를 줄인 뒤 다시 저장해 주세요."
            : "아래 실패 단계·서버 응답·필드 오류와 요청 ID를 확인하세요. 응답 유실 시 서버 저장 여부는 별도 확인이 필요합니다.";
  return sanitizeDiagnostic({ id: crypto.randomUUID(), occurredAt: new Date().toISOString(),
    page: safeUrl(globalThis.location?.href ?? ""), online: globalThis.navigator?.onLine ?? null,
    ...context, stage: error.saveStage ?? context.stage ?? "서버 저장", timeline: error.saveTimeline ?? [],
    status, requestId: request?.requestId ?? error.requestId, clientRequestId: request?.clientRequestId,
    limits: request?.limits, fileBytes: request?.files?.[0]?.bytes, zipMemberLimit: error.zipMemberLimit,
    checkpoint: checkpoint ? { localId: checkpoint.localId, serverProjectId: checkpoint.serverProjectId,
      expectedRevision: checkpoint.expectedRevision, createAttempted: Boolean(checkpoint.createAttempted),
      draftAttempted: Boolean(checkpoint.draftAttempted), confirmedRevision: checkpoint.saved?.revision,
      nativeUpload: checkpoint.nativeUpload, uploadedAssetCount: checkpoint.assetManifest?.length ?? 0 } : null,
    message: error.message, hint, causes });
}
export function reportSaveFailure(error, context = {}) {
  const report = createSaveFailureReport(error, context);
  try {
    const old = JSON.parse(sessionStorage.getItem(SAVE_LOG_KEY) || "[]");
    sessionStorage.setItem(SAVE_LOG_KEY, JSON.stringify([...(Array.isArray(old) ? old : []).slice(-9), report]));
  } catch { report.logStorageNotice = "세션 로그 저장 실패. 팝업에서 로그를 내려받아 보관하세요."; }
  console.error("[PROJECT_SAVE_FAILURE]", JSON.stringify(report));
  current = report; listeners.forEach((listener) => listener());
  return report;
}

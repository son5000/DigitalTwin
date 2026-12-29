import { viewerFetch } from "../../../portal/viewer/viewerCommunication.js";
import { validateCalibration, validateTelemetry, mediaUrl } from "../model/monitoringContract.js";
import { validTemperatureGrid } from "../model/sensorProjection.js";
import { syncFrameClock } from "../model/sensorFrameClock.js";
import { MAX_THERMAL_CSV_BYTES, parseTemperatureCsv } from "../model/thermalFrame.js";
import { decodeThermalRaw, thermalRawSize } from "../model/thermalRaw.js";
import { textureAssetRepository } from "./textureAssetRepository.js";
import { normalizeSensorLookup, sensorLookupPath } from "../model/sensorLookup.js";

export const monitoringApiBase = (import.meta.env?.VITE_MONITORING_API_BASE || "").trim().replace(/\/+$/, "");
export const backendFeMode = monitoringApiBase.endsWith("/api/fe/v1");
function requireLegacyMonitoring(feature) {
  if (backendFeMode) throw new Error(`${feature} API는 현재 백엔드의 FE 경로에 없습니다. 별도 연동이 필요합니다.`);
}
export async function monitoringRequest(path, options = {}, onResponse) {
  if (!monitoringApiBase) throw new Error("관측 서버가 연결되지 않았습니다.");
  const startedAt = Date.now();
  const response = await viewerFetch(`${monitoringApiBase}${path}`, {
    credentials: "same-origin", ...options,
    signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
    headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers },
  });
  const receivedAt = Date.now();
  const body = response.status === 204 ? null : await response.json().catch((error) => {
    if (response.ok) throw error;
    return null;
  });
  if (onResponse && !options.signal?.aborted) {
    onResponse({ status: response.status, requestId: body?.request_id ?? response.headers.get("x-request-id"), body });
  }
  if (!response.ok) {
    const error = new Error(body?.error?.message || (response.status === 409 || response.status === 412 ? "다른 사용자가 변경했습니다. 최신 구성을 조회한 뒤 다시 저장하세요."
      : response.status === 401 || response.status === 403 ? "로그인 또는 접근 권한을 확인하세요."
        : response.status === 404 ? "해당 센서 또는 관측 데이터를 찾을 수 없습니다." : `서버 요청에 실패했습니다 (${response.status}).`));
    Object.assign(error, { status: response.status, code: body?.error?.code, fields: body?.error?.fields, requestId: body?.request_id ?? response.headers.get("x-request-id") });
    throw error;
  }
  if (options.cache === "no-store" && !options.signal?.aborted) {
    syncFrameClock(body?.server_time, startedAt, receivedAt, response.headers.get("date"));
  }
  return body;
}
export async function lookupSensor(serialNumber, equipmentId, externalProjectId, signal, onResponse) {
  const result = await monitoringRequest(sensorLookupPath(serialNumber, equipmentId, externalProjectId), { signal, cache: "no-store" }, onResponse);
  const identity = normalizeSensorLookup(result, serialNumber, equipmentId);
  const { status, edgeNodeId, slotId } = result.sensor ?? result.data.sensor;
  // Connection diagnostics belong to the current lookup, not the saved sensor configuration.
  const details = Object.fromEntries(Object.entries({ status, edgeNodeId, slotId })
    .filter(([, value]) => (typeof value === "string" && value.trim()) || Number.isSafeInteger(value)));
  return Object.keys(details).length ? { ...identity, details } : identity;
}
export async function saveSensorCalibration(payload, revision = 0, signal) {
  requireLegacyMonitoring("센서 보정 저장");
  validateCalibration(payload);
  if (payload.dataSource === "DEMO") throw new Error("예시 센서는 실제 서버에 등록할 수 없습니다.");
  const result = await monitoringRequest(`/projects/${encodeURIComponent(payload.projectId)}/sensors/${encodeURIComponent(payload.sensorId)}/calibration`, {
    method: "PUT", body: JSON.stringify(payload), headers: { "If-Match": String(revision) }, signal,
  });
  if (!Number.isInteger(result?.revision) || result.revision <= revision) throw new Error("서버의 보정 저장 버전을 확인하세요.");
  return result;
}
async function loadThermalRaw(frame, signal) {
  const size = thermalRawSize(frame);
  const url = mediaUrl(frame.rawUrl);
  if (!url || typeof frame.frameIdentifier !== "string" || !frame.frameIdentifier.trim()) {
    throw new Error("열화상 원본 주소 또는 촬영 식별자가 없습니다.");
  }
  const response = await viewerFetch(url, {
    cache: "no-store", credentials: "same-origin",
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
  });
  const requestId = response.headers.get("x-request-id");
  const returnedId = response.headers.get("x-frame-identifier");
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const reader = response.body?.getReader();
  try {
    if (!response.ok) throw new Error(`열화상 원본을 불러오지 못했습니다 (${response.status}).`);
    if (!reader || type !== "application/octet-stream") throw new Error("열화상 원본 응답 형식이 올바르지 않습니다.");
    if (returnedId && returnedId !== frame.frameIdentifier) throw new Error("열화상 원본의 촬영 정보가 일치하지 않습니다.");
    const bytes = new Uint8Array(size);
    let offset = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > size) throw new Error("열화상 원본이 예상 크기를 초과했습니다.");
      bytes.set(value, offset);
      offset += value.length;
    }
    return decodeThermalRaw(bytes.subarray(0, offset), frame);
  } catch (error) {
    await reader?.cancel().catch(() => {});
    throw Object.assign(error, { status: response.status, requestId });
  } finally {
    reader?.releaseLock();
  }
}

export async function getSensorFrame(sensorId, signal, kind, onResponse) {
  const result = await monitoringRequest(`/sensors/${encodeURIComponent(sensorId)}/frame${kind ? `?kind=${encodeURIComponent(kind)}` : ""}`, { signal, cache: "no-store" }, onResponse);
  if (result?.sensorId !== sensorId || !Number.isFinite(Date.parse(result.measuredAt))) throw new Error("센서 영상 응답 형식을 확인하세요.");
  if (result.kind === "THERMAL" && kind !== "VISION" && result.rawUrl != null) {
    try {
      result.temperatureGrid = await loadThermalRaw(result, signal);
    } catch (error) {
      // Only the JPEG supplied for this capture may substitute for a failed RAW download.
      const imageUrl = mediaUrl(result.url);
      if (signal?.aborted || error.name === "AbortError" || !imageUrl || imageUrl === mediaUrl(result.rawUrl)) throw error;
      delete result.temperatureGrid;
      result.thermalError = {
        message: error.name === "Error" ? error.message : "온도 데이터를 불러오지 못했습니다.",
        status: error.status, requestId: error.requestId,
      };
    }
    delete result.temperatureCsv;
  } else if (result.temperatureCsv != null || result.temperatureCsvUrl != null) {
    let csv = result.temperatureCsv;
    if (csv == null) {
      const url = mediaUrl(result.temperatureCsvUrl);
      if (!url) throw new Error("온도 CSV 주소를 확인하세요.");
      const response = await viewerFetch(url, { credentials: "same-origin", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error(`온도 CSV 요청 실패 (${response.status})`);
      if (Number(response.headers.get("content-length")) > MAX_THERMAL_CSV_BYTES) throw new Error("온도 CSV는 16MB 이하여야 합니다.");
      csv = await response.text();
    }
    result.temperatureGrid = parseTemperatureCsv(csv);
    delete result.temperatureCsv;
  }
  if (result?.sensorId !== sensorId || (!mediaUrl(result.url) && !validTemperatureGrid(result.temperatureGrid)) || !Number.isFinite(Date.parse(result.measuredAt))) throw new Error("센서 영상 응답 형식을 확인하세요.");
  if (kind && (result.kind ?? (result.temperatureGrid ? "THERMAL" : "VISION")) !== kind) throw new Error("선택한 종류의 센서 영상을 기다리고 있습니다.");
  return { ...result, url: mediaUrl(result.url) || null, sample: false, dataSource: "SERVER", ...(result.temperatureGrid ? { resolution: { width: result.temperatureGrid.width, height: result.temperatureGrid.height } } : {}) };
}
export const equipmentPath = (projectId, equipmentId) => `/projects/${encodeURIComponent(projectId)}/equipment/${encodeURIComponent(equipmentId)}`;
export async function loadEquipmentTelemetry(projectId, equipmentId, signal) {
  const response = await monitoringRequest(`${equipmentPath(projectId, equipmentId)}/monitoring`, { signal });
  return validateTelemetry(response?.data ?? response, equipmentId);
}
const audioErrors = {
  AUDIO_DIRECTION_UNVERIFIED: "서버에서 초음파 센서의 청취 각도 기준을 확인하지 못해 음원을 받을 수 없습니다.",
  AUDIO_MODEL_CONTEXT_UNVERIFIED: "서버에서 현재 3D 모델과 청취 좌표의 연결을 확인할 수 없습니다.",
  AUDIO_ROI_DIRECTION_UNVERIFIED: "관심 영역에 초음파 수음 방향이 연결되지 않았습니다.",
};
export async function requestPointAudio(projectId, equipmentId, selection, sensorIds, signal) {
  const selectedSensorIds = [...new Set((sensorIds ?? []).map(String).filter((id) => id.trim()))];
  if (!selectedSensorIds.length) throw new Error("선택 공간에 연결된 초음파 센서가 없습니다.");
  let response;
  try {
    response = await monitoringRequest(`${equipmentPath(projectId, equipmentId)}/audio`, {
      method: "POST", body: JSON.stringify({ selection, sensorIds: selectedSensorIds }), signal,
    });
  } catch (error) {
    if (Object.hasOwn(audioErrors, error.code)) {
      error.message = audioErrors[error.code];
      error.retryable = false;
    }
    throw error;
  }
  const result = response?.data ?? response;
  const url = mediaUrl(result?.url);
  if (result?.equipmentId !== equipmentId || !url) throw new Error("위치별 음원 응답 형식을 확인하세요.");
  if (selection.type === "DEVICE_ANGLE") {
    if ((result.sensorId != null && String(result.sensorId) !== selectedSensorIds[0])
      || (result.angleDeg != null && result.angleDeg !== selection.angleDeg)
      || (result.audioScope != null && result.audioScope !== "DEVICE_ANGLE")) {
      throw new Error("요청한 센서와 수음 방향에 맞는 음원이 아닙니다.");
    }
    return { ...result, url, audioScope: "DEVICE_ANGLE", angleDeg: selection.angleDeg, spatialSelectionVerified: false };
  }
  return { ...result, url };
}

// Keep the fallback local to one selection. A device clip cannot stand in for a spatial measurement.
export function createListeningRequest(projectId, equipmentId, selection, sensorIds, signal) {
  const request = (target) => requestPointAudio(projectId, equipmentId, target, sensorIds, signal);
  const device = { type: "DEVICE_ANGLE", angleDeg: 0 };
  let retrySpatialAt = 0;
  return async () => {
    if (Date.now() >= retrySpatialAt) {
      try {
        return await request(selection);
      } catch (issue) {
        const directionMissing = issue.status === 409
          && ["AUDIO_DIRECTION_UNVERIFIED", "AUDIO_ROI_DIRECTION_UNVERIFIED"].includes(issue.code);
        if (!directionMissing || signal?.aborted || selection.type === "DEVICE_ANGLE" || sensorIds.length !== 1) throw issue;
        retrySpatialAt = Date.now() + 30000;
      }
    }
    return request(device);
  };
}

export async function loadAudioReadiness(projectId, equipmentId, sensorId, signal) {
  const result = await monitoringRequest(`${equipmentPath(projectId, equipmentId)}/audio/readiness?sensorId=${encodeURIComponent(sensorId)}`, { signal, cache: "no-store" });
  return result?.data ?? result;
}
export async function uploadRoiReferenceImage(projectId, equipmentId, roiId, measurementId, frame) {
  const asset = await textureAssetRepository.get(frame.textureAssetId);
  if (!asset?.blob) throw new Error("기준 사진 원본을 찾을 수 없습니다. 현재 영상을 다시 저장하세요.");
  const form = new FormData();
  form.append("image", asset.blob, asset.name || frame.name || "reference-image");
  form.append("roiId", roiId); form.append("measurementId", measurementId);
  form.append("sourceRect", JSON.stringify(frame.sourceRect));
  form.append("sourceQuad", JSON.stringify(frame.sourceQuad));
  const response = await viewerFetch(`${monitoringApiBase}${equipmentPath(projectId, equipmentId)}/roi-reference-assets`, {
    method: "POST", credentials: "same-origin", body: form, signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`기준 사진을 서버에 저장하지 못했습니다 (${response.status}).`);
  const result = await response.json();
  const url = mediaUrl(result?.url);
  if (!result?.assetId || !url) throw new Error("서버의 기준 사진 식별 번호와 이미지 주소를 확인하세요.");
  return { ...frame, serverAssetId: result.assetId, url };
}
export function readAlarmAcknowledgements(projectId, equipmentId, storage = window.localStorage) {
  const raw = storage.getItem(`digital-twin-alarm-ack-v1:${projectId}:${equipmentId}`);
  return raw ? JSON.parse(raw) : {};
}
export async function acknowledgeAlarm(projectId, equipmentId, alarmId, localOnly = false) {
  const acknowledgedAt = new Date().toISOString();
  const records = readAlarmAcknowledgements(projectId, equipmentId);
  const storageKey = `digital-twin-alarm-ack-v1:${projectId}:${equipmentId}`;
  if (localOnly) {
    window.localStorage.setItem(storageKey, JSON.stringify({ ...records, [alarmId]: acknowledgedAt }));
    return { acknowledgedAt, storage: "LOCAL" };
  }
  try {
    await monitoringRequest(`${equipmentPath(projectId, equipmentId)}/alarms/${encodeURIComponent(alarmId)}/acknowledge`, { method: "POST" });
  } catch (error) {
    if (error.status === 409) error.message = "이미 해제된 경고입니다. 최신 상태를 다시 확인해 주세요.";
    throw error;
  }
  window.localStorage.setItem(storageKey, JSON.stringify({ ...records, [alarmId]: acknowledgedAt }));
  return { acknowledgedAt, storage: "SERVER" };
}

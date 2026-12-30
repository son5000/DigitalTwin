import { getSensorFrame } from "./monitoringClient.js";
import { viewerFetch } from "../../../portal/viewer/viewerCommunication.js";
import { loadEquipmentMapping, loadEnclosureSnapshot } from "../../../portal/projects/projectViewerLiveApi.js";
import { ultrasonicHotspots, ultrasonicSource } from "../../../portal/projects/ultrasonicSources.js";

export async function loadEditorSensorSnapshot(key, signal, onResponse) {
  const [kind, sensorId, projectId, equipmentId, synthetic, serverProjectId] = JSON.parse(key);
  if (kind === "ULTRASONIC") {
    const uid = projectId && equipmentId && await loadEquipmentMapping(projectId, equipmentId, signal);
    if (!uid) return { frame: { kind, sensorId, synthetic, status: "UNMAPPED" } };
    const snapshot = await loadEnclosureSnapshot(uid, kind, projectId, equipmentId, signal, serverProjectId);
    const source = ultrasonicSource(snapshot, equipmentId, uid, String(sensorId), synthetic);
    const latest = source?.readings[0];
    return { frame: { kind, sensorId, synthetic, status: source?.status ?? "UNMAPPED",
      projectId, equipmentId, projectRevision: snapshot.projectRevision, serverTime: snapshot.server_time,
      ultrasonicClockOffset: Date.parse(snapshot.server_time) - Date.now(),
      ultrasonicLocalization: snapshot.ultrasonicLocalization, hotspots: ultrasonicHotspots(equipmentId, snapshot),
      readings: source?.readings ?? [],
      value: latest?.value, unit: latest?.unit, dbOffset: latest?.dbOffset, quality: latest?.quality, measuredAt: latest?.measuredAt } };
  }
  const frame = await getSensorFrame(sensorId, signal, kind, onResponse);
  if (frame.quality && frame.quality !== "GOOD") throw new Error("센서 데이터 상태를 확인하세요.");
  const data = { ...frame, kind, quality: "GOOD" };
  if (kind === "THERMAL" && frame.temperatureGrid) return { frame: data };
  // Pin the actual bytes even if the backend reuses its image URL.
  if (!frame.url) throw new Error("센서 영상 주소가 없습니다.");
  const image = await viewerFetch(frame.url, { cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) });
  if (!image.ok) throw new Error("센서 영상을 불러오지 못했습니다.");
  const blob = await image.blob();
  const bitmap = await createImageBitmap(blob);
  bitmap.close();
  return { frame: data, blob };
}

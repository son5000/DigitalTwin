import { getSensorCapabilities } from "./equipmentDetailModel.js";

export function sensorOverlayKind(sensor) {
  return getSensorCapabilities(sensor).some((kind) => ["VISION", "THERMAL"].includes(kind)) ? "CAMERAS" : "SENSORS";
}

export function sceneOverlayVisible(layers, kind, fallback = false) {
  // Older viewer controls used SENSORS for both devices and cameras.
  return layers?.[kind]?.visible ?? (kind === "CAMERAS" ? layers?.SENSORS?.visible : undefined) ?? fallback;
}

export function changeSceneOverlay(layers, kind, visible, fallback = false) {
  const values = Object.fromEntries(["SENSORS", "CAMERAS", "OBSERVATIONS"].map((key) => [key,
    { ...layers?.[key], visible: sceneOverlayVisible(layers, key, fallback) }]));
  return { ...layers, ...values, [kind]: { ...values[kind], visible } };
}

export function sceneOverlayKey(layers = {}) {
  return JSON.stringify(Object.entries(layers).map(([id, value]) => [id,
    value.SENSORS?.visible, value.CAMERAS?.visible, value.OBSERVATIONS?.visible]));
}

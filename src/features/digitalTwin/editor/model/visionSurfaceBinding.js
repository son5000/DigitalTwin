// An image connection has an identity and a target surface, but no world pose.
export const isImageOnlyBinding = (sensor) => sensor?.placementMode === "IMAGE_ONLY";

export function usesVisionCamera(sensor) {
  const projection = sensor?.textureProjection;
  return !isImageOnlyBinding(sensor) && projection?.kind !== "THERMAL" && projection?.visionMapping === "CAMERA";
}

export function visionProjectionSettings(sensor, equipmentId, mode, target) {
  const camera = !isImageOnlyBinding(sensor) && mode === "CAMERA";
  return {
    ...sensor.textureProjection, kind: "VISION", enabled: true, equipmentId,
    visionMapping: camera ? "CAMERA" : "SURFACE",
    target: target ?? (camera ? "BOTH" : sensor.textureProjection?.target ?? "PROXY"),
    ...(camera && { surfaceId: "", meshPath: null, meshName: "", surfaceMapping: null, targetRegion: null }),
  };
}

export function canShareVisionSource(left, right, equipmentId) {
  return (isImageOnlyBinding(left) || isImageOnlyBinding(right))
    && [left, right].every((sensor) => sensor.equipmentIds?.length === 1
      && sensor.equipmentIds[0] === equipmentId
      && (sensor.capabilities?.includes("VISION") || sensor.deviceKind === "VISION"));
}

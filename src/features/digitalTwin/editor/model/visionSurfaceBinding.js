// An image connection has an identity and a target surface, but no world pose.
export const isImageOnlyBinding = (sensor) => sensor?.placementMode === "IMAGE_ONLY";

export function canShareVisionSource(left, right, equipmentId) {
  return (isImageOnlyBinding(left) || isImageOnlyBinding(right))
    && [left, right].every((sensor) => sensor.equipmentIds?.length === 1
      && sensor.equipmentIds[0] === equipmentId
      && (sensor.capabilities?.includes("VISION") || sensor.deviceKind === "VISION"));
}

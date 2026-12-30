export const CHANNEL_COUNT = 8;

export function normalizeUltrasonicArray(value) {
  const vertical = value?.orientation === "VERTICAL";
  const sides = vertical ? ["TOP", "BOTTOM"] : ["LEFT", "RIGHT"];
  return {
    orientation: vertical ? "VERTICAL" : "HORIZONTAL",
    firstChannelSide: sides.includes(value?.firstChannelSide) ? value.firstChannelSide : sides[0],
    spaceKey: typeof value?.spaceKey === "string" && value.spaceKey ? value.spaceKey : "AUTO",
    groupName: typeof value?.groupName === "string" ? value.groupName : "",
    ...(Number.isFinite(value?.dbOffset) && value.calibratedSensorId != null
      ? { dbOffset: value.dbOffset, calibratedSensorId: String(value.calibratedSensorId) } : {}),
  };
}

// Looking at the sensor face (-Y), with sensor up (-Z), screen right is -X.
// Only the array rolls. The sensor's aim and any camera sharing its pose stay fixed.
export function channelAxis(settings) {
  const side = normalizeUltrasonicArray(settings).firstChannelSide;
  return { LEFT: [-1, 0, 0], RIGHT: [1, 0, 0], TOP: [0, 0, 1], BOTTOM: [0, 0, -1] }[side];
}

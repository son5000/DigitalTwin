import { createNativeRawMask } from "./observationSource.js";

// The projection shader encodes the native thermal pixel index in RGB and
// the FE sensor index in alpha. Only visible samples in the ROI are rendered.
function pixelOutline(pixels, width) {
  const stride = width + 1;
  const edges = new Map();
  function add(from, to) {
    if (edges.has(from)) throw new Error("열화상 영역이 한 점에서 겹칩니다. 범위를 좁혀 주세요.");
    edges.set(from, to);
  }
  for (const i of pixels) {
    const x = i % width;
    const a = Math.floor(i / width) * stride + x;
    if (!pixels.has(i - width)) add(a, a + 1);
    if (x === width - 1 || !pixels.has(i + 1)) add(a + 1, a + stride + 1);
    if (!pixels.has(i + width)) add(a + stride + 1, a + stride);
    if (!x || !pixels.has(i - 1)) add(a + stride, a);
  }
  // Remove straight runs only. Holes and separate islands cannot be encoded
  // as one polygon without including unobserved pixels.
  const polygon = [];
  let vertex = edges.keys().next().value;
  const start = vertex;
  const first = edges.get(start);
  do {
    const next = edges.get(vertex);
    if (next == null) throw new Error("열화상 픽셀 경계를 확인할 수 없습니다.");
    const after = next === start ? first : edges.get(next);
    if (after - next !== next - vertex) polygon.push([next % stride, Math.floor(next / stride)]);
    edges.delete(vertex);
    vertex = next;
  } while (vertex !== start);
  if (edges.size) throw new Error("열화상 픽셀이 분리되어 있습니다. 한 영역씩 지정해 주세요.");
  return polygon;
}

export function cameraThermalBinding(map, frameFor) {
  if (!map?.data) return null;
  const { data, sensorIds } = map;
  let sensorId, frame;
  const pixels = new Set();
  for (let offset = 0; offset < data.length; offset += 4) {
    const id = sensorIds[data[offset + 3] - 1];
    if (!id) continue;
    if (sensorId && id !== sensorId) throw new Error("한 관심 영역에 열화상 센서가 여러 대 겹칩니다. 범위를 좁혀 주세요.");
    if (!sensorId) {
      sensorId = id;
      frame = frameFor(id);
      if (!frame?.temperatureGrid || frame.sample || frame.dataSource === "SIMULATION") return null;
    }
    const index = data[offset] + data[offset + 1] * 256 + data[offset + 2] * 65536;
    if (Number.isFinite(frame.temperatureGrid?.values?.[index])) pixels.add(index);
  }
  if (!pixels.size) return null;
  const { raw, temperatureGrid } = frame;
  const width = raw?.resolution?.width ?? raw?.width, height = raw?.resolution?.height ?? raw?.height;
  const binding = { sensorId, kind: "THERMAL", serverSensorId: frame.sensorId };
  // A blank Edge settings ID blocks the mask, not the FE sensor association.
  if (width !== temperatureGrid.width || height !== temperatureGrid.height
    || !String(raw.settingsId ?? "").trim() || raw.captureCalibrationRevision == null) return binding;
  const rawMask = createNativeRawMask(raw, pixelOutline(pixels, width));
  return rawMask ? { ...binding, rawMask } : binding;
}

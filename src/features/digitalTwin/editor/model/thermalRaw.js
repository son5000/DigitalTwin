// Thermal Master P1. Only decode explicitly identified, headerless Kelvin/64 frames.
export function thermalRawSize({ resolution, encoding, thermalEncoding }) {
  const { width, height } = resolution ?? {};
  if (encoding !== "raw_u16le" || thermalEncoding !== "p1-kelvin64") {
    throw new Error("지원하지 않는 열화상 원본 형식입니다.");
  }
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
    || width > 2048 || height > 2048 || width * height > 1048576) {
    throw new Error("열화상 원본 해상도를 확인할 수 없습니다.");
  }
  return width * height * 2;
}

export function decodeThermalRaw(bytes, frame) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength !== thermalRawSize(frame)) {
    throw new Error("열화상 원본 크기가 해상도와 일치하지 않습니다.");
  }
  const { width, height } = frame.resolution;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const values = new Array(width * height);
  for (let i = 0; i < values.length; i++) {
    // Integer microdegrees preserve the original 1/64 K steps before display rounding.
    values[i] = (view.getUint16(i * 2, true) * 15625 - 273150000) / 1000000;
  }
  return { width, height, values };
}

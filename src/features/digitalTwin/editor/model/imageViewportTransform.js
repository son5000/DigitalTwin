export const INITIAL_IMAGE_TRANSFORM = Object.freeze({ scale: 1, x: 0, y: 0 });

export function clampImageTransform({ scale, x, y }, width, height) {
  const nextScale = Math.max(1, Math.min(8, scale));
  const maxX = Math.max(0, width * (nextScale - 1) / 2);
  const maxY = Math.max(0, height * (nextScale - 1) / 2);
  return { scale: nextScale, x: Math.max(-maxX, Math.min(maxX, x)), y: Math.max(-maxY, Math.min(maxY, y)) };
}

// Pointer coordinates are relative to the viewport center.
export function zoomImageAt(transform, nextScale, pointerX, pointerY, width, height) {
  const scale = Math.max(1, Math.min(8, nextScale));
  const ratio = scale / transform.scale;
  return clampImageTransform({ scale, x: pointerX - (pointerX - transform.x) * ratio,
    y: pointerY - (pointerY - transform.y) * ratio }, width, height);
}

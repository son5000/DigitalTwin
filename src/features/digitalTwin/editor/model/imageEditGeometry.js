import { UNIT_QUAD } from "./imageHomography.js";

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
export const FULL_VIEW = [0, 0, 1, 1];

// The final uniform zoom acts about pivot + offset, after rectification.
export function zoomAt(p, factor, [u, v]) {
  const zoom = clamp(p.zoom * factor, .01, 100);
  const delta = 1 - zoom / p.zoom;
  return { zoom,
    offsetX: clamp(p.offsetX + delta * (u - p.pivotX - p.offsetX), -10, 10),
    offsetY: clamp(p.offsetY + delta * (v - p.pivotY - p.offsetY), -10, 10) };
}

// Viewports and crop rectangles use bottom-left UVs. Move the source under
// the selection without moving the selection's corners on screen.
export function zoomView([x, y, span], factor, [u, v], minimum = .01) {
  const size = clamp(span / factor, Math.min(minimum, span), 1);
  return [clamp(x + u * (span - size), 0, 1 - size), clamp(y + v * (span - size), 0, 1 - size), size, size];
}

export function panView([x, y, span], dx, dy) {
  return [clamp(x - dx * span, 0, 1 - span), clamp(y - dy * span, 0, 1 - span), span, span];
}

export function cropInView(p, from, to) {
  const scale = to[2] / from[2];
  return { cropX: to[0] + (p.cropX - from[0]) * scale, cropY: to[1] + (p.cropY - from[1]) * scale,
    cropWidth: p.cropWidth * scale, cropHeight: p.cropHeight * scale };
}

export function cropCorners(p) {
  return UNIT_QUAD.map(([u, v]) => [p.cropX + u * p.cropWidth, p.cropY + v * p.cropHeight]);
}

export function resizeCrop(p, index, [u, v], [x, y, w, h], [minW, minH]) {
  const [right, top] = UNIT_QUAD[index];
  const [anchorX, anchorY] = cropCorners(p)[(index + 2) % 4];
  const edgeX = right ? clamp(u, anchorX + minW, x + w) : clamp(u, x, anchorX - minW);
  const edgeY = top ? clamp(v, anchorY + minH, y + h) : clamp(v, y, anchorY - minH);
  return { cropX: Math.min(anchorX, edgeX), cropY: Math.min(anchorY, edgeY),
    cropWidth: Math.abs(edgeX - anchorX), cropHeight: Math.abs(edgeY - anchorY) };
}

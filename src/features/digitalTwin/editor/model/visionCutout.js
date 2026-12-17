import { UNIT_QUAD, homographyFromQuads } from "./imageHomography.js";
import { normalizeSurfaceRegion } from "./textureSurfaceMapping.js";

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const isRectangle = (points) => points.every(([x, y], i) =>
  Math.abs(x - UNIT_QUAD[i][0]) < 1e-8 && Math.abs(y - UNIT_QUAD[i][1]) < 1e-8);

export const sourceCorners = (p) => p.perspective.enabled ? p.perspective.source : UNIT_QUAD;
export const targetCorners = (p) => p.perspective.enabled ? p.perspective.target : UNIT_QUAD;

// Keep the existing crop + homography contract. The two quads are local to
// their respective bounding boxes, not coordinates on the whole cabinet.
export function boundQuad(points, minimum) {
  const xs = points.map(([u]) => u), ys = points.map(([, v]) => v);
  const x = Math.min(...xs), y = Math.min(...ys);
  const width = Math.max(...xs) - x, height = Math.max(...ys) - y;
  if (width < minimum[0] || height < minimum[1]) return null;
  const quad = points.map(([u, v]) => [(u - x) / width, (v - y) / height]);
  if (!homographyFromQuads(quad, UNIT_QUAD)) return null;
  return { box: { x, y, width, height }, quad };
}

export function fitCutout(region, face, imageRatio, contain = false) {
  if (!region || !Number.isFinite(imageRatio) || imageRatio <= 0) return region;
  // Convert pixel aspect into fractions of the physical face, keeping the
  // selected centre. Only constrain width when the result exceeds the face.
  const ratio = imageRatio * face.height / face.width;
  const width = clamp(Math.min(region.width, ratio * (contain ? region.height : 1)), .01, 1);
  const height = clamp(width / ratio, .01, 1);
  return { width, height,
    x: clamp(region.x + (region.width - width) / 2, 0, 1 - width),
    y: clamp(region.y + (region.height - height) / 2, 0, 1 - height) };
}

export function cutoutFromCrop(rect, points, base, face, originalRatio, fitRatio = true) {
  // Cropping should not undo a perspective correction made on the destination.
  const customShape = base.perspective?.enabled && base.perspective.target.some(([u, v], index) =>
    Math.abs(u - base.perspective.source[index][0]) > 1e-6 || Math.abs(v - base.perspective.source[index][1]) > 1e-6);
  if (customShape || !face || (base.targetRegion && !fitRatio)) {
    const target = customShape ? base.perspective.target : base.targetRegion && face ? points : UNIT_QUAD;
    return { ...rect, perspective: { enabled: !isRectangle(points) || !isRectangle(target), source: points, target } };
  }
  const region = fitCutout(base.targetRegion, face, originalRatio * rect.cropWidth / rect.cropHeight);
  return { ...rect, ...placeCutout(points, region) };
}

export function placeCutout(source, region, target = region ? source : UNIT_QUAD) {
  // A fresh selection replaces previous framing, so it cannot be zoomed
  // or shifted out of the destination a second time.
  return { targetRegion: normalizeSurfaceRegion(region),
    scaleX: 1, scaleY: 1, zoom: 1, offsetX: 0, offsetY: 0, rotation: 0, flipX: false, flipY: false,
    perspective: { enabled: !isRectangle(source) || !isRectangle(target), source, target } };
}

export function moveRegionCorner(p, index, point) {
  const r = p.targetRegion;
  const points = targetCorners(p).map(([u, v], i) => i === index ? point : [r.x + r.width * u, r.y + r.height * v]);
  const next = boundQuad(points, [.01, .01]);
  if (!next || !homographyFromQuads(sourceCorners(p), next.quad)) return null;
  return placeCutout(sourceCorners(p), next.box, next.quad);
}

// Work in fractions of the entire face, keeping the opposite corner fixed.
export function resizeRegion(region, index, point, locked) {
  const [right, top] = UNIT_QUAD[index];
  const ax = region.x + (1 - right) * region.width;
  const ay = region.y + (1 - top) * region.height;
  const maxW = right ? 1 - ax : ax, maxH = top ? 1 - ay : ay;
  let width = clamp(right ? point[0] - ax : ax - point[0], .01, maxW);
  let height = clamp(top ? point[1] - ay : ay - point[1], .01, maxH);
  if (locked) {
    const sx = width / region.width, sy = height / region.height;
    const factor = clamp(Math.abs(sx - 1) > Math.abs(sy - 1) ? sx : sy,
      Math.max(.01 / region.width, .01 / region.height), Math.min(maxW / region.width, maxH / region.height));
    width = region.width * factor;
    height = region.height * factor;
  }
  return normalizeSurfaceRegion({ x: right ? ax : ax - width, y: top ? ay : ay - height, width, height });
}

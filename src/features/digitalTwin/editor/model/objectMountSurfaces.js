import * as THREE from "three";

// Dimension-based reference planes, in equipment-local metres (bottom at Y=0).
// These stay on the body; individual door faces are resolved separately.
export function objectMountSurfaces(dimensions = {}) {
  const { width: w, height: h, depth: d } = dimensions;
  if (![w, h, d].every((value) => Number.isFinite(value) && value > 0)) return [];
  return [
    ["front", "정면", [-w / 2, 0, d / 2], [1, 0, 0], [0, 1, 0], w, h],
    ["back", "뒷면", [w / 2, 0, -d / 2], [-1, 0, 0], [0, 1, 0], w, h],
    ["left", "왼쪽 면", [-w / 2, 0, -d / 2], [0, 0, 1], [0, 1, 0], d, h],
    ["right", "오른쪽 면", [w / 2, 0, d / 2], [0, 0, -1], [0, 1, 0], d, h],
    ["top", "윗면", [-w / 2, h, d / 2], [1, 0, 0], [0, 0, -1], w, d],
    ["bottom", "아랫면", [-w / 2, 0, -d / 2], [1, 0, 0], [0, 0, 1], w, d],
  ].map(([id, label, origin, right, up, width, height]) => {
    const r = new THREE.Vector3(...right), u = new THREE.Vector3(...up);
    return { id: `body-${id}`, label: `외관 전체 기준 · ${label}`, origin: new THREE.Vector3(...origin),
      right: r, up: u, normal: r.clone().cross(u), width, height, visible: true };
  });
}

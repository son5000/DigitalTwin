import * as THREE from "three";

const UP = new THREE.Vector3(0, 1, 0);

// The installation, direction and uncertainty are display geometry only. Keep
// them independent of texture reloads, surface picking and ROI measurements.
export function createUltrasonicLocationLayer() {
  const objects = [];
  let signature = "";
  function clear() {
    for (const object of objects) {
      object.removeFromParent();
      object.material.dispose();
      object.geometry.dispose();
    }
    objects.length = 0;
    signature = "";
  }
  function update(root, groups, representation, now) {
    const geometry = [];
    for (const group of groups ?? []) {
      if (group.expiresAt <= now) continue;
      const synthetic = group.source === "SYNTHETIC";
      for (const item of group.candidates) {
        if (item.representation !== representation || item.expiresAt <= now) continue;
        geometry.push(["candidate", item.modelPosition, item.radius, synthetic, item.confidence]);
      }
      const installed = new Set();
      for (const row of group.bearings) {
        if (!row.installation) continue;
        if (!installed.has(row.sensorId)) geometry.push(["installation", row.installation, null, synthetic]);
        installed.add(row.sensorId);
        if (row.direction) geometry.push(["direction", row.installation, row.direction, synthetic]);
      }
    }
    const next = JSON.stringify([root?.uuid, representation, geometry]);
    if (next === signature) return;
    clear();
    signature = next;
    if (!root) return;
    function add(kind, shape, position, color, opacity = 1, wireframe = false) {
      const mesh = new THREE.Mesh(shape, new THREE.MeshBasicMaterial({
        color, wireframe, transparent: true, opacity, depthTest: false, depthWrite: false, toneMapped: false,
      }));
      mesh.userData.monitoringOverlay = true;
      mesh.userData.ultrasonicLocation = kind;
      mesh.raycast = () => {};
      mesh.position.fromArray(position);
      mesh.renderOrder = kind === "radius" ? 6 : 7;
      root.add(mesh);
      objects.push(mesh);
      return mesh;
    }
    for (const [kind, position, value, synthetic, confidence] of geometry) {
      const color = synthetic ? 0xc699ff : kind === "candidate" ? (confidence === "HIGH" ? 0xff653f : 0xffbd50) : 0x59d9ff;
      if (kind === "candidate") {
        add(kind, new THREE.SphereGeometry(.014, 16, 10), position, color);
        add("radius", new THREE.SphereGeometry(value, 16, 10), position, color, .24, true);
      } else if (kind === "installation") {
        add(kind, new THREE.OctahedronGeometry(.021), position, color);
      } else {
        // Fixed-length glyph, never a measured distance.
        const direction = new THREE.Vector3(...value);
        for (const [shape, offset] of [[new THREE.CylinderGeometry(.004, .004, .12, 8), .06], [new THREE.ConeGeometry(.017, .04, 12), .14]]) {
          const arrow = add(kind, shape, position, color);
          arrow.quaternion.setFromUnitVectors(UP, direction);
          arrow.position.addScaledVector(direction, offset);
        }
      }
    }
  }
  return { update, dispose: clear };
}

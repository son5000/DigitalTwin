import * as THREE from "three";
import { getSensorMarkerDiameter, getSensorAppearance, getSensorCapabilities } from "../model/equipmentDetailModel.js";
import { createSensorModel, createUltrasonicModel } from "./sensorModels.js";

export const SENSOR_FORWARD = Object.freeze([0, -1, 0]);

export function createSensorMarker(sensor, selected = false) {
  const diameter = getSensorMarkerDiameter(sensor);
  const marker = new THREE.Group();
  const body = new THREE.Group();
  const capabilities = getSensorCapabilities(sensor);
  const appearance = getSensorAppearance(sensor, capabilities);
  const thermal = capabilities.includes("THERMAL") && !capabilities.includes("VISION");
  body.add(appearance === "BOX_SENSOR" && capabilities.includes("ULTRASONIC")
    ? createUltrasonicModel(sensor.ultrasonicArray, selected)
    : createSensorModel(appearance, selected, thermal));
  body.scale.setScalar(diameter);
  marker.add(body);
  marker.userData.markerDiameter = diameter;
  marker.userData.appearance = appearance;
  const length = Math.max(0.12, diameter * 2.5);
  const direction = new THREE.ArrowHelper(new THREE.Vector3(...SENSOR_FORWARD), new THREE.Vector3(), length, 0x40e4d2, length * 0.25, length * 0.15);
  direction.userData.sensorDirection = "FRONT";
  const rear = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, length * 0.6, 0)]), new THREE.LineBasicMaterial({ color: 0x89949e }));
  rear.userData.sensorDirection = "BACK";
  marker.add(direction, rear);
  marker.userData.sensorId = sensor.id;
  return marker;
}

// A separate depth buffer pass keeps the selected model above the world and
// transparent overlays while preserving depth between its own parts.
export function createSensorHighlight(sensor, anchor) {
  const scene = new THREE.Scene();
  const model = sensor ? createSensorMarker(sensor, true) : new THREE.Group();
  model.matrixAutoUpdate = false;
  const viewPosition = new THREE.Vector3();
  const light = new THREE.DirectionalLight(0xffffff, 2.5);
  light.position.set(5, 8, 6);
  const ring = new THREE.Mesh(new THREE.RingGeometry(.86, 1, 48),
    new THREE.MeshBasicMaterial({ color: 0xffc44d, toneMapped: false, depthWrite: false }));
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8496ae, 2), light, model, ring);
  function render(renderer, camera) {
    if (!anchor.visible) return;
    model.matrix.copy(anchor.matrixWorld);
    model.matrixWorldNeedsUpdate = true;
    ring.position.setFromMatrixPosition(anchor.matrixWorld);
    ring.quaternion.copy(camera.quaternion);
    const depth = camera.isPerspectiveCamera ? Math.abs(viewPosition.copy(ring.position).applyMatrix4(camera.matrixWorldInverse).z) : 1;
    const pixelSize = 2 * depth / (camera.projectionMatrix.elements[5] * Math.max(1, renderer.domElement.clientHeight));
    ring.scale.setScalar(Math.max((model.userData.markerDiameter ?? 0) * .8, 14 * pixelSize));
    const autoClear = renderer.autoClear;
    try {
      renderer.autoClear = false;
      renderer.clearDepth();
      renderer.render(scene, camera);
    } finally {
      renderer.autoClear = autoClear;
    }
  }
  return { scene, anchor, render };
}

import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { normalizeEquipmentView } from "../src/features/digitalTwin/editor/model/viewerPreset.js";
import { normalizeVirtualCameraAspect, virtualCameraImageSize } from "../src/features/digitalTwin/editor/model/virtualCameraImageSize.js";
import { captureViewerCamera } from "../src/features/digitalTwin/editor/three/viewerCameraMemory.js";

test("가상 카메라 시점은 화면 비율을 저장하고 이미지와 샘플에 동일하게 적용한다", () => {
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, .01, 500);
  camera.position.z = 5;
  camera.updateMatrixWorld(true);
  const view = normalizeEquipmentView(captureViewerCamera(camera, { target: new THREE.Vector3() }));
  assert.equal(view.aspect, camera.aspect);
  for (const sample of [false, true]) {
    const { width, height } = virtualCameraImageSize(view.aspect, sample);
    assert.ok(Math.abs(width / height - camera.aspect) < .002);
  }
  const original = new THREE.Vector3(1, 1, 0).project(camera);
  const restored = camera.clone();
  restored.aspect = view.aspect;
  restored.updateProjectionMatrix();
  restored.updateMatrixWorld(true);
  assert.ok(original.distanceTo(new THREE.Vector3(1, 1, 0).project(restored)) < 1e-8);
});

test("종횡비가 없는 기존 시점은 기존 8:5 좌표계를 유지한다", () => {
  assert.equal(normalizeVirtualCameraAspect(undefined), 1.6);
  assert.deepEqual(virtualCameraImageSize(undefined), { width: 3840, height: 2400 });
  assert.deepEqual(virtualCameraImageSize(undefined, true), { width: 640, height: 400 });
  assert.equal(normalizeVirtualCameraAspect(Infinity), 1.6);
});

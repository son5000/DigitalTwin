import test from "node:test";
import assert from "node:assert/strict";
import { missingPointOwner, planMonitoringRemoval, updatedCameraRegion, usesCapability } from "../src/features/digitalTwin/editor/model/monitoringRelations.js";
import { normalizeEquipmentDetailSnapshot } from "../src/features/digitalTwin/editor/model/equipmentDetailModel.js";

function sample() {
  return {
    virtualCameras: { A: [{ id: "front", name: "앞" }, { id: "back", name: "뒤" }], B: [{ id: "front", name: "앞" }] },
    sensorBindings: [{ id: "v", equipmentIds: ["A"] }, { id: "t", equipmentIds: ["A"], observationPointIds: ["heat", "other"] }],
    observationPoints: [
      { id: "led", equipmentId: "A", imageBinding: { sensorId: "v" }, virtualCameraRegion: { cameraId: "front" } },
      { id: "heat", equipmentId: "A", thermalBinding: { sensorId: "t" }, virtualCameraRegion: { cameraId: "front" } },
      { id: "other", equipmentId: "A", thermalBinding: { sensorId: "t" }, virtualCameraRegion: { cameraId: "back" } },
      { id: "independent", equipmentId: "B", virtualCameraRegion: { cameraId: "front" } },
    ],
    serverBindings: [
      { id: "1", sourceDeviceId: "v" }, { id: "2", sourceDeviceId: "t", observationPointId: "heat" },
      { id: "3", sourceDeviceId: "t", observationPointId: "other" },
    ],
  };
}
const ids = (items) => items.map((item) => item.id);

test("비전 배치를 제거하면 같은 시점의 다른 ROI까지 삭제하되 다른 센서·설비는 유지한다", () => {
  const state = sample(), before = structuredClone(state);
  const plan = planMonitoringRemoval(state, { sensorId: "v" });
  assert.deepEqual(state, before);
  assert.deepEqual(plan.cameraNames, ["앞"]);
  assert.equal(plan.siblingCount, 1);
  assert.equal(plan.pointCount, 2);
  assert.deepEqual(ids(plan.virtualCameras.A), ["back"]);
  assert.deepEqual(ids(plan.virtualCameras.B), ["front"]);
  assert.deepEqual(ids(plan.sensorBindings), ["t"]);
  assert.deepEqual(plan.sensorBindings[0].observationPointIds, ["other"]);
  const restored = normalizeEquipmentDetailSnapshot(JSON.parse(JSON.stringify(plan)));
  assert.deepEqual(ids(restored.observationPoints), ["other", "independent"]);
  assert.deepEqual(ids(restored.serverBindings), ["3"]);
  assert.equal(planMonitoringRemoval(plan, { sensorId: "v" }), null);
});

test("시점 삭제는 등록된 ROI만, ROI 단독 삭제는 해당 영역만 제거한다", () => {
  const state = sample();
  const plan = planMonitoringRemoval(state, { equipmentId: "A", cameraId: "front" });
  assert.deepEqual(ids(plan.observationPoints), ["other", "independent"]);
  assert.deepEqual(ids(plan.sensorBindings), ["v", "t"]);
  assert.deepEqual(ids(plan.serverBindings), ["1", "3"]);
  const direct = planMonitoringRemoval(state, { pointId: "heat" });
  assert.deepEqual(direct.virtualCameras, state.virtualCameras);
  assert.deepEqual(ids(direct.observationPoints), ["led", "other", "independent"]);
  assert.deepEqual(ids(direct.serverBindings), ["1", "3"]);
});

test("열화상·영역 텍스처·측정 항목·이전 연결과 시점 없는 ROI도 추적한다", () => {
  const state = sample();
  state.observationPoints.push(...[
    { virtualCameraRegion: { cameraId: "back", texture: { sensorId: "v", kind: "VISION" } } },
    { measurements: [{ sensorId: "v" }] }, { sourceDeviceId: "v" }, { sensorIds: ["v"] }, { imageAnalysis: { sensorBindingId: "v" } },
    {}, {},
  ].map((p, index) => ({ ...p, id: String(index), equipmentId: "A" })));
  state.sensorBindings[0].observationPointIds = ["5"];
  state.serverBindings.push({ sourceDeviceId: "v", observationPointId: "6" });
  assert.deepEqual(ids(planMonitoringRemoval(state, { sensorId: "v" }).observationPoints), ["independent"]);
  assert.deepEqual(planMonitoringRemoval(state, { sensorId: "t" }).cameraNames, ["앞", "뒤"]);
});

test("기존 끊어진 ROI는 명시적 정리로만 제거하며 미연결 배치와 빈 시점은 보존한다", () => {
  const state = sample();
  state.sensorBindings.shift();
  state.virtualCameras.A.push({ id: "empty", name: "빈 시점" });
  state.observationPoints.push({ id: "lost", equipmentId: "A", virtualCameraRegion: { cameraId: "missing" } });
  assert.equal(missingPointOwner(state.observationPoints[0], state.sensorBindings, state.virtualCameras.A), true);
  assert.equal(missingPointOwner(state.observationPoints[1], state.sensorBindings, state.virtualCameras.A), false);
  const plan = planMonitoringRemoval(state, { cleanup: true, equipmentId: "A" });
  assert.deepEqual(ids(plan.observationPoints), ["other", "independent"]);
  assert.deepEqual(ids(plan.virtualCameras.A), ["back", "empty"]);
});

test("관측 항목 수정 시 소유 시점을 유지하며 해제한 영상의 좌표만 비운다", () => {
  const point = sample().observationPoints[0];
  point.virtualCameraRegion.texture = { sensorId: "v", kind: "VISION" };
  assert.equal(usesCapability(point, "v", "VISION"), true);
  assert.ok(!usesCapability(point, "v", "THERMAL"));
  assert.equal(updatedCameraRegion(point, { name: "새 이름" }), point.virtualCameraRegion);
  const next = updatedCameraRegion(point, { imageBinding: null });
  assert.equal(next.cameraId, "front");
  assert.equal(next.texture, undefined);
});

import assert from "node:assert/strict";
import test from "node:test";
import { EQUIPMENT_SETUP_STEPS, canSkipEquipmentSetupStep, getEquipmentSetup, getEquipmentSetupSteps, updateEquipmentSetup, invalidateEquipmentModelSetup, hasEquipmentModelPreview, getSetupStepValidation, getSensorReadingState, getSetupStepIssue, getEquipmentSetupSaveSummary } from "../src/features/digitalTwin/editor/model/equipmentSetup.js";
import { createViewerPreset, resolveEquipmentRepresentation } from "../src/features/digitalTwin/editor/model/viewerPreset.js";
import { createEquipmentAssetBinding } from "../src/features/digitalTwin/editor/model/equipmentDetailModel.js";
import { createEquipmentCoordinateFrame } from "../src/features/digitalTwin/editor/model/equipmentCoordinateFrame.js";

test("스캔은 기본 위치로 진행할 수 있고 기준좌표 적용만 필수다", () => {
  for (const mode of ["SCAN", "BOTH"]) {
    const equipment = { id: "A", shapeTemplateId: "CABINET_SINGLE", dimensions: { width: 1, height: 2, depth: 1 }, enclosure: { enabled: true, doorCount: 1 }, metadata: { modelComposition: mode } };
    const scan = createEquipmentAssetBinding(equipment.id, { name: "scan.obj", sourceKey: "/scan.obj", assetType: "OBJ" }, mode === "BOTH" ? { scanSlot: { side: "FRONT", index: 0 } } : {});
    const step = mode === "BOTH" ? "SCAN" : "ASSET";
    const context = { equipment, assets: [scan] };
    assert.deepEqual(scan.alignmentTransform.position, { x: 0, y: 0, z: 0 });
    assert.equal(scan.alignmentTransform.completed, false);
    assert.equal(getSetupStepValidation(step, context).target, "coordinate-frame");
    equipment.metadata.coordinateFrame = createEquipmentCoordinateFrame(equipment, { x: 0, y: 0, z: 0 }, 0);
    assert.equal(getSetupStepValidation(step, context), null);
    assert.equal(getSetupStepValidation(step, { ...context, coordinateFramePending: true }).target, "coordinate-frame");
    delete scan.alignmentTransform.completed;
    assert.equal(getSetupStepValidation(step, context), null);
    scan.alignmentTransform.position = { x: .5, y: .1, z: -.2 };
    assert.equal(getSetupStepValidation(step, context), null);
    assert.deepEqual(scan.alignmentTransform.position, { x: .5, y: .1, z: -.2 });
    scan.status = "MISSING";
    assert.equal(getSetupStepValidation(step, context).target, "model-files");
  }
});

test("설비별 단계는 저장 후 복원하며 완료와 건너뜀을 구분한다", () => {
  assert.deepEqual(EQUIPMENT_SETUP_STEPS.map((step) => step.id), ["BASIC", "ASSET", "SENSOR", "VIRTUAL_CAMERA", "POINT", "REVIEW"]);
  let equipment = { id: "A", metadata: {} };
  equipment.metadata.detailSetup = updateEquipmentSetup(equipment, "BASIC", "DONE");
  equipment.metadata.detailSetup = updateEquipmentSetup(equipment, "ASSET", "SKIPPED");
  const restored = getEquipmentSetup(JSON.parse(JSON.stringify(equipment)));
  assert.equal(restored.currentStep, "SENSOR");
  assert.equal(restored.completed, 1);
  assert.equal(restored.skipped, 1);
  assert.equal(getEquipmentSetup({ id: "B" }).completed, 0);
  equipment.metadata.detailSetup = updateEquipmentSetup(equipment, "BASIC", "PENDING");
  assert.equal(getEquipmentSetup(equipment).completed, 0);
  assert.equal(getEquipmentSetup(equipment).currentStep, "BASIC");
});

test("스캔과 외관을 함께 쓰면 2.5단계에서 스캔을 따로 확인한다", () => {
  const equipment = { id: "A", shapeTemplateId: "CABINET_SINGLE", metadata: { modelComposition: "BOTH" } };
  const assets = [];
  assert.deepEqual(getEquipmentSetupSteps(equipment, assets).map(({ id }) => id), ["BASIC", "ASSET", "SCAN", "SENSOR", "VIRTUAL_CAMERA", "POINT", "REVIEW"]);
  assert.equal(getSetupStepValidation("ASSET", { equipment, assets }), null);
  assert.equal(getSetupStepValidation("SCAN", { equipment, assets }).target, "coordinate-frame");
  equipment.metadata.detailSetup = updateEquipmentSetup(equipment, "ASSET", "DONE", assets);
  assert.equal(getEquipmentSetup(equipment, assets).currentStep, "SCAN");
  equipment.metadata.detailSetup = updateEquipmentSetup(equipment, "SCAN", "DONE", assets);
  assert.equal(getEquipmentSetup(equipment, assets).currentStep, "SENSOR");
  equipment.metadata.modelComposition = "SHAPE";
  assert.equal(getEquipmentSetupSteps(equipment, assets).length, 6);
  assert.equal(getEquipmentSetupSaveSummary([equipment], assets).pendingCount, 5);
  equipment.metadata.modelComposition = "BOTH";
  assert.equal(getEquipmentSetup(equipment, assets).steps.SCAN, "DONE");
});

test("단일 설비 임시 도형은 외관을 명시적으로 선택해야 완료된다", () => {
  const equipment = { id: "A", name: "설비", shapeTemplateId: "CABINET_SINGLE", metadata: { modelComposition: "SHAPE", exteriorSelected: false } };
  assert.equal(hasEquipmentModelPreview(equipment), false);
  assert.match(getSetupStepIssue("ASSET", { equipment }), /외관에 사용할 도형/);
  equipment.metadata.exteriorSelected = true;
  assert.equal(hasEquipmentModelPreview(equipment), true);
  assert.doesNotMatch(getSetupStepIssue("ASSET", { equipment }), /외관에 사용할 도형/);
  equipment.metadata.modelComposition = "SCAN";
  equipment.metadata.exteriorSelected = false;
  assert.equal(hasEquipmentModelPreview(equipment), false);
  assert.equal(hasEquipmentModelPreview(equipment, [{ equipmentId: "A", assetType: "OBJ" }]), true);
  assert.doesNotMatch(getSetupStepIssue("ASSET", { equipment }), /외관에 사용할 도형/);
});

test("외관이 있으면 스캔 없는 공간으로 최종 완료할 수 있고 스캔 전용은 모델을 요구한다", () => {
  for (const shapeTemplateId of ["CABINET_SINGLE", "PUMP"]) {
    const equipment = { id: "A", name: "설비", shapeTemplateId, metadata: { modelComposition: "BOTH",
      coordinateFrame: { id: "frame" }, detailSetup: { steps: { BASIC: "DONE", ASSET: "DONE", SCAN: "DONE",
        SENSOR: "SKIPPED", VIRTUAL_CAMERA: "SKIPPED", POINT: "SKIPPED", REVIEW: "DONE" } } } };
    const context = { equipment: JSON.parse(JSON.stringify(equipment)), assets: [], viewerPreset: {} };
    assert.equal(getSetupStepValidation("REVIEW", context), null);
    assert.equal(getEquipmentSetupSaveSummary([context.equipment], [], context).pendingCount, 0);
    context.equipment.metadata.modelComposition = "SCAN";
    assert.equal(getSetupStepValidation("ASSET", context).target, "model-files");
  }
});

test("모델 변경은 완료 상태를 다시 확인하고 저장 요약은 실제 입력을 검증한다", () => {
  const complete = Object.fromEntries(EQUIPMENT_SETUP_STEPS.map(({ id }) => [id, "DONE"]));
  const equipment = { id: "A", name: "", metadata: { detailSetup: { currentStep: "ASSET", steps: complete } } };
  const invalidated = invalidateEquipmentModelSetup(equipment, { scan: true });
  assert.equal(invalidated.currentStep, "ASSET");
  assert.equal(invalidated.steps.BASIC, "DONE");
  assert.equal(invalidated.steps.ASSET, "PENDING");
  assert.equal(invalidated.steps.SCAN, "PENDING");
  assert.equal(invalidated.steps.REVIEW, "PENDING");
  assert.equal(getEquipmentSetupSaveSummary([equipment]).pendingCount, 0);
  assert.ok(getEquipmentSetupSaveSummary([equipment], [], { sensors: [], points: [], viewerPreset: {} }).pendingCount > 0);
});

test("정적 뷰어는 센서·가상 카메라·관측 영역 없이 완료할 수 있지만 모델은 필수다", () => {
  const steps = { BASIC: "DONE", ASSET: "DONE", SENSOR: "SKIPPED", VIRTUAL_CAMERA: "SKIPPED", POINT: "SKIPPED", REVIEW: "DONE" };
  const equipment = { id: "A", name: "펌프", shapeTemplateId: "PUMP", metadata: { coordinateFrame: { id: "frame" }, detailSetup: { steps } } };
  assert.equal(canSkipEquipmentSetupStep("SENSOR"), true);
  assert.equal(canSkipEquipmentSetupStep("ASSET"), false);
  assert.equal(getSetupStepValidation("REVIEW", { equipment, viewerPreset: {} }), null);
  assert.deepEqual(getEquipmentSetupSaveSummary([equipment], [], { sensors: [], points: [], viewerPreset: {} }), { equipmentCount: 0, pendingCount: 0, skippedCount: 3 });
  const sensor = { id: "S", equipmentIds: ["A"] };
  assert.equal(canSkipEquipmentSetupStep("SENSOR", { sensors: [sensor] }), false);
  assert.match(getSetupStepValidation("REVIEW", { equipment, sensors: [sensor] }).message, /등록된 항목/);
  assert.ok(getEquipmentSetupSaveSummary([equipment], [], { sensors: [sensor], points: [], viewerPreset: {} }).pendingCount > 0);
  equipment.metadata.detailSetup.steps.ASSET = "SKIPPED";
  assert.match(getSetupStepValidation("REVIEW", { equipment }).message, /필수 단계/);
  assert.equal(getEquipmentSetupSaveSummary([equipment]).pendingCount, 1);
});

test("거리별 모델 옵션은 전역 모드 및 선택 여부와 독립적이며 자산 누락 시 복구한다", () => {
  const preset = createViewerPreset({ equipmentRepresentation: { globalMode: "REALISTIC", autoDetailDistance: 10, overrides: { A: "DISTANCE" } } });
  const input = { preset, equipmentId: "A", hasDetailedModel: true, selected: true };
  assert.equal(resolveEquipmentRepresentation({ ...input, distance: 11 }), "SIMPLIFIED");
  assert.equal(resolveEquipmentRepresentation({ ...input, distance: 10 }), "DETAILED");
  assert.equal(resolveEquipmentRepresentation({ ...input, distance: 0, hasDetailedModel: false }), "SIMPLIFIED");
});

test("센서 수신 없음은 정상으로 오인하지 않고 경계값에서 경보를 표시한다", () => {
  const point = { metric: "TEMPERATURE", warningRange: { min: 60 }, dangerRange: { min: 80 } };
  assert.equal(getSensorReadingState(point, undefined).level, "EMPTY");
  assert.equal(getSensorReadingState(point, "").level, "EMPTY");
  assert.equal(getSensorReadingState(point, 0).level, "NORMAL");
  assert.equal(getSensorReadingState(point, 60).level, "WARNING");
  assert.deepEqual(getSensorReadingState(point, 80), { level: "DANGER", icon: "🔥", label: "위험" });
});

test("텍스처 미연결이나 역전된 임계치는 완료 처리 전에 안내한다", () => {
  const point = { sensorIds: ["S1"], normalRange: { max: 60 }, warningRange: { max: 80 }, dangerRange: { max: 120 } };
  const values = { points: [point], sensors: [{ id: "S1" }] };
  assert.equal(getSetupStepIssue("POINT", values), "");
  assert.match(getSetupStepIssue("POINT", { ...values, sensors: [] }), /텍스처/);
  assert.match(getSetupStepIssue("POINT", { ...values, points: [{ ...point, normalRange: { max: 100 } }] }), /임계치/);
  assert.match(getSetupStepIssue("ASSET", {}), /외관 도형을 선택하세요/);
});

test("저장 확인은 선택 설비 외의 미완료·건너뜀 단계도 집계한다", () => {
  const complete = Object.fromEntries(EQUIPMENT_SETUP_STEPS.map(({ id }) => [id, "DONE"]));
  const equipment = [
    { id: "selected", metadata: { detailSetup: { steps: complete } } },
    { id: "other-floor" },
    { id: "outdoor", metadata: { detailSetup: { steps: { ...complete, ASSET: "SKIPPED" } } } },
  ];
  assert.deepEqual(getEquipmentSetupSaveSummary(equipment), { equipmentCount: 2, pendingCount: 7, skippedCount: 1 });
  assert.deepEqual(getEquipmentSetupSaveSummary([equipment[0]]), { equipmentCount: 0, pendingCount: 0, skippedCount: 0 });
  assert.deepEqual(getEquipmentSetupSaveSummary([]), { equipmentCount: 0, pendingCount: 0, skippedCount: 0 });
});

import { getEquipmentCoordinateFrame } from "./equipmentCoordinateFrame.js";
import { getEnclosure, getEnclosureDoorEntries, getEnclosureInteriorScanEntries, getEnclosureScanSlot, getSensorMountPose } from "./equipmentEnclosure.js";
import { equipmentScanBindings, scanBindingForSlot, scanSlotKey } from "./equipmentScanBindings.js";
import { sensorHasImaging } from "./equipmentDetailModel.js";
import { canShareVisionSource, isImageOnlyBinding } from "./visionSurfaceBinding.js";
import { calibrationPayload } from "./monitoringContract.js";
import { referenceFrameKey } from "./equipmentCoordinateFrame.js";
import { imageObservationIssue, isImageObservationMetric } from "./imageObservation.js";
import { thermalObservationIssue } from "./observationSource.js";
import { observationProfileIssue } from "./observationProfiles.js";
export const EQUIPMENT_SETUP_STEPS = Object.freeze([
  { id: "BASIC", number: 1, label: "기본 정보", description: "설비 정보와 모델·재질·텍스처 파일을 등록합니다." },
  { id: "ASSET", number: 2, label: "모델·관제 화면", description: "설비의 크기·정면·기준좌표와 관제 표시를 설정하세요." },
  { id: "SENSOR", number: 3, label: "센서 배치·연결", description: "센서 기능과 연결 정보를 등록하고, 위치·촬영 방향을 맞추세요." },
  { id: "VIRTUAL_CAMERA", number: 4, label: "가상 카메라", description: "원하는 관측 시점을 저장하고 목록에서 다시 확인하세요." },
  { id: "POINT", number: 5, label: "관측 영역·임계치", description: "관측할 항목을 먼저 선택한 뒤 영역 형태와 경보 기준을 설정하세요. 영상 분석은 비전 텍스처에 연결합니다." },
  { id: "REVIEW", number: 6, label: "최종 확인", description: "고객 뷰어의 시작 화면과 설비 설정을 확인하고 저장하세요." },
]);

const SCAN_SETUP_STEP = Object.freeze({ id: "SCAN", number: "2.5", label: "스캔 파일·정합", description: "전체 또는 문별 스캔을 연결하고 실제 크기, 방향, 위치와 기준좌표를 맞추세요." });
const OPTIONAL_SETUP_STEPS = new Set(["SENSOR", "VIRTUAL_CAMERA", "POINT"]);

export function canSkipEquipmentSetupStep(stepId, { equipment, sensors = [], points = [], viewerPreset } = {}) {
  if (!OPTIONAL_SETUP_STEPS.has(stepId)) return false;
  if (stepId === "SENSOR") return sensors.length === 0;
  if (stepId === "VIRTUAL_CAMERA") return !viewerPreset?.virtualCameras?.[equipment?.id]?.length;
  return points.length === 0;
}

export function getEquipmentModelMode(equipment, assets = []) {
  const choice = equipment?.metadata?.modelComposition;
  if (["SCAN", "SHAPE", "BOTH"].includes(choice)) return choice;
  const binding = assets.filter((item) => item.equipmentId === equipment?.id && ["OBJ", "PLY", "GLTF", "GLB"].includes(item.assetType)).at(-1);
  return !binding || binding.displayMode === "PROXY" ? "SHAPE" : binding.includeProxy || binding.displayMode === "COMPARE" ? "BOTH" : "SCAN";
}

export function hasEquipmentModelPreview(equipment, assets = []) {
  if (!equipment || equipment.metadata?.initialModelPending) return false;
  return getEquipmentModelMode(equipment, assets) === "SCAN"
    ? equipmentScanBindings(equipment, assets).length > 0
    : equipment.metadata?.exteriorSelected !== false;
}

export function getEquipmentSetupSteps(equipment, assets = []) {
  if (getEquipmentModelMode(equipment, assets) !== "BOTH") return EQUIPMENT_SETUP_STEPS;
  return [...EQUIPMENT_SETUP_STEPS.slice(0, 2), SCAN_SETUP_STEP, ...EQUIPMENT_SETUP_STEPS.slice(2)];
}

export function getEquipmentSetup(equipment, assets = []) {
  const saved = equipment?.metadata?.detailSetup ?? {};
  const activeSteps = getEquipmentSetupSteps(equipment, assets);
  const legacyScanStatus = saved.steps?.SCAN === undefined && ["DONE", "SKIPPED"].includes(saved.steps?.ASSET) ? saved.steps.ASSET : "PENDING";
  const steps = Object.fromEntries(activeSteps.map(({ id }) => [id, ["DONE", "SKIPPED"].includes(saved.steps?.[id]) ? saved.steps[id] : id === "SCAN" ? legacyScanStatus : "PENDING"]));
  return {
    currentStep: activeSteps.some(({ id }) => id === saved.currentStep) ? saved.currentStep : saved.currentStep === "SCAN" ? "ASSET" : "BASIC",
    steps,
    completed: Object.values(steps).filter((status) => status === "DONE").length,
    skipped: Object.values(steps).filter((status) => status === "SKIPPED").length,
  };
}

export function updateEquipmentSetup(equipment, stepId, status, assets = []) {
  const activeSteps = getEquipmentSetupSteps(equipment, assets);
  const current = getEquipmentSetup(equipment, assets);
  const index = activeSteps.findIndex(({ id }) => id === stepId);
  if (index < 0) return current;
  return {
    currentStep: status && status !== "PENDING" ? activeSteps[Math.min(index + 1, activeSteps.length - 1)].id : stepId,
    steps: { ...equipment?.metadata?.detailSetup?.steps, ...current.steps, ...(status ? { [stepId]: status } : {}) },
  };
}

export function invalidateEquipmentModelSetup(equipment, { scan = false } = {}) {
  const current = equipment?.metadata?.detailSetup ?? {};
  return {
    ...current,
    steps: { ...current.steps, ASSET: "PENDING", ...(scan ? { SCAN: "PENDING" } : {}), REVIEW: "PENDING" },
  };
}

export function getEquipmentSetupSaveSummary(equipment = [], assets = [], context = null) {
  return equipment.reduce((summary, item) => {
    const setup = getEquipmentSetup(item, assets);
    const steps = getEquipmentSetupSteps(item, assets);
    const validation = context ? {
      equipment: item,
      assets: assets.filter((asset) => asset.equipmentId === item.id),
      sensors: (context.sensors ?? []).filter((sensor) => sensor.equipmentIds?.includes(item.id)),
      points: (context.points ?? []).filter((point) => point.equipmentId === item.id),
      viewerPreset: context.viewerPreset,
    } : null;
    const pending = steps.filter(({ id }) => setup.steps[id] === "PENDING"
      || setup.steps[id] === "SKIPPED" && !canSkipEquipmentSetupStep(id, validation ?? undefined)
      || setup.steps[id] === "DONE" && validation && getSetupStepValidation(id, validation)).length;
    return {
      equipmentCount: summary.equipmentCount + (pending > 0 ? 1 : 0),
      pendingCount: summary.pendingCount + pending,
      skippedCount: summary.skippedCount + setup.skipped,
    };
  }, { equipmentCount: 0, pendingCount: 0, skippedCount: 0 });
}

export function getSensorReadingState(point, value) {
  if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return { label: "데이터 없음", icon: "—", level: "EMPTY" };
  const number = Number(value);
  if (point?.rules?.length) {
    const matched = point.rules.filter((rule) => finite(rule.threshold) && (rule.operator === "lt" ? number < Number(rule.threshold) : rule.operator === "lte" ? number <= Number(rule.threshold) : rule.operator === "gt" ? number > Number(rule.threshold) : number >= Number(rule.threshold)));
    const level = matched.some((rule) => rule.severity === "DANGER") ? "DANGER" : matched.length ? "WARNING" : "NORMAL";
    return { level, label: { DANGER: "위험", WARNING: "주의", NORMAL: "정상" }[level], icon: level === "NORMAL" ? "●" : "!" };
  }
  const danger = Number(point?.dangerRange?.min);
  const warning = Number(point?.warningRange?.min);
  const level = Number.isFinite(danger) && number >= danger ? "DANGER" : Number.isFinite(warning) && number >= warning ? "WARNING" : "NORMAL";
  const icon = point?.alertIcon || ({ TEMPERATURE: "🔥", VIBRATION: "〰️", PRESSURE: "⚠️", VIDEO: "📷" }[point?.metric] ?? "⚠️");
  return { level, label: { DANGER: "위험", WARNING: "주의", NORMAL: "정상" }[level], icon: level === "NORMAL" ? "●" : icon };
}

export const SETUP_REQUIREMENTS = Object.freeze({
  BASIC: "필수: 설비명. 모델 파일·사진·제조사 정보는 선택 사항입니다.",
  ASSET: "필수: 표시할 모델, 유효한 크기, 기준좌표 적용.",
  SCAN: "전체 또는 문별 스캔 파일을 연결하고 크기·방향·위치·기준좌표를 확인하세요.",
  SENSOR: "필수: 센서 이름·시리얼, 센서 조회, 유효한 설치 위치, 위치·화각 보정 확인. 텍스처는 사용할 때 설정하세요.",
  VIRTUAL_CAMERA: "관측에 사용할 시점을 저장하세요. 가상 카메라 없이 진행하려면 건너뛰기를 선택하세요.",
  POINT: "필수: 영역 이름과 관측 항목. 가상 카메라 이미지에서 영역을 지정하면 2D 좌표와 설비 표면 좌표가 함께 저장됩니다.",
  REVIEW: "고객 뷰어의 시작 화면을 확인하거나 직접 지정하세요. 완료 처리한 단계의 필수 설정도 다시 확인합니다.",
});

const finite = (value) => value !== null && value !== undefined && String(value).trim() !== "" && Number.isFinite(Number(value));
export function getSetupStepValidation(step, context) {
  const { equipment, assets = [], sensors = [], points = [], viewerPreset, coordinateFramePending = false } = context;
  const issue = (target, message, extra = {}) => ({ step, target, message, ...extra });
  if (step === "REVIEW") {
    const setup = getEquipmentSetup(equipment, assets);
    for (const { id } of getEquipmentSetupSteps(equipment, assets).slice(0, -1)) {
      if (setup.steps[id] === "SKIPPED") {
        if (canSkipEquipmentSetupStep(id, context)) continue;
        return issue("step-start", OPTIONAL_SETUP_STEPS.has(id) ? "등록된 항목이 있어 이 단계를 완료해야 합니다." : "뷰어를 완성하려면 이 필수 단계를 설정해 주세요.", { step: id });
      }
      const invalid = getSetupStepValidation(id, context);
      if (invalid) return invalid;
      if (setup.steps[id] !== "DONE") return issue("step-start", "이 단계의 설정을 확인하고 ‘완료 후 다음’을 눌러주세요.", { step: id });
    }
    return null;
  }
  if (step === "BASIC" && !equipment?.name?.trim()) return issue("equipment-name", "설비명을 입력하세요.");
  if (step === "ASSET" && equipment?.metadata?.initialModelPending) return issue("model-size", "스캔, 외관 도형 또는 두 방식을 함께 사용할지 선택하세요.");
  const modelMode = getEquipmentModelMode(equipment, assets);
  if (step === "ASSET" && modelMode !== "SCAN") {
    const enclosure = getEnclosure(equipment);
    if (!equipment?.shapeTemplateId && !enclosure.enabled) return issue("exterior-catalog", "표시할 외관 도형을 선택하세요.");
    if (equipment?.metadata?.exteriorSelected === false) return issue("exterior-catalog", "외관에 사용할 도형을 선택하세요.");
    if (enclosure.enabled && [enclosure.width, enclosure.height, enclosure.depth, enclosure.thickness].some((value) => !finite(value) || Number(value) <= 0)) return issue("model-size", "외관의 가로·높이·깊이와 판 두께를 0보다 크게 입력하세요.");
  }
  if ((step === "ASSET" && modelMode !== "BOTH") || step === "SCAN") {
    const scans = assets.filter((asset) => asset.equipmentId === equipment?.id && ["OBJ", "PLY", "GLTF", "GLB"].includes(asset.assetType));
    const assigned = scans.filter((asset) => asset.scanSlot);
    const interiorScans = assigned.filter((asset) => asset.scanSlot.kind === "INTERIOR");
    const wholeScan = scans.some((asset) => !asset.scanSlot);
    const spaces = getEnclosure(equipment).enabled ? getEnclosureInteriorScanEntries(equipment) : [];
    if (modelMode === "BOTH" && spaces.length && !assigned.length && !wholeScan)
      return issue("model-files", "내부 공간별 스캔을 등록하세요.");
    if (modelMode !== "SHAPE" && assigned.length) {
      if (!interiorScans.length && getEnclosure(equipment).bodyLayout !== "BACK_TO_BACK" && assigned.some((asset) => asset.scanSlot.side === "FRONT")
        && assigned.some((asset) => asset.scanSlot.side === "REAR")) return issue("model-files", "앞뒤 문에 각각 스캔을 연결했다면 캐비넷 구조를 ‘앞뒤 두 공간’으로 설정하세요.");
      for (const asset of interiorScans.length ? interiorScans : assigned) {
        if (!getEnclosureScanSlot(equipment, asset.scanSlot.index, asset.scanSlot.side, asset.scanSlot.kind)) return issue("model-files", `${asset.name}: 연결된 공간이 없어 스캔 위치를 확인하세요.`);
      }
      const required = interiorScans.length ? spaces : modelMode === "BOTH" ? getEnclosureDoorEntries(equipment) : [];
      for (const space of required) {
        if (!scanBindingForSlot(scans, equipment.id, space)) return issue(`scan-slot-${scanSlotKey(space)}`, `${space.label} 스캔을 등록하세요.`);
      }
    }
    const models = modelMode === "SHAPE" ? [] : equipmentScanBindings(equipment, assets);
    const model = models.at(-1);
    if (modelMode !== "SHAPE" && !model) return issue("model-files", "스캔 파일을 등록하세요.");
    if (models.some((scan) => !scan.sourceKey || ["ERROR", "MISSING", "LOADING", "PENDING"].includes(scan.status))) return issue("model-files", "등록한 모델의 파일 연결과 불러오기 상태를 확인하세요.");
    if (equipment?.dimensions && Object.values(equipment.dimensions).some((value) => !finite(value) || Number(value) <= 0)) return issue("model-size", "설비의 가로·높이·깊이를 0보다 크게 입력하세요.");
  }
  if (equipment && [modelMode === "BOTH" ? "SCAN" : "ASSET", "SENSOR", "VIRTUAL_CAMERA", "POINT"].includes(step) && (!getEquipmentCoordinateFrame(equipment) || coordinateFramePending)) return issue("coordinate-frame", getEquipmentCoordinateFrame(equipment) ? "정면 또는 원점이 변경되었습니다. ‘변경사항 적용’을 눌러주세요." : "설비 정면과 원점을 확인한 뒤 ‘기준좌표 적용’을 눌러주세요.", { step: modelMode === "BOTH" ? "SCAN" : "ASSET" });
  if (step === "SENSOR") {
    if (!sensors.length) return issue("sensor-add", "센서를 등록하거나 이 단계를 건너뛰세요.");
    for (const sensor of sensors) {
      const sensorIssue = (target, message, section = "CONNECTION") => issue(target, `${sensor.name || "센서"}: ${message}`, { sensorId: sensor.id, section });
      if (!sensor.name?.trim()) return sensorIssue("sensor-name", "이름을 입력하세요.");
      if (!sensor.serialNumber?.trim()) return sensorIssue("sensor-serial", "시리얼 번호를 입력하세요.");
      if (!sensor.serverSensorId) return sensorIssue("sensor-lookup", "시리얼 번호로 센서를 조회하세요.");
      if (sensors.some((other) => other.id !== sensor.id && other.serverSensorId === sensor.serverSensorId && !canShareVisionSource(sensor, other, equipment.id))) return sensorIssue("sensor-lookup", "동일한 센서가 중복 배치되어 있습니다. 추가 영상은 ‘비전 영상만 연결’로 설정하세요.");
      if (isImageOnlyBinding(sensor)) {
        if (!sensor.textureProjection?.enabled || sensor.textureProjection.kind !== "VISION") return sensorIssue("sensor-texture", "비전 영상 표시를 켜고 적용면을 지정하세요.", "TEXTURE");
        continue;
      }
      const pose = sensor.surfaceMount || sensor.scanSlotMount ? getSensorMountPose(sensor, equipment) : null;
      if ((sensor.surfaceMount || sensor.scanSlotMount) && (!pose || pose.adjusted)) return sensorIssue("sensor-mount", "부착면·서랍과 위치를 다시 확인하세요.", "PLACEMENT");
      if ([sensor.position, sensor.rotation].some((vector) => !vector || ["x", "y", "z"].some((axis) => !finite(vector[axis])))) return sensorIssue("sensor-mount", "설치 위치와 방향을 올바르게 입력하세요.", "PLACEMENT");
      if (sensorHasImaging(sensor) && (![sensor.fieldOfView, sensor.aspectRatio, sensor.near, sensor.far].every(finite) || sensor.fieldOfView < 10 || sensor.fieldOfView > 160 || sensor.aspectRatio <= 0 || sensor.near <= 0 || sensor.far <= sensor.near)) return sensorIssue("sensor-optics", "화각은 10~160도, 관측 거리는 근거리보다 크게 입력하세요.", "PLACEMENT");
      const payload = calibrationPayload(null, equipment, sensor, assets);
      if (!sensor.calibrationConfirmed || sensor.calibrationConfirmationFrame !== referenceFrameKey(payload.coordinateFrame) || ((sensor.surfaceMount || sensor.scanSlotMount) && sensor.calibrationConfirmationModel !== payload.model.version)) return sensorIssue("sensor-calibration", "실제 설치 위치·방향을 확인한 뒤 보정 확인을 선택하세요.", "PLACEMENT");
    }
  }
  if (step === "VIRTUAL_CAMERA" && !(viewerPreset?.virtualCameras?.[equipment?.id]?.length > 0)) return issue("virtual-camera-add", "현재 설비에서 관측할 가상 카메라 시점을 추가하거나 이 단계를 건너뛰세요.");
  if (step === "POINT") {
    if (!points.length) return issue("roi-add", "가상 카메라 이미지에서 관측 영역을 추가하거나 이 단계를 건너뛰세요.");
    for (const point of points) {
      const pointIssue = (target, message) => issue(target, `${point.name || "관측 영역"}: ${message}`, { pointId: point.id });
      if (point.name !== undefined && !point.name.trim()) return pointIssue("roi-name", "영역 이름을 입력하세요.");
      if (point.measurements && !point.measurements.length) return pointIssue("roi-measurements", "관측 항목을 하나 이상 추가하세요.");
      const imageIssue = imageObservationIssue(point,equipment,sensors);
      if (imageIssue) return pointIssue("roi-image-binding",imageIssue);
      const thermalIssue = thermalObservationIssue(point, equipment, sensors);
      if (thermalIssue) return pointIssue("roi-thermal-binding", thermalIssue);
      for (const item of point.measurements ?? []) {
        if (!item.name?.trim()) return pointIssue(`measurement-${item.id}-name`, "관측 항목의 표시 이름을 입력하세요.");
        const profileIssue = observationProfileIssue(item);
        if (profileIssue) return pointIssue("roi-measurements", profileIssue);
        if (isImageObservationMetric(item.metric) && point.geometryType !== "PLANE") return pointIssue("roi-geometry-type", "카메라 영상에서 읽는 항목은 평면 영역으로 지정하세요.");
        if (!["GENERAL", "ultrasound.db"].includes(item.metric) && !sensors.some((sensor) => sensor.id === item.sensorId)) return pointIssue("roi-measurements", "텍스처 위에 영역을 다시 지정해 원본 카메라를 연결하세요.");
        if (isImageObservationMetric(item.metric) && !sensorHasImaging(sensors.find((sensor) => sensor.id === item.sensorId))) return pointIssue(`measurement-${item.id}-sensor`, "게이지·스위치·LED·밸브를 읽으려면 비전 카메라를 연결하세요.");
        for (const [index, rule] of (item.rules ?? []).entries()) {
          if (!finite(rule.threshold)) return pointIssue(`measurement-${item.id}-rule-${index}`, "경보 조건의 기준값을 입력하세요.");
        }
      }
      if (!point.measurements?.length) {
        if (!["GENERAL", "ultrasound.db"].includes(point.metric) && !point.sensorIds?.some((id) => sensors.some((sensor) => sensor.id === id))) return pointIssue("roi-measurements", "텍스처 위에 영역을 다시 지정하세요.");
        const limits = [point.normalRange?.max, point.warningRange?.max, point.dangerRange?.max];
        if (limits.some((value) => !finite(value)) || Number(limits[0]) >= Number(limits[1]) || Number(limits[1]) >= Number(limits[2])) return pointIssue("roi-measurements", "임계치를 정상 < 주의 < 위험 순서로 입력하세요.");
      }
    }
  }
  return null;
}

export function getSetupStepIssue(step, context) {
  return getSetupStepValidation(step, context)?.message ?? "";
}

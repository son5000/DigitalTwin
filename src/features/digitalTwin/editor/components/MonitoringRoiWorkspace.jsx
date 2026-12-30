import { ULTRASOUND, ultrasoundUnit } from "../model/ultrasonicLevels.js";
import { UltrasoundUnitSelect } from "./ObservationRuleFields.jsx";
import { connectionFor } from "../model/sensorConnections.js";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import EquipmentObservationScene from "../three/EquipmentObservationScene";
import useSensorProjectionFrames from "../store/useSensorProjectionFrames";
import { snapshotUrl } from "../model/editorVisionSnapshots.js";
import { EditorVisionFrames } from "../store/editorVisionFrames";
import useRoiMonitoring from "../store/useRoiMonitoring";
import { clampRoiRadius, getRoiReading, isObservationRoi, observationPointToRoi, roiToObservationPoint, ROI_METRICS, ROI_STATUSES } from "../model/roiMonitoring.js";
import { readProjects } from "@/features/portal/projects/projectRepository";
import { projectApiBase } from "@/features/portal/projects/projectConfigurationApi";
import { isDeveloperViewer } from "@/features/portal/portalSession.js";
import styles from "./MonitoringRoiWorkspace.module.css";
import MonitoringDataPanel from "./MonitoringDataPanel";
import useEquipmentTelemetry from "../store/useEquipmentTelemetry";
import useViewerSimulation from "../store/useViewerSimulation";
import ViewerSimulationPanel from "./ViewerSimulationPanel.jsx";
import ViewerPanelCloseButton from "./ViewerPanelCloseButton.jsx";
import { demoFrame, demoReading } from "../model/monitoringDemo";
import { isFreshMeasurement, mediaUrl, modelReference } from "../model/monitoringContract";
import { UltrasonicContext } from "../store/ultrasonicContext.js";
import { resolveUltrasonicLocalization } from "../model/ultrasonicLocalization.js";
import { sensorProjectionFrame } from "../model/sensorProjection.js";
import { isFreshFrame } from "../model/sensorFrameClock.js";
import { temperatureSummary } from "../model/thermalFrame.js";
import { observationReadings, observationStatus } from "../model/observationReadings.js";
import ObservationRoiFields from "./ObservationRoiFields";
import InteractionGuide from "./InteractionGuide";
import ObservationReadout from "./ObservationReadout";
import ViewerOverlaySlot from "./ViewerOverlaySlot";
import RoiDashboard from "./RoiDashboard";
import MonitoringQuickTools from "./MonitoringQuickTools";
import { imageObservationIssue, resolveImageObservation } from "../model/imageObservation.js";
import ObservationCreationFields from "./ObservationCreationFields.jsx";
import { getSensorCapabilities, normalizeObservationPoint } from "../model/equipmentDetailModel.js";
import VirtualCameraViewport from "./VirtualCameraViewport.jsx";
import { bindObservationMeasurements, prepareGeneralThermalMapping, hasGeneralTemperatureRule, hasThermalMask, thermalObservationIssue } from "../model/observationSource.js";
import { mergeRegionReadings, regionReadings, sampleRegionTemperature } from "../model/viewerRegionReadings.js";
import { observationProfileIssue } from "../model/observationProfiles.js";
import { captureObservationImage, cropObservationImageToRoi } from "../api/imageObservationAsset.js";

const EMPTY_SENSORS = [];
const EMPTY_READINGS = [];
const roiCameraId = (roi) => roi?.virtualCameraRegion?.cameraId ?? roi?.observationPoint?.virtualCameraRegion?.cameraId;
const thermalSummaryCache = new WeakMap();

function thermalFrameSummary(grid) {
  if (!grid || typeof grid !== "object") return null;
  if (!thermalSummaryCache.has(grid)) thermalSummaryCache.set(grid, temperatureSummary(grid));
  return thermalSummaryCache.get(grid);
}

function thermalFrameHistory(frame) {
  if (!Array.isArray(frame?.history)) return [];
  return frame.history.slice(-60).filter((row) => row && Number.isFinite(Date.parse(row.measuredAt))
    && [row.min, row.average, row.max].every(Number.isFinite))
    .map((row) => ({ timestamp: Date.parse(row.measuredAt), min: row.min, average: row.average, max: row.max }));
}

const isGeneralAudioRoi = (roi) => isObservationRoi(roi)
  && (roi.measurements ?? roi.observationPoint?.measurements ?? []).some((measurement) => measurement.metric === "GENERAL");

const roiMeasurements = (roi) => roi.measurements ?? roi.observationPoint?.measurements ?? [];

const hasRegionReadings = (roi) => isObservationRoi(roi)
  && roiMeasurements(roi).some((measurement) => ["GENERAL", "TEMPERATURE"].includes(measurement.metric));

const hasThermalAnalysis = (roi) => isObservationRoi(roi) && (roiMeasurements(roi)
  .some((measurement) => measurement.metric === "TEMPERATURE") || hasGeneralTemperatureRule(roi.measurements ? roi : roi.observationPoint));

function RoiFields({ draft, setDraft, sensors, equipment }) {
  function updateRule(index, changes) { setDraft((current) => ({ ...current, rules: current.rules.map((rule, i) => i === index ? { ...rule, ...changes } : rule) })); }
  return <>
    <label>관심 영역 이름<input value={draft.name} maxLength={80} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} /></label>
    <fieldset><legend>표시할 측정값</legend><div className={styles.choices}>{ROI_METRICS.map((metric) => <label key={metric.id}>
      <input type="checkbox" checked={draft.displayMetrics.includes(metric.id)} onChange={(event) => setDraft((current) => ({ ...current,
        displayMetrics: event.target.checked ? [...current.displayMetrics, metric.id] : current.displayMetrics.filter((id) => id !== metric.id) }))} />{metric.label}
    </label>)}</div></fieldset>
    <label className={styles.check}><input type="checkbox" checked={draft.monitoringEnabled} onChange={(event) => setDraft((current) => ({ ...current, monitoringEnabled: event.target.checked }))} />저장 후 이상 감시 사용</label>
    <details open={draft.monitoringEnabled || undefined}><summary>임계치 설정 · {draft.rules.length}개</summary>
      <p className={styles.hint}>화면에 표시하지 않는 값도 감시할 수 있습니다.</p>
      {draft.rules.some((rule) => rule.metric === ULTRASOUND) && <UltrasoundUnitSelect item={draft} point={draft} equipment={equipment} sensors={sensors}
        onChange={(changes) => setDraft((current) => ({ ...current, ...changes }))} />}
      {draft.rules.map((rule, index) => <fieldset key={index} className={styles.rule}><legend>조건 {index + 1}</legend>
        <label>측정 항목<select value={rule.metric} onChange={(event) => updateRule(index, { metric: event.target.value, unit: event.target.value === ULTRASOUND ? ultrasoundUnit(draft) : undefined })}>{ROI_METRICS.map((metric) => <option key={metric.id} value={metric.id}>{metric.label} ({metric.id === ULTRASOUND ? ultrasoundUnit(draft) : metric.unit})</option>)}</select></label>
        <div className={styles.columns}><label>기준값<input type="number" step="any" value={rule.threshold} onChange={(event) => updateRule(index, { threshold: event.target.value === "" ? "" : Number(event.target.value) })} /></label>
          <label>조건<select value={rule.operator} onChange={(event) => updateRule(index, { operator: event.target.value })}><option value="gte">이상</option><option value="gt">초과</option><option value="lt">미만</option></select></label></div>
        <div className={styles.columns}><label>상태<select value={rule.severity} onChange={(event) => updateRule(index, { severity: event.target.value })}><option value="WARNING">주의</option><option value="DANGER">위험</option></select></label>
          <label>지속 시간 (초)<input type="number" min="0" step="1" value={rule.durationSeconds} onChange={(event) => updateRule(index, { durationSeconds: event.target.value === "" ? "" : Number(event.target.value) })} /></label></div>
        <button type="button" onClick={() => setDraft((current) => ({ ...current, rules: current.rules.filter((_, i) => i !== index) }))}>조건 삭제</button>
      </fieldset>)}
      <button type="button" onClick={() => setDraft((current) => ({ ...current, rules: [...current.rules, { metric: "temperature.max", operator: "gt", threshold: "", severity: "WARNING", durationSeconds: 0 }] }))}>임계치 추가</button>
    </details>
  </>;
}

export default function MonitoringRoiWorkspace({ projectId: providedId, sensorsEnabled = true, projectAlarms, activePanel, onPanelChange, alarmOpen, onAlarmChange, onWorkspaceReadingsChange, sharedPanelLayout = false, editorMode = false, initialRoi = null, ...sceneProps }) {
  const [projectId] = useState(() => providedId || readProjects().activeId);
  const monitoring = useRoiMonitoring(projectId, { live: !editorMode, deferRemote: !sensorsEnabled });
  const { preview: queryPreview, shared } = monitoring;
  const equipmentId = sceneProps.focusEquipmentId ?? sceneProps.equipment?.id;
  const equipment = sceneProps.equipment ?? sceneProps.equipmentList?.find((item) => item.id === equipmentId);
  const model = useMemo(() => modelReference(equipment, sceneProps.assetBindings), [equipment, sceneProps.assetBindings]);
  const compatibleRois = useMemo(() => monitoring.rois.filter((roi) => roi.equipmentId !== equipmentId || !roi.surface?.model?.version || roi.surface.model.version === model.version), [monitoring.rois, equipmentId, model.version]);
  const developerTools = !editorMode && isDeveloperViewer(window.location.search);
  const simulation = useViewerSimulation({ allowed: developerTools, equipment, equipmentId, modelVersion: model.version, rois: compatibleRois, sensors: sceneProps.sensors ?? EMPTY_SENSORS });
  const projectionSensors = simulation.projectionSensors;
  const storedProject = readProjects().projects.find((project) => project.id === projectId || project.serverProjectId === projectId);
  const backendProject = Boolean(projectApiBase) && (!storedProject || storedProject.storageMode === "SERVER");
  const liveTelemetry = useEquipmentTelemetry(projectId, equipmentId, compatibleRois, !sensorsEnabled || editorMode || simulation.active || backendProject);
  const telemetry = simulation.telemetry ?? liveTelemetry;
  const projectionFrames = useSensorProjectionFrames(projectionSensors, editorMode, { live: sensorsEnabled && !simulation.active });
  const { frames: editorFrames } = useContext(EditorVisionFrames);
  const localCamera = useRef(null);
  const viewerCamera = editorMode && sceneProps.cameraController ? sceneProps.cameraController : localCamera;
  const virtualCameras = sceneProps.viewerPreset?.virtualCameras?.[equipmentId] ?? [];
  const [activeVirtualCameraId, setActiveVirtualCameraId] = useState(roiCameraId(initialRoi) ?? null);
  const [cameraOverview, setCameraOverview] = useState(null);
  const [virtualCameraThermal, setVirtualCameraThermal] = useState(true);
  const thermalFocused = useRef(false);
  const [localPanel, setLocalPanel] = useState(initialRoi && !roiCameraId(initialRoi) ? "ROI" : null);
  const [audioRoiId, setAudioRoiId] = useState("");
  const [hiddenThermalCameraIds, setHiddenThermalCameraIds] = useState([]);
  const [thermalHistory, setThermalHistory] = useState({});
  const [thermalSamples, setThermalSamples] = useState(() => new Map());
  const publishedReadingSignature = useRef(null);
  const panel = activePanel === undefined ? localPanel : activePanel;
  const open = panel === "ROI", audioOpen = panel === "AUDIO";
  const thermalActive = panel === "THERMAL";
  const dataOpen = audioOpen || thermalActive;
  function selectPanel(next) {
    if (busy || (panel === "ROI" && next !== "ROI" && editing && !cancelEditing())) return false;
    if (onPanelChange) onPanelChange(next); else setLocalPanel(next);
    setDrawingFor(null);
    setPickingFor(next === "AUDIO" && !sceneProps.sensorViewId ? equipmentId : null);
    if (next === "AUDIO" && panel !== "AUDIO") { setAudioRoiId(""); setPointSelection(null); setActiveVirtualCameraId(null); }
    return true;
  }
  const [opacity, setOpacity] = useState(1);
  const [pointSelection, setPointSelection] = useState(null);
  const [pickingFor, setPickingFor] = useState(null);
  const [layerError, setLayerError] = useState("");
  const point = pointSelection?.equipmentId === equipmentId && pointSelection.modelVersion === model.version ? pointSelection : null;
  const picking = audioOpen && pickingFor === equipmentId && Boolean(equipmentId) && !sceneProps.sensorViewId;
  const [draft, setDraft] = useState(initialRoi);
  const [editing, setEditing] = useState(false);
  const [previousInitialRoi, setPreviousInitialRoi] = useState(initialRoi);
  const [drawingFor, setDrawingFor] = useState(null);
  const [creation, setCreation] = useState(null);
  const [radius, setRadius] = useState(.15);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [captureBusy, setCaptureBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const [focusVersion, setFocusVersion] = useState(initialRoi ? 1 : 0);
  const selectedDraft = draft?.equipmentId === equipmentId ? draft : null;
  const currentDraft = !editing && selectedDraft ? monitoring.rois.find((roi) => roi.id === selectedDraft.id) ?? selectedDraft : selectedDraft;
  const drawing = Boolean(open && equipmentId && drawingFor === equipmentId);
  const scoped = monitoring.rois.filter((roi) => roi.equipmentId === equipmentId);
  const saved = currentDraft ? monitoring.rois.find((roi) => roi.id === currentDraft.id) : null;
  const dirty = editing && currentDraft && JSON.stringify(currentDraft) !== JSON.stringify(saved);
  const geometryChanged = Boolean(currentDraft?.surface?.model?.version && currentDraft.surface.model.version !== model.version);
  const rois = useMemo(() => currentDraft && !geometryChanged && compatibleRois.find((roi) => roi.id === currentDraft.id) !== currentDraft
    ? [...compatibleRois.filter((roi) => roi.id !== currentDraft.id), currentDraft] : compatibleRois,
  [compatibleRois, currentDraft, geometryChanged]);
  const audioRois = useMemo(() => compatibleRois.filter((roi) => roi.equipmentId === equipmentId && isGeneralAudioRoi(roi)), [compatibleRois, equipmentId]);
  const displayPoints = useMemo(() => editorMode ? sceneProps.observationPoints : rois.filter(isObservationRoi).map(roiToObservationPoint), [editorMode, sceneProps.observationPoints, rois]);
  const ultrasonic = useContext(UltrasonicContext);
  const [locationScope, setLocationScope] = useState(null);
  const [representation, setRepresentation] = useState(null);
  const liveSnapshot = backendProject && ultrasonic?.status === "CONNECTED" ? ultrasonic.snapshot : null;
  const localization = useMemo(() => {
    if (simulation.active || telemetry.demo) return null;
    let snapshot = liveSnapshot;
    if (editorMode) {
      // Each editor sensor fetch contains a complete equipment window. Never merge windows.
      const latest = editorFrames.filter((frame) => frame.kind === "ULTRASONIC" && frame.equipmentId === equipmentId
        && frame.projectId === (storedProject?.externalProjectId || storedProject?.serverProjectId))
        .sort((a, b) => Date.parse(b.serverTime) - Date.parse(a.serverTime))[0];
      snapshot = latest && !latest.error && !storedProject?.pendingSave
        ? { ...latest, revision: storedProject?.savedRevision } : null;
    }
    const result = resolveUltrasonicLocalization(snapshot, equipment, sceneProps.sensors ?? EMPTY_SENSORS, model.version, telemetry.now);
    const groups = audioOpen && locationScope ? result.groups.filter((group) =>
      group.bindingIds.some((id) => locationScope.includes(id))) : result.groups;
    return { groups, message: groups.length ? "" : result.message || "선택한 공간의 측정 방향 없음" };
  }, [liveSnapshot, editorMode, editorFrames, equipmentId, equipment, sceneProps.sensors, model.version, telemetry.now,
    simulation.active, telemetry.demo, storedProject?.externalProjectId, storedProject?.serverProjectId,
    storedProject?.savedRevision, storedProject?.pendingSave, audioOpen, locationScope]);
  const baseReadings = telemetry.status === "DISCONNECTED" ? monitoring.readings : telemetry.readings;
  const liveReadings = !simulation.active && ultrasonic?.status === "CONNECTED" ? ultrasonic.snapshot?.measurements : null;
  const receivedReadings = useMemo(() => liveReadings?.length ? [...baseReadings, ...liveReadings] : baseReadings,
    [liveReadings, baseReadings]);
  const previewReading = preview?.signature === JSON.stringify(currentDraft) ? preview.reading : null;
  const demoFrameTime = Math.floor(telemetry.now / 5000) * 5000;
  const layerData = useMemo(() => {
    if (telemetry.simulated) return { textures: [], hotspots: telemetry.hotspots };
    if (!telemetry.demo || !equipment) return { textures: telemetry.textures, hotspots: [],
      localizationGroups: localization?.groups, onRepresentation: setRepresentation };
    const bases = ["PROXY", "ACTUAL"].map((representation) => ({ equipmentId, modelVersion: model.version, representation, measuredAt: new Date(demoFrameTime).toISOString(), quality: "GOOD", staleAfterMs: 15000 }));
    return { textures: bases.flatMap((base) => ["VISION", "THERMAL"].map((kind) => ({ ...base, kind, mapping: "UV", url: demoFrame(kind) }))),
      hotspots: telemetry.hotspots };
  }, [telemetry.demo, telemetry.simulated, telemetry.textures, telemetry.hotspots, localization, equipment, equipmentId, model.version, demoFrameTime]);
  const textures = useMemo(() => {
    const sampleIds = new Set(projectionFrames.filter((frame) => frame.sample && frame.kind === "THERMAL" && frame.temperatureGrid).map((frame) => frame.bindingId));
    return [...layerData.textures, ...projectionFrames, ...editorFrames, ...simulation.thermalFrames.filter((frame) => !sampleIds.has(frame.bindingId))];
  }, [layerData.textures, projectionFrames, editorFrames, simulation.thermalFrames]);
  const sampledCameraId = roiCameraId(currentDraft);
  const activeCamera = activeVirtualCameraId === cameraOverview?.cameraId ? cameraOverview : null;
  const regionTargets = useMemo(() => {
    const targets = new Set();
    if (!editorMode && !simulation.active) {
      for (const roi of compatibleRois) {
        if (roi.equipmentId === equipmentId && hasRegionReadings(roi)) targets.add(roi);
      }
    }
    if (currentDraft && !geometryChanged && hasRegionReadings(currentDraft)) targets.add(currentDraft);
    return [...targets].map((roi) => ({ roi, point: roiToObservationPoint(roi) }));
  }, [editorMode, simulation.active, compatibleRois, equipmentId, currentDraft, geometryChanged]);
  useEffect(() => {
    if (!regionTargets.length) return;
    let timer, attempts = 0;
    const sample = () => {
      const samples = new Map();
      let pending = false;
      const hasGrid = textures.some((frame) => frame.temperatureGrid) || activeCamera?.temperature?.pixels;
      for (const { roi, point } of regionTargets) {
        if (!hasThermalAnalysis(roi) || !hasGrid) {
          samples.set(roi, null);
          continue;
        }
        const result = sampleRegionTemperature(point, activeCamera, viewerCamera.current);
        if (result === undefined && attempts < 15) pending = true;
        else samples.set(roi, result ?? null);
      }
      if (pending) {
        attempts++;
        timer = setTimeout(sample, 300);
        if (!samples.size) return;
      }
      setThermalSamples(samples);
    };
    timer = setTimeout(sample, 16);
    return () => clearTimeout(timer);
  }, [regionTargets, activeCamera, viewerCamera, textures]);
  const derived = useMemo(() => regionTargets.flatMap(({ roi, point }) => {
    const rows = regionReadings(point, thermalSamples.get(roi), sceneProps.sensors ?? EMPTY_SENSORS,
      equipment, telemetry.hotspots, model.version, telemetry.now);
    return rows.map((row) => ({ roi, row }));
  }), [regionTargets, thermalSamples, sceneProps.sensors, equipment, telemetry.hotspots, telemetry.now, model.version]);
  const savedReadings = useMemo(() => derived.filter(({ roi, row }) => compatibleRois.includes(roi)
    && (!backendProject || row.dataSource !== "SAMPLE")).map(({ row }) => row), [derived, compatibleRois, backendProject]);
  const readings = useMemo(() => mergeRegionReadings(receivedReadings, savedReadings, telemetry.now),
    [receivedReadings, savedReadings, telemetry.now]);
  const dashboardReadings = useMemo(() => mergeRegionReadings(receivedReadings,
    derived.filter(({ roi }) => roi === currentDraft).map(({ row }) => row), telemetry.now),
  [receivedReadings, derived, currentDraft, telemetry.now]);
  const reading = currentDraft ? getRoiReading(currentDraft, geometryChanged ? null : saved && !dirty ? readings.find((item) => item.roiId === currentDraft.id) : telemetry.demo && !telemetry.simulated ? { ...demoReading(currentDraft, telemetry.now), status: null } : previewReading, telemetry.now, sceneProps.sensors) : null;
  useEffect(() => {
    if (!onWorkspaceReadingsChange) return;
    const rows = simulation.active ? telemetry.readings : [...telemetry.readings, ...savedReadings];
    const signature = JSON.stringify(rows.map((row) => [row.equipmentId, row.roiId ?? row.observationPointId,
      row.revision, row.measurementId, row.metric, row.value, row.temperatureSummary?.min,
      row.temperatureSummary?.average, row.temperatureSummary?.max, row.measuredAt, row.quality, row.dataSource]));
    if (signature === publishedReadingSignature.current) return;
    publishedReadingSignature.current = signature;
    onWorkspaceReadingsChange(rows.length ? rows : EMPTY_READINGS);
  }, [simulation.active, telemetry.readings, savedReadings, onWorkspaceReadingsChange]);
  useEffect(() => () => onWorkspaceReadingsChange?.(EMPTY_READINGS), [onWorkspaceReadingsChange]);
  const statuses = useMemo(() => Object.fromEntries(monitoring.rois.map((roi) => {
    const status = isObservationRoi(roi) ? observationStatus(observationReadings(roiToObservationPoint(roi), sceneProps.sensors, compatibleRois.includes(roi) ? readings : [], telemetry.now)).level
      : getRoiReading(roi, compatibleRois.includes(roi) ? readings.find((reading) => reading.roiId === roi.id) : null, telemetry.now, sceneProps.sensors).status;
    return [roi.id, ROI_STATUSES[status] ? status : "NO_DATA"];
  })), [monitoring.rois, compatibleRois, readings, telemetry.now, sceneProps.sensors]);
  const cameraThermalReadouts = useMemo(() => projectionSensors.filter((sensor) => getSensorCapabilities(sensor).includes("THERMAL")
    && (sensor.textureProjection?.equipmentId ?? sensor.equipmentIds?.[0]) === equipmentId)
    .map((sensor, index) => {
      const connection = connectionFor(sensor, "THERMAL");
      const frame = sensor.textureProjection?.kind === "THERMAL" ? sensorProjectionFrame(sensor, textures, telemetry.now, telemetry.demo) : null;
      return { id: sensor.id, name: sensor.name?.trim() || `열화상 카메라 ${index + 1}`,
        identifier: connection.serialNumber || connection.serverSensorId || sensor.id,
        projectionEnabled: sensor.textureProjection?.enabled && sensor.textureProjection.kind === "THERMAL",
        connectionStatus: frame ? frame.sample ? "표시 가능" : "수신 중" : connection.serverSensorId ? "수신 대기" : "연결 대기",
        measuredAt: frame?.measuredAt ?? frame?.loadedAt ?? null,
        imageUrl: frame?.dataSource === "SERVER" && !frame.temperatureGrid ? frame.url : null,
        thermalError: frame?.thermalError,
        summary: thermalFrameSummary(frame?.temperatureGrid), grid: frame?.temperatureGrid ?? null, history: thermalFrameHistory(frame) };
    }),
  [projectionSensors, textures, telemetry.now, telemetry.demo, equipmentId]);
  const simulationFrameFresh = simulation.active && simulation.snapshot?.grid && isFreshMeasurement({
    measuredAt: simulation.pulse.measuredAt, staleAfterMs: 60000, quality: "GOOD",
  }, telemetry.now);
  const thermalReadouts = useMemo(() => simulationFrameFresh && !cameraThermalReadouts.length
    ? [{ id: "simulation", name: "열화상 데이터", identifier: "—", connectionStatus: "표시 가능", measuredAt: simulation.pulse.measuredAt,
      summary: thermalFrameSummary(simulation.snapshot.grid), grid: simulation.snapshot.grid }]
    : cameraThermalReadouts, [simulationFrameFresh, cameraThermalReadouts, simulation.pulse.measuredAt, simulation.snapshot]);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setThermalHistory((current) => {
        let next = current;
        for (const item of thermalReadouts) {
          const timestamp = Date.parse(item.measuredAt);
          const received = [...(item.history ?? []), ...(item.summary && Number.isFinite(timestamp) ? [{ timestamp, ...item.summary }] : [])];
          if (!received.length) continue;
          const merged = [...new Map([...(current[item.id] ?? []), ...received].map((row) => [row.timestamp, row])).values()]
            .sort((a, b) => a.timestamp - b.timestamp).slice(-60);
          if (JSON.stringify(current[item.id] ?? []) === JSON.stringify(merged)) continue;
          if (next === current) next = { ...current };
          next[item.id] = merged;
        }
        return next;
      });
    });
    return () => { active = false; };
  }, [thermalReadouts]);
  const thermalFocusIds = JSON.stringify(projectionSensors.filter((sensor) => sensor.textureProjection?.enabled
    && sensor.textureProjection.kind === "THERMAL"
    && (sensor.textureProjection.equipmentId ?? sensor.equipmentIds?.[0]) === equipmentId).map((sensor) => sensor.id));
  const availability = Object.fromEntries(["VISION", "THERMAL"].map((kind) => [kind,
    (kind === "THERMAL" && simulationFrameFresh)
    || textures.some((item) => item.kind === kind && item.mapping === "UV" && item.equipmentId === equipmentId && item.modelVersion === model.version && mediaUrl(item.url, telemetry.demo) && isFreshFrame(item, telemetry.now))
    || (projectionSensors ?? []).some((sensor) => sensor.textureProjection?.enabled && (sensor.textureProjection.kind ?? "VISION") === kind
      && (sensor.textureProjection.equipmentId ?? sensor.equipmentIds?.[0]) === equipmentId
      && sensorProjectionFrame(sensor, textures, telemetry.now, telemetry.demo)),
  ]));
  const mode = activeVirtualCameraId
    ? virtualCameraThermal ? "THERMAL" : "MODEL"
    : thermalActive ? "THERMAL" : "MODEL";
  const cameraImageVersion = useMemo(() => JSON.stringify(projectionSensors.filter((sensor) => sensor.textureProjection?.enabled
    && (sensor.textureProjection.equipmentId ?? sensor.equipmentIds?.[0]) === equipmentId).map((sensor) => {
    const frame = sensorProjectionFrame(sensor, textures, telemetry.now, telemetry.demo);
    return [sensor.id, frame?.measuredAt ?? frame?.loadedAt ?? null, frame?.frameIdentifier ?? frame?.[snapshotUrl] ?? frame?.url ?? null];
  })), [projectionSensors, textures, telemetry.now, telemetry.demo, equipmentId]);
  const [displayedImageVersion, setDisplayedImageVersion] = useState(cameraImageVersion);
  const imageRefreshRef = useRef({ latest: cameraImageVersion, lastPublished: 0, timer: null });
  useEffect(() => {
    const refresh = imageRefreshRef.current;
    refresh.latest = cameraImageVersion;
    if (!activeVirtualCameraId) {
      if (refresh.timer !== null) clearTimeout(refresh.timer);
      refresh.timer = null;
      return;
    }
    if (cameraImageVersion === displayedImageVersion) return;
    if (refresh.timer !== null) return;
    refresh.timer = setTimeout(() => {
      refresh.timer = null;
      refresh.lastPublished = Date.now();
      setDisplayedImageVersion(refresh.latest);
    }, Math.max(0, 5000 - (Date.now() - refresh.lastPublished)));
  }, [activeVirtualCameraId, cameraImageVersion, displayedImageVersion]);
  useEffect(() => () => { if (imageRefreshRef.current.timer !== null) clearTimeout(imageRefreshRef.current.timer); }, []);
  useEffect(() => {
    if (!thermalActive) { thermalFocused.current = false; return; }
    if (thermalFocused.current || thermalFocusIds === "[]") return;
    let attempts = 0, timer;
    const focus = () => {
      if (viewerCamera.current?.focusThermal(JSON.parse(thermalFocusIds), equipmentId)) { thermalFocused.current = true; return; }
      if (++attempts < 12) timer = setTimeout(focus, 300);
    };
    timer = setTimeout(focus, 0);
    return () => clearTimeout(timer);
  }, [thermalActive, thermalFocusIds, equipmentId, viewerCamera]);
  useEffect(() => {
    if (!audioOpen || !audioRoiId) return undefined;
    const roi = audioRois.find((item) => item.id === audioRoiId);
    if (!roi) return undefined;
    const point = roiToObservationPoint(roi);
    let attempts = 0, timer;
    const focus = () => {
      if (viewerCamera.current?.focusObservation(point)) return;
      if (++attempts < 40) timer = setTimeout(focus, 300);
    };
    timer = setTimeout(focus, 0);
    return () => clearTimeout(timer);
  }, [audioOpen, audioRoiId, audioRois, viewerCamera]);
  const alarmFeed = projectAlarms && (backendProject || projectAlarms.alarms.length) ? {
    ...projectAlarms,
    alarms: [...projectAlarms.alarms, ...telemetry.alarms],
    acknowledge: (alarm) => alarm.dataSource === "SERVER" ? projectAlarms.acknowledge(alarm)
      : alarm.dataSource === "ROI_JUDGEMENT" ? Promise.resolve() : telemetry.acknowledge(alarm),
    status: telemetry.simulated && !projectAlarms.alarms.length ? telemetry.status : projectAlarms.status,
  } : telemetry;
  const alarmReadKey = JSON.stringify(["viewer-read-alarms", projectId, equipmentId, telemetry.simulated ? "simulation" : telemetry.demo ? "demo" : "live"]);
  const spherePoint = currentDraft && isObservationRoi(currentDraft) ? roiToObservationPoint(currentDraft) : null;
  const currentRadius = spherePoint?.radius ?? radius;
  function resizeRoi(amount) {
    const next = clampRoiRadius(currentRadius + amount);
    if (spherePoint) setDraft((current) => ({ ...current, surface: { ...current.surface, radius: next } }));
    else setRadius(next);
  }

  useEffect(() => {
    if (!sensorsEnabled || editorMode || !currentDraft || !dirty || !shared || telemetry.demo || geometryChanged) return;
    const controller = new AbortController();
    let timer;
    const query = async () => {
      try { const result = await queryPreview(currentDraft, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]), equipment); if (!controller.signal.aborted) setPreview({ signature: JSON.stringify(currentDraft), reading: result }); }
      catch (issue) { if (!controller.signal.aborted) { setPreview(null); setError(issue.message); } }
      if (!controller.signal.aborted) timer = setTimeout(query, 3000);
    };
    void query();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [sensorsEnabled, currentDraft, dirty, shared, queryPreview, telemetry.demo, geometryChanged, equipment, editorMode]);

  // Apply external tree selection without remounting the Three.js scene.
  if (initialRoi !== previousInitialRoi) {
    setPreviousInitialRoi(initialRoi);
    setDraft(initialRoi);
    setActiveVirtualCameraId(roiCameraId(initialRoi) ?? null);
    setEditing(false);
    setPreview(null); setError(""); setNotice("");
    setDrawingFor(null); setPickingFor(null);
    if (initialRoi) setFocusVersion((value) => value + 1);
  }

  function replaceDraft(next) {
    if (busy) return false;
    if (dirty && !window.confirm("저장하지 않은 관심 영역 설정을 버리시겠습니까?")) return false;
    setDraft(next); if (next && simulation.active) simulation.setSelectedRoiId(next.id);
    setEditing(false); setPreview(null); setError(""); setNotice(""); setDrawingFor(null);
    return true;
  }
  function cancelEditing() {
    if (busy || (dirty && !window.confirm("저장하지 않은 관심 영역 설정을 버리시겠습니까?"))) return false;
    setDraft(saved ? structuredClone(saved) : null); setEditing(false);
    setPreview(null); setError(""); setNotice(""); setDrawingFor(null);
    return true;
  }
  async function persist(event) {
    event.preventDefault();
    if (busy || captureBusy) return;
    setBusy(true); setError("");
    try {
      if (geometryChanged) throw new Error("설비 모델이 변경되었습니다. 관심 영역을 다시 지정하세요.");
      let point = isObservationRoi(currentDraft) ? resolveImageObservation(roiToObservationPoint(currentDraft),equipment,sceneProps.sensors ?? []) : null;
      const needsMapping = hasGeneralTemperatureRule(point) && !simulation.active && point.virtualCameraRegion;
      let mapping;
      if (needsMapping) {
        const sources = activeCamera?.temperature?.pixels ? sampleRegionTemperature(point, activeCamera)?.sources : undefined;
        mapping = prepareGeneralThermalMapping(point, viewerCamera.current, activeVirtualCameraId, sources);
        if (mapping.binding) point = { ...point, thermalBinding: mapping.binding };
      }
      const imageIssue = point && imageObservationIssue(point,equipment,sceneProps.sensors ?? []);
      if (imageIssue) throw new Error(imageIssue);
      const thermalIssue = point && thermalObservationIssue(point, equipment, sceneProps.sensors ?? []);
      if (thermalIssue) throw new Error(thermalIssue);
      const profileIssue = point?.measurements.map(observationProfileIssue).find(Boolean);
      if (profileIssue) throw new Error(profileIssue);
      const result = await monitoring.save(point ? observationPointToRoi(point) : currentDraft, equipment);
      setDraft(result); setEditing(false); setPreview(null);
      setNotice(mapping && backendProject
        ? <>{editorMode ? "규칙을 현재 구성에 반영했습니다." : "규칙을 서버 프로젝트에 저장했습니다."}
          <br />{hasThermalMask(result.thermalBinding)
            ? editorMode ? "열화상 픽셀 영역 반영" : "열화상 픽셀 영역 저장 · 서버 판독 확인 대기"
            : hasThermalMask(mapping.binding) ? "저장된 열화상 매핑 확인 필요" : mapping.message}</>
        : !editorMode && backendProject
        ? "관심 영역 구성을 서버 프로젝트에 저장했습니다. 판독 설정 저장과 자동 활성화는 별도 확인이 필요합니다."
        : "관심 영역을 현재 구성에 반영했습니다.");
    } catch (issue) { setError(issue.message); }
    finally { setBusy(false); }
  }
  async function remove() {
    if (!window.confirm(`‘${saved.name}’ 관심 영역을 삭제하시겠습니까?`)) return;
    setBusy(true); setError("");
    try { await monitoring.remove(saved); setDraft(null); setEditing(false); setNotice("관심 영역을 삭제했습니다."); }
    catch (issue) { setError(issue.message); }
    finally { setBusy(false); }
  }
  function changeVirtualCamera(id) {
    if (busy || (editing && dirty && !cancelEditing())) return;
    if (id && panel === "ROI") { if (onPanelChange) onPanelChange(null); else setLocalPanel(null); }
    const refresh = imageRefreshRef.current;
    if (refresh.timer !== null) clearTimeout(refresh.timer);
    refresh.timer = null; refresh.latest = cameraImageVersion; refresh.lastPublished = Date.now();
    setDisplayedImageVersion(cameraImageVersion);
    setActiveVirtualCameraId(id);
    setDraft(null);
  }
  function openRoi(id) {
    const selected = rois.find((roi) => roi.id === id && roi.equipmentId === equipmentId);
    if (!selected || !replaceDraft(structuredClone(selected))) return;
    const cameraId = roiCameraId(selected);
    if (cameraId && isObservationRoi(selected) && virtualCameras.some((camera) => camera.id === cameraId)) {
      setActiveVirtualCameraId(cameraId);
      if (panel === "ROI") {
        if (onPanelChange) onPanelChange(null); else setLocalPanel(null);
      }
    } else {
      setActiveVirtualCameraId(null);
      selectPanel("ROI");
    }
  }
  function selectCameraRoi(id) {
    if (!id) { replaceDraft(null); return; }
    const selected = rois.find((roi) => roi.id === id);
    if (selected && currentDraft?.id !== id) replaceDraft(selected);
  }
  function addCameraRoi(position, changes) {
    if (busy || !equipment) return null;
    if (dirty && !window.confirm("저장하지 않은 관심 영역 설정을 버리고 새 영역을 추가하시겠습니까?")) {
      throw new Error("기존 영역의 설정을 저장하거나 취소한 뒤 다시 추가하세요.");
    }
    const point = normalizeObservationPoint({ name: "새 관심 영역", equipmentId, localPosition: { x: position.x, y: position.y, z: position.z },
      ...changes, model });
    const resolved = resolveImageObservation(point, equipment, projectionSensors);
    const issue = imageObservationIssue(resolved, equipment, projectionSensors);
    if (issue) throw new Error(issue);
    setDraft(observationPointToRoi(resolved)); setEditing(true); setError("");
    setNotice("이름과 경보 기준을 확인한 뒤 저장하세요.");
    return point.id;
  }
  async function captureReference(measurementId, stateCode = null) {
    const point = currentDraft && roiToObservationPoint(currentDraft);
    const sensor = projectionSensors.find((entry) => entry.id === point?.imageBinding?.sensorId);
    if (!sensor) { setError("관심 영역에 연결된 비전 카메라를 확인하세요."); return; }
    setCaptureBusy(true); setError("");
    try {
      const frame = sensorProjectionFrame(sensor, textures, telemetry.now, telemetry.demo);
      if (!frame?.url) throw new Error("현재 표시 중인 카메라 영상을 먼저 불러오세요.");
      const image = await captureObservationImage(sensor, frame, { live: !editorMode });
      const referenceFrame = stateCode
        ? await cropObservationImageToRoi(image, point.imageBinding.sourceRect, point.imageBinding.sourceQuad)
        : { ...image, sourceRect: point.imageBinding.sourceRect,
          sourceQuad: point.imageBinding.sourceQuad ?? null, coordinateOrigin: "TOP_LEFT" };
      setDraft((current) => {
        const next = roiToObservationPoint(current);
        next.measurements = next.measurements.map((item) => item.id === measurementId
          ? { ...item, analysisConfig: { schemaVersion: 1, ...item.analysisConfig,
            ...(stateCode ? { states: {
              POWER_ON: { level: "NORMAL", ...item.analysisConfig?.states?.POWER_ON },
              POWER_OFF: { level: "NORMAL", ...item.analysisConfig?.states?.POWER_OFF },
              [stateCode]: { level: "NORMAL", ...item.analysisConfig?.states?.[stateCode], referenceFrame },
            } } : { referenceFrame }) } } : item);
        return observationPointToRoi(next);
      });
      setNotice("현재 카메라 영상을 기준 사진으로 저장했습니다. 관심 영역 저장을 눌러 확정하세요.");
    } catch (issue) { setError(issue.message); }
    finally { setCaptureBusy(false); }
  }
  function editCurrentRoi() {
    if (!currentDraft) return;
    setDraft(structuredClone(currentDraft)); setEditing(true); setNotice(""); setError("");
  }
  const roiDetailContent = <>
    {(error || monitoring.error) && currentDraft && <p className={styles.error} role="alert">{error || monitoring.error}</p>}
    {notice && <p role="status" className={styles.hint}>{notice}</p>}
    {currentDraft && !editing && <RoiDashboard roi={currentDraft} sensors={sceneProps.sensors} readings={dashboardReadings} now={telemetry.now} connection={telemetry.status} demo={telemetry.demo} geometryChanged={geometryChanged} equipment={equipment} projectId={projectId} model={model}
      compact={Boolean(activeVirtualCameraId && sampledCameraId === activeVirtualCameraId)}
      onEdit={editCurrentRoi} />}
    {currentDraft && editing && <form onSubmit={persist} className={styles.form} aria-label="관심 영역 설정">
      {geometryChanged && <p role="alert" className={styles.error}>설비 모델이 변경되었습니다. 관심 영역을 다시 지정하세요.</p>}
      <div className={styles.draftHeading}><strong>{saved ? `${currentDraft.name} 설정` : "새 관심 영역 설정"}</strong><button type="button" disabled={busy} onClick={cancelEditing}>취소</button></div>
      {spherePoint ? <>
        {!spherePoint.virtualCameraRegion && <ObservationReadout point={spherePoint} sensors={sceneProps.sensors} readings={dirty || geometryChanged ? [] : readings} now={telemetry.now} />}
        <fieldset disabled={busy || drawing || captureBusy} className={styles.fields}><ObservationRoiFields equipment={equipment} compact allowPositionEdit virtualCameraOnly={Boolean(spherePoint.virtualCameraRegion)} selectedPoint={spherePoint} sensors={(sceneProps.sensors ?? []).filter((sensor) => sensor.equipmentIds?.includes(equipmentId))}
          onCaptureReference={captureReference} captureBusy={captureBusy}
          onPlace={(configuration) => { setCreation({ ...configuration, placementId: crypto.randomUUID() }); setDrawingFor(equipmentId); }}
          onChange={(_id, changes) => setDraft((current) => observationPointToRoi(resolveImageObservation({ ...roiToObservationPoint(current), ...changes }, equipment, sceneProps.sensors ?? [])))} /></fieldset>
      </> : <>
        <dl className={styles.readings}>{ROI_METRICS.filter((metric) => currentDraft.displayMetrics.includes(metric.id)).map((metric) => <div key={metric.id}><dt>{metric.label}</dt><dd>{reading.values[metric.id] === null ? "—" : `${reading.values[metric.id].toFixed(1)} ${metric.id === ULTRASOUND ? reading.ultrasoundUnit : metric.unit}`}</dd></div>)}</dl>
        <small className={styles.hint}>{reading.measuredAt ? `측정 ${new Date(reading.measuredAt).toLocaleTimeString("ko-KR")}` : "이 영역에 대응하는 센서 데이터를 기다리고 있습니다."}</small>
        <fieldset disabled={busy} className={styles.fields}><RoiFields draft={currentDraft} setDraft={setDraft} equipment={equipment} sensors={sceneProps.sensors} /></fieldset>
      </>}
      {backendProject && !simulation.active && spherePoint?.virtualCameraRegion && hasGeneralTemperatureRule(spherePoint)
        && !hasThermalMask(spherePoint.thermalBinding) && <small className={styles.hint}>서버 감시 · 저장 시 현재 영상으로 열화상 매핑을 다시 시도합니다.</small>}
      <div className={styles.actions}><button type="submit" disabled={busy || captureBusy}>{busy && !activeVirtualCameraId ? "저장 중…" : "관심 영역 저장"}</button>
        {saved && <button type="button" disabled={busy || captureBusy} onClick={remove}>관심 영역 삭제</button>}</div>
    </form>}
    {drawing && error && <p role="alert" className={styles.error}>{error}</p>}
  </>;
  return <section className={styles.workspace} aria-label="설비 관심 영역">
    <EquipmentObservationScene {...sceneProps} cameraController={viewerCamera} focusEquipmentId={equipmentId} sensors={projectionSensors} observationPoints={displayPoints} pointOptions={sceneProps.pointOptions ?? {
      selectedId: audioOpen ? audioRoiId : currentDraft?.id,
      editing:drawing, placing:drawing, textureKind:creation?.textureKind, placementId:creation?.placementId,
      placementLabel:creation?.textureKind ? `${creation.textureKind === "VISION" ? "카메라" : "열화상"} 영상에서 관심 영역을 지정하세요. 촬영한 카메라가 자동으로 연결됩니다.` : "설비 위에서 관측할 위치를 선택하세요.",
      onAdd:(id,localPosition,targetNormal,imageBinding,thermalBinding)=>{
        const point = normalizeObservationPoint({ ...(creation?.pointId ? roiToObservationPoint(currentDraft) : { name:"새 관심 영역" }),
          geometryType:creation?.geometryType, measurements:bindObservationMeasurements(creation?.measurements, { imageBinding, thermalBinding }),
          equipmentId:id, localPosition, targetNormal, imageBinding: imageBinding ?? null, imageAnalysis: null, thermalBinding: thermalBinding ?? null, model });
        setDraft(observationPointToRoi(resolveImageObservation(point,equipment,projectionSensors))); setEditing(true); setError("");
        setNotice("영역을 지정했습니다. 이름과 경보 기준을 확인한 뒤 저장하세요.");
      },
      onPlaced:()=>{ setDrawingFor(null); setCreation(null); },
      onSelect: audioOpen ? undefined : openRoi,
    }}
      monitoringOptions={{ equipmentId, equipment, model, mode: editorMode ? undefined : drawing && creation?.textureKind === "THERMAL" ? "THERMAL" : mode, continuousVision: !editorMode, opacity, point: audioOpen ? point : null, highlightRoiId: audioOpen ? audioRoiId : null, hiddenThermalSensorIds: hiddenThermalCameraIds, ...layerData, readings, textures, demo: telemetry.demo, now: telemetry.now, onLayerError: setLayerError }} roiOptions={{ equipmentId, rois: [], statuses, selectedId: audioOpen ? audioRoiId : currentDraft?.id, drawing:false, radius, pointPicking: picking, focusVersion,
      onPoint: (selection) => { setPointSelection({ ...selection, equipmentId, modelVersion: model.version }); setError(""); },
      onError: setError, onCancel: () => { setDrawingFor(null); setPickingFor(null); },
    }} />
    {developerTools && <ViewerSimulationPanel simulation={simulation} />}
    {!editorMode && equipment && <VirtualCameraViewport equipment={equipment} cameras={virtualCameras} roiSaving={busy}
      cameraController={viewerCamera} activeId={activeVirtualCameraId} onActiveChange={changeVirtualCamera} points={displayPoints} sensors={projectionSensors} onAdd={addCameraRoi}
      selectedRoiId={currentDraft?.id} roiStatuses={statuses} onRoiSelect={selectCameraRoi} onEditSelectedRoi={editCurrentRoi} roiDetails={roiDetailContent}
      roiLoading={Boolean(currentDraft && !editing && !geometryChanged && hasThermalAnalysis(currentDraft) && !thermalSamples.has(currentDraft))} roiEditing={editing}
      onViewReady={setCameraOverview}
      thermalAvailable={Boolean(availability.THERMAL)} thermalEnabled={virtualCameraThermal}
      onThermalChange={setVirtualCameraThermal} imageVersion={displayedImageVersion} />}
    {!editorMode && <ViewerOverlaySlot name="tools"><MonitoringQuickTools key={alarmReadKey} readKey={alarmReadKey}
      panel={panel} alarmOpen={alarmOpen} alarms={alarmFeed.alarms} disabled={busy}
      onAlarmChange={onAlarmChange} onPanelChange={selectPanel} /></ViewerOverlaySlot>}
    {!editorMode && alarmOpen && <ViewerOverlaySlot name="panel">
      <aside className={`${styles.panel} ${styles.dataPanel} ${styles.viewerPanel}`} data-section="ALARMS" aria-label="경고 이벤트" data-camera-safe-ui="right">
        <MonitoringDataPanel section="ALARMS" equipment={equipment} equipmentId={equipmentId} projectId={projectId}
          telemetry={alarmFeed} rois={audioRois} onAlarmConfirmed={openRoi} onClose={() => onAlarmChange(false)} />
      </aside>
    </ViewerOverlaySlot>}
    {dataOpen && <ViewerOverlaySlot name="panel"><aside className={`${styles.panel} ${styles.dataPanel} ${sharedPanelLayout ? styles.viewerPanel : ""}`} data-section={panel} aria-label={{ AUDIO: "소리 듣기", THERMAL: "열화상" }[panel]} data-camera-safe-ui="right"><MonitoringDataPanel section={panel} equipment={equipment}
      localization={localization} representation={representation} onLocationScopeChange={setLocationScope} key={`${equipmentId}:${panel}`} projectId={projectId} equipmentId={equipmentId} telemetry={telemetry} opacity={opacity} setOpacity={setOpacity} point={point} picking={picking} setPicking={(active) => { setPickingFor(active ? equipmentId : null); setDrawingFor(null); setError(""); }} layerError={layerError || error} model={model} sensorView={Boolean(sceneProps.sensorViewId)} availability={availability} thermalReadouts={thermalReadouts} thermalHistory={thermalHistory} hiddenThermalCameraIds={hiddenThermalCameraIds} onThermalCameraVisibilityChange={(id, visible) => setHiddenThermalCameraIds((current) => visible ? current.filter((value) => value !== id) : [...new Set([...current, id])])} rois={audioRois} readings={readings} sensors={projectionSensors} onSimulationTargetChange={simulation.active ? simulation.setSelectedRoiId : undefined} onRoiSelect={setAudioRoiId} onClose={() => selectPanel(null)} /></aside></ViewerOverlaySlot>}
    {picking && <InteractionGuide message="소리를 들을 모델 표면을 클릭하세요. Esc로 취소합니다." />}
    {open && <ViewerOverlaySlot name="panel"><aside className={`${styles.panel} ${sharedPanelLayout ? styles.viewerPanel : ""}`} aria-label="관심 영역 조회 및 설정" data-camera-safe-ui="right">
      <header className={styles.panelHeader}>
        <strong>관심 영역</strong>
        <div className={styles.panelHeaderActions}>
          {!currentDraft && <button type="button" disabled={!equipmentId || busy || Boolean(sceneProps.sensorViewId)} aria-pressed={drawing} onClick={() => {
            if (drawing || creation) { setDrawingFor(null); setCreation(null); return; }
            if (dirty && !window.confirm("저장하지 않은 관심 영역 설정을 버리고 새 영역을 지정하시겠습니까?")) return;
            setDraft(null); setCreation({}); setNotice(""); setError("");
          }}>{drawing || creation ? "영역 지정 취소" : "새 영역 지정"}</button>}
          {currentDraft && !drawing && <button type="button" disabled={busy} onClick={() => replaceDraft(null)}>목록으로 돌아가기</button>}
          <ViewerPanelCloseButton panel="관심 영역" disabled={busy} onClose={() => selectPanel(null)} />
        </div>
      </header>
      {!equipmentId && <p>설비를 선택하면 관심 영역을 만들 수 있습니다.</p>}
      {editing && spherePoint?.geometryType === "SPHERE" && <div className={styles.radiusControl} role="group" aria-label="입체 관측 범위 크기">
        <span>반경 <strong>{currentRadius.toFixed(2)} m</strong></span>
        <button type="button" aria-label="관측 범위 줄이기" disabled={busy || currentRadius <= .01} onClick={() => resizeRoi(-.05)}>−</button>
        <button type="button" aria-label="관측 범위 늘리기" disabled={busy || currentRadius >= 100} onClick={() => resizeRoi(.05)}>+</button>
      </div>}
      {drawing && <p className={styles.hint}>표면을 클릭하세요. Esc로 취소합니다.</p>}
      {!drawing && !currentDraft && <>
      {creation && equipment && <ObservationCreationFields key={equipmentId} equipment={equipment} sensors={projectionSensors ?? []} onPlace={(configuration)=>{setCreation({ ...configuration, placementId: crypto.randomUUID() });setDrawingFor(equipmentId);}} />}
      <div className={styles.list}>{scoped.map((roi) => <button type="button" key={roi.id} disabled={busy} aria-pressed={currentDraft?.id === roi.id} data-status={statuses[roi.id]} onClick={() => { if (replaceDraft(structuredClone(roi))) setFocusVersion((value) => value + 1); }}>
        <span>{roi.name}</span><small>{ROI_STATUSES[statuses[roi.id]].label}</small>
      </button>)}</div>
      {!scoped.length && !monitoring.loading && <p className={styles.hint}>저장된 관심 영역이 없습니다.</p>}
      {monitoring.loading && <p role="status">관심 영역 불러오는 중…</p>}
      {(error || monitoring.error) && <p className={styles.error} role="alert">{error || monitoring.error}</p>}
      {monitoring.error && <button type="button" onClick={monitoring.refresh}>목록 새로고침</button>}
      </>}
      {roiDetailContent}
    </aside></ViewerOverlaySlot>}
  </section>;
}

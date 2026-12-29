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
import { viewerUltrasonicHotspots } from "../model/ultrasonicDirection.js";
import { sensorProjectionFrame } from "../model/sensorProjection.js";
import { isFreshFrame } from "../model/sensorFrameClock.js";
import { cameraRegionTemperature, temperatureSummary } from "../model/thermalFrame.js";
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
import { bindObservationMeasurements, thermalObservationIssue } from "../model/observationSource.js";
import { observationContainsPosition } from "../model/observationGeometry.js";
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

const hasThermalAnalysis = (roi) => isGeneralAudioRoi(roi) || (isObservationRoi(roi)
  && roi.measurements?.some((measurement) => measurement.metric === "TEMPERATURE"));

function RoiFields({ draft, setDraft }) {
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
      {draft.rules.map((rule, index) => <fieldset key={index} className={styles.rule}><legend>조건 {index + 1}</legend>
        <label>측정 항목<select value={rule.metric} onChange={(event) => updateRule(index, { metric: event.target.value })}>{ROI_METRICS.map((metric) => <option key={metric.id} value={metric.id}>{metric.label} ({metric.unit})</option>)}</select></label>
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

export default function MonitoringRoiWorkspace({ projectId: providedId, projectAlarms, activePanel, onPanelChange, onSimulationReadingsChange, sharedPanelLayout = false, editorMode = false, initialRoi = null, ...sceneProps }) {
  const [projectId] = useState(() => providedId || readProjects().activeId);
  const monitoring = useRoiMonitoring(projectId, { live: !editorMode });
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
  const liveTelemetry = useEquipmentTelemetry(projectId, equipmentId, compatibleRois, editorMode || simulation.active || backendProject);
  const telemetry = simulation.telemetry ?? liveTelemetry;
  useEffect(() => {
    onSimulationReadingsChange?.(simulation.active ? telemetry.readings : EMPTY_READINGS);
  }, [simulation.active, telemetry.readings, onSimulationReadingsChange]);
  useEffect(() => () => onSimulationReadingsChange?.(EMPTY_READINGS), [onSimulationReadingsChange]);
  const projectionFrames = useSensorProjectionFrames(projectionSensors, editorMode, { live: !simulation.active });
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
  const [thermalRoiSample, setThermalRoiSample] = useState(null);
  const panel = activePanel === undefined ? localPanel : activePanel;
  const open = panel === "ROI", audioOpen = panel === "AUDIO";
  const dataOpen = ["AUDIO", "THERMAL", "ALARMS"].includes(panel);
  function selectPanel(next) {
    if (busy || (panel === "ROI" && next !== "ROI" && editing && !cancelEditing())) return false;
    if (onPanelChange) onPanelChange(next); else setLocalPanel(next);
    setDrawingFor(null);
    setPickingFor(null);
    if (next === "AUDIO" && panel !== "AUDIO") { setAudioRoiId(""); setPointSelection(null); setActiveVirtualCameraId(null); }
    if (panel === "THERMAL" && next === null) setThermalFor(null);
    return true;
  }
  const [thermalFor, setThermalFor] = useState(null);
  const thermalActive = Boolean(equipmentId && thermalFor === equipmentId);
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
  const liveSnapshot = backendProject && !editorMode && !simulation.active && ["CONNECTED", "RECONNECTING"].includes(ultrasonic?.status)
    ? ultrasonic.snapshot : null;
  const liveHotspots = useMemo(() => liveSnapshot
    ? viewerUltrasonicHotspots(liveSnapshot, equipment, sceneProps.sensors ?? EMPTY_SENSORS, model.version, telemetry.now)
    : null, [liveSnapshot, equipment, sceneProps.sensors, model.version, telemetry.now]);
  const baseReadings = telemetry.status === "DISCONNECTED" ? monitoring.readings : telemetry.readings;
  const liveReadings = !simulation.active && ultrasonic?.status === "CONNECTED" ? ultrasonic.snapshot?.measurements : null;
  const readings = useMemo(() => liveReadings?.length ? [...baseReadings, ...liveReadings] : baseReadings,
    [liveReadings, baseReadings]);
  const statuses = useMemo(() => Object.fromEntries(monitoring.rois.map((roi) => {
    const status = isObservationRoi(roi) ? observationStatus(observationReadings(roiToObservationPoint(roi), sceneProps.sensors, compatibleRois.includes(roi) ? readings : [], telemetry.now)).level
      : getRoiReading(roi, compatibleRois.includes(roi) ? readings.find((reading) => reading.roiId === roi.id) : null, telemetry.now).status;
    return [roi.id, ROI_STATUSES[status] ? status : "NO_DATA"];
  })), [monitoring.rois, compatibleRois, readings, telemetry.now, sceneProps.sensors]);
  const previewReading = preview?.signature === JSON.stringify(currentDraft) ? preview.reading : null;
  const reading = currentDraft ? getRoiReading(currentDraft, geometryChanged ? null : saved && !dirty ? readings.find((item) => item.roiId === currentDraft.id) : telemetry.demo && !telemetry.simulated ? { ...demoReading(currentDraft, telemetry.now), status: null } : previewReading, telemetry.now) : null;
  const demoFrameTime = Math.floor(telemetry.now / 5000) * 5000;
  const layerData = useMemo(() => {
    if (telemetry.simulated) return { textures: [], hotspots: telemetry.hotspots };
    if (!telemetry.demo || !equipment) return { textures: telemetry.textures, hotspots: liveHotspots ?? telemetry.hotspots };
    const bases = ["PROXY", "ACTUAL"].map((representation) => ({ equipmentId, modelVersion: model.version, representation, measuredAt: new Date(demoFrameTime).toISOString(), quality: "GOOD", staleAfterMs: 15000 }));
    return { textures: bases.flatMap((base) => ["VISION", "THERMAL"].map((kind) => ({ ...base, kind, mapping: "UV", url: demoFrame(kind) }))),
      hotspots: telemetry.hotspots };
  }, [telemetry.demo, telemetry.simulated, telemetry.textures, telemetry.hotspots, liveHotspots, equipment, equipmentId, model.version, demoFrameTime]);
  const textures = useMemo(() => {
    const sampleIds = new Set(projectionFrames.filter((frame) => frame.sample && frame.kind === "THERMAL" && frame.temperatureGrid).map((frame) => frame.bindingId));
    return [...layerData.textures, ...projectionFrames, ...editorFrames, ...simulation.thermalFrames.filter((frame) => !sampleIds.has(frame.bindingId))];
  }, [layerData.textures, projectionFrames, editorFrames, simulation.thermalFrames]);
  const sampledCameraId = roiCameraId(currentDraft);
  const cameraSample = sampledCameraId ? cameraOverview : null;
  const directSampleTextures = sampledCameraId ? null : textures;
  useEffect(() => {
    if (!currentDraft || geometryChanged || !hasThermalAnalysis(currentDraft)) return undefined;
    const point = roiToObservationPoint(currentDraft);
    const cameraId = point.virtualCameraRegion?.cameraId;
    if (cameraId && cameraSample?.cameraId !== cameraId) return undefined;
    let attempts = 0, timer, active = true;
    const sample = () => {
      if (!active) return;
      let result;
      if (cameraId) {
        result = cameraRegionTemperature(cameraSample.temperature?.pixels, point.virtualCameraRegion.rect, point.thermalBinding?.sensorId);
      } else {
        result = viewerCamera.current?.temperatureForObservation(point);
        if (result === undefined && attempts++ < 15) { timer = setTimeout(sample, 300); return; }
      }
      setThermalRoiSample(result ? { roiId: point.id, revision: point.revision, ...result } : null);
    };
    timer = setTimeout(sample, cameraId ? 16 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [currentDraft, geometryChanged, directSampleTextures, viewerCamera, cameraSample]);
  const dashboardReadings = useMemo(() => {
    if (!currentDraft || geometryChanged || !hasThermalAnalysis(currentDraft)) return readings;
    const point = roiToObservationPoint(currentDraft);
    const measurement = point.measurements.find((item) => item.metric === "GENERAL")
      ?? point.measurements.find((item) => item.metric === "TEMPERATURE");
    const thermalSensor = sceneProps.sensors?.find((sensor) => sensor.id === point.thermalBinding?.sensorId);
    if (measurement.metric === "TEMPERATURE" && (!thermalSensor || thermalObservationIssue(point, equipment, sceneProps.sensors))) return readings;
    const matches = (metric) => readings.some((item) => item.equipmentId === equipmentId
      && (item.roiId === point.id || item.observationPointId === point.id)
      && item.revision === (point.revision ?? 0) && item.measurementId === measurement.id
      && item.metric === metric && isFreshMeasurement(item, telemetry.now));
    const derived = [];
    const sampledTemperature = thermalRoiSample?.roiId === point.id && thermalRoiSample.revision === point.revision && thermalRoiSample.summary;
    if (sampledTemperature) {
      const measuredAt = thermalRoiSample.sample ? new Date(telemetry.now).toISOString() : thermalRoiSample.measuredAt;
      derived.push({ equipmentId, roiId: point.id, revision: point.revision, measurementId: measurement.id,
        sensorId: connectionFor(thermalSensor, "THERMAL")?.serverSensorId, projectedTemperature: true,
        metric: "TEMPERATURE", temperatureScope: "ROI", temperatureSummary: thermalRoiSample.summary,
        temperatureScale: thermalRoiSample.temperatureScale,
        value: thermalRoiSample.summary.average, sourceNames: thermalRoiSample.sources.map((source) => source.name),
        measuredAt, staleAfterMs: 60000, quality: "GOOD", dataSource: thermalRoiSample.sample ? "SAMPLE" : "SERVER" });
    }
    if (measurement.metric === "GENERAL" && !matches("ultrasound.db")) {
      // Located snapshot events may use a scan-slot frame and dBFS. They are
      // display data, not equipment-local dB samples for an ROI calculation.
      const nearby = telemetry.hotspots.filter((item) => item.equipmentId === equipmentId
        && (!item.modelVersion || item.modelVersion === model.version)
        && Number.isFinite(item.db) && isFreshMeasurement(item, telemetry.now)
        && observationContainsPosition(point, item.position, item.radius));
      const unique = [...new Map(nearby.map((item) => [item.id ?? JSON.stringify([item.position, item.db, item.measuredAt]), item])).values()];
      const latest = unique.sort((a, b) => Date.parse(b.measuredAt) - Date.parse(a.measuredAt))[0];
      if (latest) {
        const averageDb = 10 * Math.log10(unique.reduce((sum, item) => sum + 10 ** (item.db / 10), 0) / unique.length);
        derived.push({ equipmentId, roiId: point.id, revision: point.revision, measurementId: measurement.id,
          metric: "ultrasound.db", value: averageDb, averageDb, aggregation: "SPATIAL_MEAN", sampleCount: unique.length,
          spectrum: latest.spectrum ?? null, waveform: latest.waveform ?? null,
          measuredAt: latest.measuredAt, staleAfterMs: latest.staleAfterMs,
          quality: "GOOD", dataSource: latest.dataSource ?? "SERVER" });
      }
    }
    const baseReadings = sampledTemperature ? readings.filter((item) => !(item.equipmentId === equipmentId
      && (item.roiId === point.id || item.observationPointId === point.id)
      && item.measurementId === measurement.id && item.metric === "TEMPERATURE")) : readings;
    return derived.length ? [...baseReadings, ...derived] : baseReadings;
  }, [currentDraft, geometryChanged, readings, thermalRoiSample, equipmentId, equipment, sceneProps.sensors, telemetry.now, telemetry.hotspots, model.version]);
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
  function toggleThermal() {
    if (thermalActive) {
      if (panel === "THERMAL") selectPanel(null);
      else setThermalFor(null);
    } else if (selectPanel("THERMAL")) setThermalFor(equipmentId);
  }
  const alarmFeed = projectAlarms && (backendProject || projectAlarms.alarms.length) ? {
    ...projectAlarms,
    alarms: [...projectAlarms.alarms, ...telemetry.alarms],
    acknowledge: (alarm) => alarm.dataSource === "ENCLOSURE" ? projectAlarms.acknowledge(alarm)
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
    if (editorMode || !currentDraft || !dirty || !shared || telemetry.demo || geometryChanged) return;
    const controller = new AbortController();
    let timer;
    const query = async () => {
      try { const result = await queryPreview(currentDraft, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]), equipment); if (!controller.signal.aborted) setPreview({ signature: JSON.stringify(currentDraft), reading: result }); }
      catch (issue) { if (!controller.signal.aborted) { setPreview(null); setError(issue.message); } }
      if (!controller.signal.aborted) timer = setTimeout(query, 3000);
    };
    void query();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [currentDraft, dirty, shared, queryPreview, telemetry.demo, geometryChanged, equipment, editorMode]);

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
      const point = isObservationRoi(currentDraft) ? resolveImageObservation(roiToObservationPoint(currentDraft),equipment,sceneProps.sensors ?? []) : null;
      const imageIssue = point && imageObservationIssue(point,equipment,sceneProps.sensors ?? []);
      if (imageIssue) throw new Error(imageIssue);
      const thermalIssue = point && thermalObservationIssue(point, equipment, sceneProps.sensors ?? []);
      if (thermalIssue) throw new Error(thermalIssue);
      const profileIssue = point?.measurements.map(observationProfileIssue).find(Boolean);
      if (profileIssue) throw new Error(profileIssue);
      const result = await monitoring.save(point ? observationPointToRoi(point) : currentDraft, equipment);
      setDraft(result); setEditing(false); setPreview(null);
      setNotice(!editorMode && backendProject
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
    if (audioOpen) return;
    const selected = rois.find((roi) => roi.id === id && roi.equipmentId === equipmentId);
    if (!selected || !replaceDraft(structuredClone(selected))) return;
    const cameraId = roiCameraId(selected);
    if (cameraId && isObservationRoi(selected) && virtualCameras.some((camera) => camera.id === cameraId)) {
      setActiveVirtualCameraId(cameraId);
      if (panel === "ROI" || panel === "ALARMS") {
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
    if (selected && currentDraft?.id !== id && replaceDraft(selected)) {
      setThermalRoiSample({ roiId: id, revision: selected.observationPoint?.revision, pending: true });
    }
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
        <dl className={styles.readings}>{ROI_METRICS.filter((metric) => currentDraft.displayMetrics.includes(metric.id)).map((metric) => <div key={metric.id}><dt>{metric.label}</dt><dd>{reading.values[metric.id] === null ? "—" : `${reading.values[metric.id].toFixed(1)} ${metric.unit}`}</dd></div>)}</dl>
        <small className={styles.hint}>{reading.measuredAt ? `측정 ${new Date(reading.measuredAt).toLocaleTimeString("ko-KR")}` : "이 영역에 대응하는 센서 데이터를 기다리고 있습니다."}</small>
        <fieldset disabled={busy} className={styles.fields}><RoiFields draft={currentDraft} setDraft={setDraft} /></fieldset>
      </>}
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
      onSelect: openRoi,
    }}
      monitoringOptions={{ equipmentId, equipment, model, mode: editorMode ? undefined : drawing && creation?.textureKind === "THERMAL" ? "THERMAL" : mode, continuousVision: !editorMode, opacity, point: audioOpen ? point : null, highlightRoiId: audioOpen ? audioRoiId : null, hiddenThermalSensorIds: hiddenThermalCameraIds, ...layerData, readings, textures, demo: telemetry.demo, now: telemetry.now, onLayerError: setLayerError }} roiOptions={{ equipmentId, rois: [], statuses, selectedId: audioOpen ? audioRoiId : currentDraft?.id, drawing:false, radius, pointPicking: picking, focusVersion,
      onPoint: (selection) => { setPointSelection({ ...selection, equipmentId, modelVersion: model.version }); setError(""); },
      onError: setError, onCancel: () => { setDrawingFor(null); setPickingFor(null); },
    }} />
    {developerTools && <ViewerSimulationPanel simulation={simulation} />}
    {!editorMode && equipment && <VirtualCameraViewport equipment={equipment} cameras={virtualCameras} roiSaving={busy}
      cameraController={viewerCamera} activeId={activeVirtualCameraId} onActiveChange={changeVirtualCamera} points={displayPoints} sensors={projectionSensors} onAdd={addCameraRoi}
      panelOpen={dataOpen || open || panel === "DETAIL"} selectedRoiId={currentDraft?.id} roiStatuses={statuses} onRoiSelect={selectCameraRoi} onEditSelectedRoi={editCurrentRoi} roiDetails={roiDetailContent}
      roiLoading={Boolean(currentDraft && hasThermalAnalysis(currentDraft) && thermalRoiSample?.roiId === currentDraft.id && thermalRoiSample.pending)} roiEditing={editing}
      onViewReady={setCameraOverview}
      thermalAvailable={Boolean(availability.THERMAL)} thermalEnabled={virtualCameraThermal}
      onThermalChange={setVirtualCameraThermal} imageVersion={displayedImageVersion} />}
    {!editorMode && <ViewerOverlaySlot name="tools"><MonitoringQuickTools key={alarmReadKey} readKey={alarmReadKey} panel={panel} thermalActive={thermalActive} alarms={alarmFeed.alarms} disabled={busy}
      deferAlert={editing || drawing || captureBusy} onAlert={() => { if (selectPanel("ALARMS")) setActiveVirtualCameraId(null); }} onPanelChange={selectPanel} onThermalToggle={toggleThermal} /></ViewerOverlaySlot>}
    {dataOpen && <ViewerOverlaySlot name="panel"><aside className={`${styles.panel} ${styles.dataPanel} ${sharedPanelLayout ? styles.viewerPanel : ""}`} data-section={panel} aria-label={{ AUDIO: "소리 듣기", THERMAL: "열화상", ALARMS: "경고 이벤트" }[panel]} data-camera-safe-ui="right"><MonitoringDataPanel section={panel} equipment={equipment} key={`${equipmentId}:${panel}`} projectId={projectId} equipmentId={equipmentId} telemetry={panel === "ALARMS" ? alarmFeed : telemetry} opacity={opacity} setOpacity={setOpacity} point={point} picking={picking} setPicking={(active) => { setPickingFor(active ? equipmentId : null); setDrawingFor(null); setError(""); }} layerError={layerError || error} model={model} sensorView={Boolean(sceneProps.sensorViewId)} availability={availability} thermalReadouts={thermalReadouts} thermalHistory={thermalHistory} hiddenThermalCameraIds={hiddenThermalCameraIds} onThermalCameraVisibilityChange={(id, visible) => setHiddenThermalCameraIds((current) => visible ? current.filter((value) => value !== id) : [...new Set([...current, id])])} rois={audioRois} readings={readings} sensors={projectionSensors} onSimulationTargetChange={simulation.active ? simulation.setSelectedRoiId : undefined} onRoiSelect={setAudioRoiId} onAlarmConfirmed={openRoi} onClose={() => selectPanel(null)} /></aside></ViewerOverlaySlot>}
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

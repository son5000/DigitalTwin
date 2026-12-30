import monitoringStyles from "../../digitalTwin/editor/components/MonitoringRoiWorkspace.module.css";
import { isDeveloperViewer } from "../portalSession.js";
import { ViewerSimulationLauncher } from "../../digitalTwin/editor/components/ViewerSimulationPanel.jsx";
import MonitoringQuickTools from "../../digitalTwin/editor/components/MonitoringQuickTools.jsx";
import MonitoringDataPanel from "../../digitalTwin/editor/components/MonitoringDataPanel.jsx";
import ModelLayerControls from "../../digitalTwin/editor/components/ModelLayerControls";
import { ViewerOverlayContext } from "../../digitalTwin/editor/components/viewerOverlayContext";
import { getSensorCapabilities, sensorCapabilityLabel } from "@/features/digitalTwin/editor/model/equipmentDetailModel";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRightIcon } from "@/components/icons/actionIcons";
import ViewerPanelCloseButton from "../../digitalTwin/editor/components/ViewerPanelCloseButton.jsx";
import { getRuntimeCustomAsset } from "@/features/customAssets/core/customAssetRegistry";
import WorldTreePanel from "../viewer/WorldTreePanel";
import ViewerLoadingScreen from "../viewer/ViewerLoadingScreen";
import { createViewerLoadingProgress } from "../viewer/viewerLoadingProgress";
import { createEquipmentRoiTree, createWorldTree, getTreeAncestors, getViewerEquipmentContext, worldNodeKey } from "../viewer/worldTreeModel";
import { getBuildingObservationData } from "../viewer/buildingObservationData";
import { normalizeFloorDisplayGap, resolveFloorSelectionGap } from "@/features/digitalTwin/editor/model/floorDisplay";
import WorldMenu from "../viewer/WorldMenu";
import ViewerServicePanel from "../viewer/ViewerServicePanel";
import { navigateViewerService } from "../viewer/operationsNavigation";
import useViewerOperations from "../viewer/useViewerOperations";
import { getOperationsDirectory, readViewerPreferences } from "../viewer/operationsModel.js";
import paletteStyles from "../PortalPalette.module.css";
import portalStyles from "../viewer/ObservationPage.module.css";
import { navigateTo } from "@/features/customAssets/core/customAssetNavigation";
import SiteOverviewScene from "@/features/digitalTwin/editor/three/SiteOverviewScene";
import MonitoringRoiWorkspace from "@/features/digitalTwin/editor/components/MonitoringRoiWorkspace";
import EquipmentObservationScene from "@/features/digitalTwin/editor/three/EquipmentObservationScene";
import { withClosedEnclosureDoors } from "@/features/digitalTwin/editor/model/equipmentEnclosure";
import { getFloorTerrainEnvironment } from "@/features/digitalTwin/editor/terrain/floorTerrain";
import useRoiMonitoring from "@/features/digitalTwin/editor/store/useRoiMonitoring";
import { isFreshMeasurement, modelReference } from "@/features/digitalTwin/editor/model/monitoringContract";
import { getRoiReading, isObservationRoi, ROI_STATUSES, roiToObservationPoint, viewerLink } from "@/features/digitalTwin/editor/model/roiMonitoring";
import { observationReadings, observationStatus } from "@/features/digitalTwin/editor/model/observationReadings";
import { normalizeHierarchy } from "@/features/digitalTwin/editor/model/digitalTwinHierarchy";
import { resolveSiteEnvironmentFromLayout } from "@/features/digitalTwin/editor/constants/siteEnvironmentSettings";
import { DEFAULT_GRID_SETTINGS } from "@/features/digitalTwin/editor/constants/gridSettings";
import { DISABLED_TRANSFORM_TOOLS } from "@/features/digitalTwin/editor/constants/transformTools";
import { VIEW_MODES } from "@/features/digitalTwin/editor/constants/equipmentShapeTemplates";
import { SITE_INTERACTION_MODES } from "@/features/digitalTwin/editor/constants/siteEnvironmentTemplates";
import { MOVEMENT_PLAYBACK_STATES } from "@/features/digitalTwin/editor/model/movementPath";
import { getProjectName } from "../../digitalTwin/editor/model/projectMetadata.js";
import useViewerLiveStatus from "./useViewerLiveStatus";
import { mergeRegionReadings } from "../../digitalTwin/editor/model/viewerRegionReadings.js";
import { reconcileRoiAlarms, roiAlarmCandidates, surfaceAlarmCandidates } from "../../digitalTwin/editor/model/roiAlarms.js";
import { UltrasonicContext } from "../../digitalTwin/editor/store/ultrasonicContext.js";
import styles from "./ProjectsPage.module.css";
import viewerStyles from "./ProjectViewerPage.module.css";
import TemporaryProjectNotice from "./TemporaryProjectNotice.jsx";

const EMPTY_ITEMS = [];
const VIEWER_MOVEMENT_PLAYBACK = { status: MOVEMENT_PLAYBACK_STATES.PLAYING, currentTime: 0, revision: 0 };
const VIEWER_MOVEMENT_PAUSED = { status: MOVEMENT_PLAYBACK_STATES.PAUSED, currentTime: 0, revision: 0 };
const LIVE_STATUS_LABELS = { NORMAL: "정상", WARNING: "주의", DANGER: "위험", NO_DATA: "데이터 없음" };
const SENSOR_DETAIL_GROUPS = [
  { capability: "VISION", label: "비전 카메라" },
  { capability: "ULTRASONIC", label: "초음파" },
  { capability: "THERMAL", label: "열화상" },
];
const SENSOR_NAME_ORDER = new Intl.Collator("ko", { numeric: true, sensitivity: "base" });
export default function SavedWorldViewer({ project, requestedEquipmentId, operationsSection, operationsRecord }) {
  const { layout } = project;
  const [preferences] = useState(() => readViewerPreferences(project.id));
  const tree = useMemo(() => createWorldTree(layout, getRuntimeCustomAsset), [layout]);
  const simulationEquipment = useMemo(() => [...tree.nodes.values()].filter((node) => ["EQUIPMENT", "SITE_OBJECT"].includes(node.type) && getViewerEquipmentContext(tree, node)), [tree]);
  const linkedNode = requestedEquipmentId ? [...tree.nodes.values()].find((node) => node.id === requestedEquipmentId && getViewerEquipmentContext(tree, node)) : null;
  // Start live I/O once per viewer entry. Camera and panel changes must not reconnect it.
  const [readyProjectId, setReadyProjectId] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const markWorldReady = useCallback(() => setReadyProjectId(project.id), [project.id]);
  const sensorsEnabled = readyProjectId === project.id || Boolean(snapshot?.failed && snapshot.request.layout === layout);
  const monitoring = useRoiMonitoring(project.id, { deferRemote: !sensorsEnabled });
  const observationPoints = useMemo(() => monitoring.rois.filter(isObservationRoi).map(roiToObservationPoint), [monitoring.rois]);
  const live = useViewerLiveStatus(project.externalProjectId || project.serverProjectId || project.id, project.revision,
    sensorsEnabled && project.storageMode === "SERVER", tree, layout, observationPoints, project.serverProjectId);
  const [roiTarget, setRoiTarget] = useState(null);
  const [linkNotice, setLinkNotice] = useState("");
  const [copiedLink, setCopiedLink] = useState("");
  const directory = useMemo(() => getOperationsDirectory(tree), [tree]);
  const projectName = getProjectName({ ...layout, hierarchy: { nodes: tree.hierarchy }, equipmentByFloorId: { viewer: tree.equipment }, observationWorkflow: { ...layout.observationWorkflow, scopeType: tree.scope } });
  const [selectedBuildingId, setSelectedBuildingId] = useState(tree.scope === "BUILDING" ? tree.root?.id : layout.observationWorkflow?.viewerSettings?.focusBuildingId ?? null);
  const [selectedSiteObjectId, setSelectedSiteObjectId] = useState(null);
  const [selectedFloorId, setSelectedFloorId] = useState(null);
  const [observedBuildingId, setObservedBuildingId] = useState(null);
  const [floorDisplayGap, setFloorDisplayGap] = useState(0);
  const [wallOpacity, setWallOpacity] = useState(0.1);
  const [worldModelLayers, setWorldModelLayers] = useState({});
  const [equipmentId, setEquipmentId] = useState(linkedNode?.id ?? (tree.scope === "SINGLE_EQUIPMENT" ? tree.root?.id : tree.scope === "MULTI_EQUIPMENT" ? null : layout.observationWorkflow?.viewerSettings?.activeEquipmentId ?? null));
  const equipmentScope = tree.scope.includes("EQUIPMENT");
  const [showEquipment, setShowEquipment] = useState(equipmentScope);
  const [equipmentDetail, setEquipmentDetail] = useState(Boolean(linkedNode));
  // Single-equipment viewers already show the complete equipment scene.
  const isolatedEquipmentView = equipmentDetail && tree.scope !== "SINGLE_EQUIPMENT";
  const startsInSingleEquipmentView = tree.scope === "SINGLE_EQUIPMENT" || Boolean(linkedNode);
  const equipmentOverview = tree.scope === "MULTI_EQUIPMENT" && !equipmentDetail;
  const [theme, setTheme] = useState(preferences.theme === "light" ? "light" : "dark");
  const snapshotScope = isolatedEquipmentView ? "SINGLE_EQUIPMENT" : tree.scope;
  const snapshotTargetId = isolatedEquipmentView ? equipmentId : tree.root?.id;
  const [viewerCameraMemory] = useState(() => new Map());
  const [leftPanel, setLeftPanel] = useState(() => (startsInSingleEquipmentView || window.matchMedia("(max-width: 1100px)").matches) ? null : "TREE");
  const [rightPanel, setRightPanel] = useState(null);
  const [alarmOpen, setAlarmOpen] = useState(false);
  const [workspaceReadings, setWorkspaceReadings] = useState(EMPTY_ITEMS);
  const sidebarVisible = leftPanel === "TREE";
  const detailOpen = leftPanel === "DETAIL";
  const setDetailOpen = useCallback((open) => {
    setLeftPanel((current) => open ? "DETAIL" : current === "DETAIL" ? null : current);
  }, []);
  const activeService = operationsSection;
  const setActiveService = navigateViewerService;
  const [movementEnabled, setMovementEnabled] = useState(preferences.movementEnabled !== false);
  const [cameraControls, setCameraControls] = useState(null);
  const [controlsHost, setControlsHost] = useState(null);
  const [toolsHost, setToolsHost] = useState(null);
  const [panelHost, setPanelHost] = useState(null);
  const overlayLayoutRef = useRef(null);
  const changeAlarm = useCallback((next) => {
    if (next) panelHost?.scrollTo({ left: 0 });
    setAlarmOpen(next);
  }, [panelHost]);
  const overlayHosts = useMemo(() => ({ controls: controlsHost, tools: toolsHost, panel: panelHost }), [controlsHost, toolsHost, panelHost]);
  useEffect(() => {
    const layoutElement = overlayLayoutRef.current;
    if (!layoutElement || !controlsHost || !toolsHost) return;
    const controls = controlsHost.parentElement;
    const update = () => {
      layoutElement.style.setProperty("--controls-offset", `${controls.getBoundingClientRect().height + 8}px`);
      const toolsHeight = toolsHost.getBoundingClientRect().height;
      layoutElement.style.setProperty("--tools-offset", `${toolsHeight ? toolsHeight + 8 : 0}px`);
    };
    const observer = new ResizeObserver(update);
    observer.observe(controls);
    observer.observe(toolsHost);
    update();
    return () => observer.disconnect();
  }, [controlsHost, toolsHost]);
  const [zoom, setZoom] = useState(100);
  const [treeSelection, setTreeSelection] = useState(() => ({ key: linkedNode?.key ?? (equipmentScope && equipmentId ? worldNodeKey("EQUIPMENT", equipmentId) : selectedBuildingId ? worldNodeKey("BUILDING", selectedBuildingId) : tree.root?.key), version: 0 }));
  const [selectedPartId, setSelectedPartId] = useState(null);
  const [viewMode, setViewMode] = useState(preferences.viewMode === "2D" ? VIEW_MODES.LAYOUT_2D : VIEW_MODES.VIEW_3D);
  const [selectedSensorId, setSelectedSensorId] = useState(null);
  const model = useMemo(() => {
    const normalized = normalizeHierarchy({ ...layout.hierarchy, nodes: tree.hierarchy });
    const hierarchy = { nodes: tree.hierarchy.map((node) => normalized.nodes.find((item) => item.id === node.id) ?? node) };
    return {
      siteEnvironment: resolveSiteEnvironmentFromLayout(layout),
      buildings: hierarchy.nodes.filter((node) => node.type === "BUILDING"),
      floors: hierarchy.nodes.filter((node) => node.type === "FLOOR"),
      siteObjects: tree.siteObjects,
      equipment: tree.equipment,
      sensors: Array.isArray(layout.sensorBindings) ? layout.sensorBindings.filter(Boolean) : [],
      points: Array.isArray(layout.observationPoints) ? layout.observationPoints.filter(Boolean) : [],
    };
  }, [layout, tree]);
  const overviewEquipment = useMemo(() => model.equipment.filter((item) => item.visible !== false).map(withClosedEnclosureDoors), [model.equipment]);
  const terrainEnvironment = useMemo(() => {
    const ancestors = tree.root ? [tree.root, ...getTreeAncestors(tree, tree.root.key).map((key) => tree.nodes.get(key))] : [];
    const floorId = ancestors.find((node) => node.type === "FLOOR")?.id
      ?? tree.hierarchy.find((node) => node.id === tree.root?.parentId && node.type === "FLOOR")?.id
      ?? layout.hierarchy?.activeFloorId;
    const plan = layout.floorPlansById?.[floorId];
    return plan ? getFloorTerrainEnvironment(plan, model.siteEnvironment) : model.siteEnvironment;
  }, [layout, tree, model.siteEnvironment]);
  const equipmentContext = useMemo(() => getViewerEquipmentContext(tree, tree.nodes.get(treeSelection.key)), [tree, treeSelection.key]);
  const selectedBuilding = !showEquipment ? model.buildings.find((building) => building.id === selectedBuildingId) : null;
  const observationData = useMemo(() => getBuildingObservationData(layout, selectedBuilding, tree.hierarchy), [layout, selectedBuilding, tree.hierarchy]);
  const buildingDetails = equipmentContext ? null : observationData;
  const buildingObservation = useMemo(() => ({
    data: observedBuildingId === selectedBuildingId ? observationData : null,
    floorId: selectedFloorId, gap: floorDisplayGap, opacity: wallOpacity, theme, selectionVersion: treeSelection.version,
    equipmentId, modelLayers: worldModelLayers,
  }), [observationData, observedBuildingId, selectedBuildingId, selectedFloorId, floorDisplayGap, wallOpacity, theme, treeSelection.version, equipmentId, worldModelLayers]);
  const floorDetails = buildingDetails?.floors.find((floor) => floor.id === selectedFloorId);
  const activeEquipment = equipmentContext?.item ?? model.equipment.find((item) => item.id === equipmentId) ?? (equipmentScope ? model.equipment[0] : null);
  const singleEquipmentProject = tree.scope === "SINGLE_EQUIPMENT";
  const sidebarEquipmentId = singleEquipmentProject ? tree.root?.id : equipmentDetail ? activeEquipment?.id : null;
  const sidebarTree = useMemo(() => sidebarEquipmentId ? createEquipmentRoiTree(tree, sidebarEquipmentId, monitoring.rois) : tree, [tree, sidebarEquipmentId, monitoring.rois]);
  const representativeImage = sidebarEquipmentId ? sidebarTree.root?.item?.metadata?.representativeImage : layout.representativeImage;
  const skipThumbnail = Boolean(representativeImage);
  const snapshotRequest = useMemo(() => ({
    scope: snapshotScope, targetId: snapshotTargetId, theme, layout, skipThumbnail,
    loading: createViewerLoadingProgress({ projectReady: true }),
  }), [snapshotScope, snapshotTargetId, theme, layout, skipThumbnail]);
  const sidebarRoiKey = roiTarget && rightPanel === "ROI" ? worldNodeKey("ROI", roiTarget.id, roiTarget.equipmentId) : null;
  const sidebarSelectedKey = sidebarTree.nodes.has(sidebarRoiKey) ? sidebarRoiKey : treeSelection.key;
  const detailEquipment = useMemo(() => {
    if (!isolatedEquipmentView) return model.equipment;
    if (!activeEquipment) return EMPTY_ITEMS;
    return [equipmentContext?.outdoor ? { ...activeEquipment, siteObject: activeEquipment } : activeEquipment];
  }, [isolatedEquipmentView, model.equipment, activeEquipment, equipmentContext?.outdoor]);
  const hasMonitoringWorkspace = !equipmentOverview && (showEquipment || equipmentDetail) && detailEquipment.length > 0;
  const serverAlarms = live.snapshot?.alarms ?? EMPTY_ITEMS;
  const worldEquipment = useMemo(() => model.equipment.filter((item) =>
    !getViewerEquipmentContext(tree, tree.nodes.get(worldNodeKey("EQUIPMENT", item.id)))?.floor), [model.equipment, tree]);
  const equipmentFocus = useMemo(() => equipmentContext ? {
    item: equipmentContext.item, outdoor: equipmentContext.outdoor, version: treeSelection.version,
  } : null, [equipmentContext, treeSelection.version]);
  const selectedSpace = model.floors.find((item) => item.id === selectedFloorId)
    ?? model.siteObjects.find((item) => item.id === selectedSiteObjectId)
    ?? model.buildings.find((item) => item.id === selectedBuildingId);
  const selectedItem = equipmentContext || showEquipment ? activeEquipment : selectedSpace;
  const sensors = equipmentContext || showEquipment ? model.sensors.filter((item) => item.equipmentIds?.includes(activeEquipment?.id)) : model.sensors;
  const sensorGroups = SENSOR_DETAIL_GROUPS.map(({ capability, label }) => ({ label, sensors: sensors
    .filter((sensor) => getSensorCapabilities(sensor).includes(capability))
    .sort((a, b) => SENSOR_NAME_ORDER.compare(a.name ?? "", b.name ?? "") || String(a.id).localeCompare(String(b.id))) }));
  const points = equipmentContext || showEquipment ? model.points.filter((item) => item.equipmentId === activeEquipment?.id) : model.points;
  const liveConnected = live.status === "CONNECTED";
  const liveEquipmentStatuses = useMemo(() => {
    const knownIds = new Set([...tree.nodes.values()].filter((node) => ["EQUIPMENT", "SITE_OBJECT"].includes(node.type)
      && getViewerEquipmentContext(tree, node)).map((node) => node.id));
    return Object.fromEntries((liveConnected ? live.snapshot?.equipment ?? [] : [])
      .filter((item) => knownIds.has(item.equipmentId))
      .map((item) => [item.equipmentId, isFreshMeasurement(item, live.now) ? item.status : "NO_DATA"]));
  }, [tree, liveConnected, live.snapshot, live.now]);
  const liveSummary = Object.values(liveEquipmentStatuses).reduce((count, status) => ({ ...count, [status]: (count[status] ?? 0) + 1 }), {});
  const focusedLiveEquipmentId = equipmentContext || equipmentDetail || tree.scope === "SINGLE_EQUIPMENT" ? activeEquipment?.id : null;
  const focusedLiveStatus = focusedLiveEquipmentId ? liveEquipmentStatuses[focusedLiveEquipmentId] ?? "NO_DATA" : null;
  const liveHeadline = !sensorsEnabled ? "실시간 연결 대기" : !liveConnected ? { CONNECTING: "실시간 연결 중", RECONNECTING: "실시간 재연결 중", UNMAPPED: "설비·함체 매핑 필요", ERROR: "서버 연결 실패" }[live.status] ?? "서버 연결 실패"
    : focusedLiveStatus ? `설비 상태 · ${LIVE_STATUS_LABELS[focusedLiveStatus]}`
      : Object.keys(liveEquipmentStatuses).length ? `위험 ${liveSummary.DANGER ?? 0} · 주의 ${liveSummary.WARNING ?? 0} · 정상 ${liveSummary.NORMAL ?? 0} · 미확인 ${liveSummary.NO_DATA ?? 0}` : "실시간 데이터 수신 대기";
  const roiJudgements = useMemo(() => {
    const now = Math.max(monitoring.now, live.now);
    const simulated = new Set(workspaceReadings.filter((row) => row.dataSource === "SIMULATION").map((reading) => reading.roiId));
    const realReadings = [
      ...monitoring.readings,
      ...(liveConnected ? live.snapshot?.measurements ?? EMPTY_ITEMS : EMPTY_ITEMS),
    ].filter((reading) => !simulated.has(reading.roiId ?? reading.observationPointId ?? reading.pointId));
    const readings = mergeRegionReadings(realReadings, workspaceReadings, now).map((reading) => {
      const pointId = reading.observationPointId ?? reading.pointId ?? reading.roiId;
      return { ...reading, roiId: reading.roiId ?? pointId, observationPointId: reading.observationPointId ?? reading.pointId };
    });
    const modelVersions = new Map([...model.equipment, ...model.siteObjects].map((equipment) => [equipment.id,
      modelReference(equipment, layout.equipmentAssetBindings ?? EMPTY_ITEMS).version]));
    return monitoring.rois.map((roi) => {
      const expectedVersion = roi.surface?.model?.version;
      const modelVersion = modelVersions.get(roi.equipmentId);
      const compatible = !expectedVersion || !modelVersion || expectedVersion === modelVersion;
      let status = "NO_DATA", measuredAt = null, alerts = EMPTY_ITEMS;
      if (compatible && isObservationRoi(roi)) {
        const rows = observationReadings(roiToObservationPoint(roi), model.sensors, readings, now);
        const state = observationStatus(rows);
        alerts = roiAlarmCandidates(roi, rows, simulated.has(roi.id));
        status = state.level === "EMPTY" ? "NO_DATA" : state.level;
        measuredAt = rows.map((row) => row.measuredAt).filter(Boolean).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
      } else if (compatible) {
        const reading = readings.filter((item) => item.roiId === roi.id)
          .sort((a, b) => Date.parse(b.measuredAt) - Date.parse(a.measuredAt))[0];
        const result = getRoiReading(roi, reading, now, model.sensors);
        status = result.status;
        alerts = surfaceAlarmCandidates(roi, result, simulated.has(roi.id));
        measuredAt = result.measuredAt;
      }
      return { roi, status: ROI_STATUSES[status] ? status : "NO_DATA", measuredAt, alerts };
    });
  }, [monitoring.readings, monitoring.rois, monitoring.now, liveConnected, live.snapshot?.measurements, live.now, workspaceReadings, model.equipment, model.siteObjects, model.sensors, layout.equipmentAssetBindings]);
  const scopedRoiJudgements = equipmentContext || showEquipment
    ? roiJudgements.filter(({ roi }) => roi.equipmentId === activeEquipment?.id) : roiJudgements;
  const roiJudgementCounts = scopedRoiJudgements.reduce((counts, { status }) => {
    if (status === "NORMAL" || status === "WARNING" || status === "DANGER") counts[status] += 1;
    return counts;
  }, { NORMAL: 0, WARNING: 0, DANGER: 0 });
  const [alarmFeed, setAlarmFeed] = useState({ alarms: EMPTY_ITEMS });
  if (alarmFeed.judgements !== roiJudgements || alarmFeed.server !== serverAlarms) {
    const candidates = roiJudgements.flatMap((item) => item.alerts);
    setAlarmFeed({ ...reconcileRoiAlarms(alarmFeed.events, candidates, serverAlarms),
      judgements: roiJudgements, server: serverAlarms });
  }
  const projectAlarms = { alarms: alarmFeed.alarms, status: live.status, acknowledge: live.acknowledge };
  const overviewAlarms = !hasMonitoringWorkspace && (alarmFeed.alarms.length > 0 || alarmOpen);
  const highRoiJudgements = roiJudgements.filter(({ status }) => status === "WARNING" || status === "DANGER")
    .sort((a, b) => (a.status === b.status ? SENSOR_NAME_ORDER.compare(a.roi.name ?? "", b.roi.name ?? "") : a.status === "DANGER" ? -1 : 1));
  const scopedHighRoiJudgements = highRoiJudgements.filter(({ roi }) => scopedRoiJudgements.some((item) => item.roi.id === roi.id));
  const notifications = useMemo(() => {
    const entries = Array.isArray(layout.notifications) ? layout.notifications : Array.isArray(layout.events) ? layout.events : EMPTY_ITEMS;
    return entries.filter(Boolean).map((item, index) => ({
      id: item.id ?? `event-${index}`, severity: item.severity ?? item.status ?? "info",
      title: item.title ?? item.name ?? "운영 이벤트", message: item.message ?? item.description ?? "상세 내용을 확인해 주세요.",
      time: item.time ?? item.createdAt ?? item.occurredAt,
      occurredAt: item.occurredAt,
      assetId: item.assetId,
      equipmentId: item.equipmentId,
    }));
  }, [layout]);
  const operations = useViewerOperations(project.id, notifications,
    project.serverProjectId || (project.storageMode === "SERVER" ? project.id : null), sensorsEnabled || Boolean(activeService));
  const markSelected = useCallback((key) => setTreeSelection((current) => ({ key, version: current.version + 1 })), []);
  const selectBuilding = useCallback((id) => {
    setEquipmentId(null); setEquipmentDetail(false);
    setWallOpacity(0.1); setFloorDisplayGap(0);
    setSelectedBuildingId(id); setSelectedSiteObjectId(null); setSelectedFloorId(null);
    setObservedBuildingId(id); setDetailOpen(Boolean(id));
    if (id) { setViewMode(VIEW_MODES.VIEW_3D); setShowEquipment(false); }
    markSelected(id ? worldNodeKey("BUILDING", id) : null);
  }, [markSelected, setDetailOpen]);
  const selectFloor = useCallback((id) => {
    setEquipmentId(null); setEquipmentDetail(false);
    setWallOpacity(id ? 0 : 0.1);
    setFloorDisplayGap((current) => resolveFloorSelectionGap({ currentGap: current, previousFloorId: selectedFloorId, nextFloorId: id }));
    setSelectedFloorId(id); setSelectedSiteObjectId(null);
    setSelectedBuildingId(model.floors.find((item) => item.id === id)?.parentId ?? null);
    if (!equipmentScope && id) {
      setObservedBuildingId(model.floors.find((item) => item.id === id)?.parentId ?? null);
      setDetailOpen(true); setViewMode(VIEW_MODES.VIEW_3D); setShowEquipment(false);
    }
    markSelected(id ? worldNodeKey("FLOOR", id) : null);
  }, [equipmentScope, markSelected, model.floors, selectedFloorId, setDetailOpen]);
  const selectEquipment = useCallback((id, partId = null, type = "EQUIPMENT") => {
    const key = id ? worldNodeKey(partId ? "PART" : type, partId ?? id, partId ? id : undefined) : null;
    const context = getViewerEquipmentContext(tree, tree.nodes.get(key));
    setEquipmentId(id); setSelectedPartId(partId); setSelectedSensorId(null);
    setEquipmentDetail((current) => Boolean(id) && (equipmentScope || current));
    if (id && equipmentScope) { setLeftPanel(null); setRightPanel(null); }
    else setDetailOpen(Boolean(id));
    setViewMode(VIEW_MODES.VIEW_3D); setShowEquipment(equipmentScope);
    if (!equipmentScope) {
      setObservedBuildingId(context?.building?.id ?? null);
      setSelectedBuildingId(context?.building?.id ?? null);
      setSelectedSiteObjectId(context?.outdoor ? id : null);
      if (context?.floor?.id !== selectedFloorId) {
        setSelectedFloorId(context?.floor?.id ?? null);
        setFloorDisplayGap((current) => resolveFloorSelectionGap({ currentGap: current, previousFloorId: selectedFloorId, nextFloorId: context?.floor?.id }));
        setWallOpacity(context?.floor ? 0 : 0.1);
      }
    }
    markSelected(key);
  }, [tree, equipmentScope, selectedFloorId, markSelected, setDetailOpen]);
  const selectSiteObject = useCallback((id) => {
    if (getViewerEquipmentContext(tree, tree.nodes.get(worldNodeKey("SITE_OBJECT", id)))) {
      selectEquipment(id, null, "SITE_OBJECT"); return;
    }
    setEquipmentId(null); setEquipmentDetail(false); setShowEquipment(false);
    setObservedBuildingId(null); setSelectedSiteObjectId(id); setSelectedBuildingId(null); setSelectedFloorId(null);
    markSelected(id ? worldNodeKey("SITE_OBJECT", id) : null);
  }, [tree, selectEquipment, markSelected]);

  function showParentSpace() {
    setEquipmentDetail(false); setShowEquipment(equipmentScope);
    setSelectedPartId(null); setSelectedSensorId(null); setRoiTarget(null); setRightPanel(null);
    if (equipmentScope) { setEquipmentId(null); markSelected(tree.root?.key); }
    else markSelected(equipmentContext?.node.key ?? tree.root?.key);
  }

  function selectDetailSensor(sensor) {
    if (selectedSensorId === sensor.id) {
      setSelectedSensorId(null);
      return;
    }
    const ids = sensor.equipmentIds ?? [];
    const host = ids.includes(activeEquipment?.id) ? activeEquipment
      : model.equipment.find((item) => ids.includes(item.id)) ?? model.siteObjects.find((item) => ids.includes(item.id));
    if (host && (!hasMonitoringWorkspace || host.id !== activeEquipment?.id || selectedPartId)) {
      selectEquipment(host.id, null, model.siteObjects.includes(host) ? "SITE_OBJECT" : "EQUIPMENT");
      setEquipmentDetail(true);
      setDetailOpen(true);
    }
    setSelectedSensorId(sensor.id);
  }

  function selectTreeNode(node) {
    if (node.type === "ROI") {
      if (equipmentId !== node.equipmentId || !(showEquipment || equipmentDetail)) {
        const host = [...tree.nodes.values()].find((item) => item.id === node.equipmentId
          && ["EQUIPMENT", "SITE_OBJECT"].includes(item.type) && getViewerEquipmentContext(tree, item));
        selectEquipment(node.equipmentId, null, host?.type ?? "EQUIPMENT");
        setEquipmentDetail(true);
        setLeftPanel(null);
      }
      // A fresh selection request also lets the same ROI be focused again.
      setRoiTarget(structuredClone(node.item));
      setRightPanel(node.item?.observationPoint?.virtualCameraRegion?.cameraId ? null : "ROI");
      return;
    }
    if (node.type === "EQUIPMENT" || node.type === "PART") {
      selectEquipment(node.equipmentId ?? node.id, node.type === "PART" ? node.id : null);
      return;
    }
    setSelectedSensorId(null); setSelectedPartId(null);
    setShowEquipment(equipmentScope && ["ROOM", "FLOOR"].includes(node.type));
    if (node.type === "BUILDING") selectBuilding(node.id);
    else if (node.type === "SITE_OBJECT") selectSiteObject(node.id);
    else if (node.type === "FLOOR") selectFloor(node.id);
    else if (node.type === "ROOM") {
      const floor = getTreeAncestors(tree, node.key).map((key) => tree.nodes.get(key)).find((item) => item.type === "FLOOR");
      selectFloor(floor?.id ?? null);
    } else { selectBuilding(null); if (!observedBuildingId) cameraControls?.reset(); }
    if (equipmentScope) setEquipmentId(null);
    markSelected(node.key);
  }

  function toggleLeftPanel(panel) {
    setLeftPanel((current) => current === panel ? null : panel);
  }
  function goHome() {
    if (window.confirm("관측 화면을 나가 프로젝트 목록으로 돌아가시겠습니까?")) navigateTo("/projects");
  }

  async function copyViewerLink(targetId) {
    const link = viewerLink(project.id, targetId);
    setCopiedLink(link);
    try { await navigator.clipboard.writeText(link); setLinkNotice("관제 화면 링크를 복사했습니다."); }
    catch { setLinkNotice("아래 링크를 선택해 복사하세요."); }
  }
  if (requestedEquipmentId && !linkedNode) return <main className={`${paletteStyles.palette} ${styles.page}`}><p role="alert">이 프로젝트에서 링크의 설비를 찾을 수 없습니다.</p><a href={viewerLink(project.id)}>공간 전체 보기</a></main>;

  return <div className={`${paletteStyles.palette} ${portalStyles.page}`} data-theme={theme}>
    <TemporaryProjectNotice projectId={project.id} />
    <div className={activeService ? portalStyles.worldViewInactive : undefined} inert={Boolean(activeService)} aria-hidden={activeService ? true : undefined}>
    <UltrasonicContext value={activeService ? null : live}>
    <ViewerOverlayContext value={overlayHosts}>
    <div ref={overlayLayoutRef} className={viewerStyles.layout} data-sidebar={Boolean(leftPanel)} data-alarms={alarmOpen}>
      <WorldMenu
        sidebarOpen={sidebarVisible} onSidebarToggle={() => toggleLeftPanel("TREE")}
        detailOpen={detailOpen} onDetailToggle={() => toggleLeftPanel("DETAIL")}
        activeService={activeService} onServiceChange={setActiveService}
        onHome={goHome} notificationCount={operations.data.notifications.filter((item) => item.status === "미확인").length} />
      <aside className={`${portalStyles.sidebar} ${sidebarVisible ? "" : portalStyles.sidebarCollapsed}`} data-camera-safe-ui={sidebarVisible ? "left" : undefined} aria-label="프로젝트 관측 메뉴" inert={!sidebarVisible}>
        <div className={portalStyles.workspace}>
          <div>
            <strong>{projectName}</strong>
            {!singleEquipmentProject && <small>{sidebarTree.config.label}</small>}
          </div>
          <ViewerPanelCloseButton panel="구조 탐색 패널" onClose={() => setLeftPanel(null)} compact />
        </div>
        {(isolatedEquipmentView || (!equipmentScope && equipmentContext)) && <nav className={viewerStyles.parentNavigation} aria-label="설비 관측 탐색">
          <button type="button" data-parent={isolatedEquipmentView} onClick={isolatedEquipmentView ? showParentSpace : () => { setEquipmentDetail(true); setLeftPanel(null); setRightPanel(null); }}><ChevronRightIcon size={14} />{isolatedEquipmentView ? tree.scope === "MULTI_EQUIPMENT" ? "전체 설비 보기" : "상위 공간 보기" : "설비 상세 보기"}</button>
        </nav>}
        <WorldTreePanel tree={sidebarTree} projectName={singleEquipmentProject ? null : getProjectName(layout)} snapshot={snapshot?.request === snapshotRequest ? snapshot : null} representativeImage={representativeImage} selectedKey={sidebarSelectedKey} selectionVersion={treeSelection.version} onSelect={selectTreeNode} />
      </aside>
      <main className={viewerStyles.world} data-scene-area aria-label={`${projectName} 관측 뷰어`}>
        <div ref={setToolsHost} className={viewerStyles.sceneTools}>
          {overviewAlarms && <MonitoringQuickTools readKey={JSON.stringify(["viewer-read-alarms", project.id, "overview"])}
            alarmOpen={alarmOpen} alarms={projectAlarms.alarms} onAlarmChange={changeAlarm} />}
        </div>
        <div className={viewerStyles.scene}>
          {equipmentOverview ? <EquipmentObservationScene key="equipment-overview" overview equipmentList={overviewEquipment} terrainEnvironment={terrainEnvironment} gridSettings={layout.gridSettings ?? DEFAULT_GRID_SETTINGS}
            snapshotRequest={snapshotRequest} onSnapshot={setSnapshot} cameraMemory={viewerCameraMemory}
            theme={theme} onCameraControlsChange={setCameraControls} onZoomChange={setZoom} />
            : showEquipment || equipmentDetail ? detailEquipment.length ? <MonitoringRoiWorkspace key={equipmentId ?? "world"} projectId={project.id} sensorsEnabled={sensorsEnabled} projectAlarms={projectAlarms} onWorkspaceReadingsChange={setWorkspaceReadings} initialRoi={roiTarget?.equipmentId === equipmentId ? roiTarget : null} activePanel={rightPanel} alarmOpen={alarmOpen} onAlarmChange={changeAlarm} sharedPanelLayout onPanelChange={setRightPanel} equipmentList={detailEquipment} focusEquipmentId={equipmentId} selectedPartId={selectedPartId}
            animateEquipmentFocus preserveWorldOnSelection={!selectedPartId} focusSelectionVersion={treeSelection.version} cameraMemory={viewerCameraMemory}
            snapshotRequest={snapshotRequest} onSnapshot={setSnapshot}
            sensors={model.sensors} observationPoints={model.points} assetBindings={layout.equipmentAssetBindings ?? EMPTY_ITEMS}
            viewerPreset={layout.viewerPreset} selectedSensorId={selectedSensorId} transformTools={DISABLED_TRANSFORM_TOOLS} theme={theme} onCameraControlsChange={setCameraControls} onZoomChange={setZoom} /> : null
            : <SiteOverviewScene {...model} enableObjectLod={false} pixelRatioLimit={1.5} movementPlayback={movementEnabled ? VIEWER_MOVEMENT_PLAYBACK : VIEWER_MOVEMENT_PAUSED} showSceneControls={false} onCameraControlsChange={setCameraControls} onZoomChange={setZoom} selectedBuildingId={selectedBuildingId} selectedSiteObjectId={selectedSiteObjectId} selectedFloorId={selectedFloorId}
              buildingObservation={buildingObservation} equipmentFocus={equipmentFocus} worldEquipment={worldEquipment} snapshotRequest={!equipmentScope ? snapshotRequest : null} onSnapshot={setSnapshot}
              equipmentAssetBindings={layout.equipmentAssetBindings ?? EMPTY_ITEMS} viewerPreset={layout.viewerPreset} modelLayers={worldModelLayers}
              interactionMode={SITE_INTERACTION_MODES.NAVIGATE} allowWorldSelection={false} viewMode={viewMode} theme={theme} transformTools={DISABLED_TRANSFORM_TOOLS} gridSettings={DEFAULT_GRID_SETTINGS}
              onSelectBuilding={selectBuilding} onSelectEquipment={selectEquipment} onSelectFloor={selectFloor} onEnterBuilding={selectBuilding} onEnterFloor={selectFloor} />}
          {isDeveloperViewer(window.location.search) && (equipmentOverview || !(showEquipment || equipmentDetail) || !detailEquipment.length) && <ViewerSimulationLauncher equipment={simulationEquipment} onSelect={(key) => {
            const node = tree.nodes.get(key);
            if (!node || !getViewerEquipmentContext(tree, node)) return;
            selectTreeNode(node); setEquipmentDetail(true); setLeftPanel(null); setRightPanel(null);
          }} />}
          {(!equipmentScope || equipmentOverview || ((showEquipment || equipmentDetail) && detailEquipment.length > 0)) && !(snapshot?.request === snapshotRequest && snapshot.failed)
            && <ViewerLoadingScreen loading={snapshotRequest.loading} projectName={projectName} onDismiss={markWorldReady} />}
        </div>

        {!showEquipment && !equipmentDetail && activeEquipment && (layout.equipmentAssetBindings ?? []).some((binding) => binding.equipmentId === activeEquipment.id && ["OBJ", "PLY"].includes(binding.assetType)) && <ModelLayerControls hasScan shapeLabel={activeEquipment.enclosure?.enabled ? "외관" : "설비 외형"} value={worldModelLayers[activeEquipment.id]} onChange={(value) => setWorldModelLayers((current) => ({ ...current, [activeEquipment.id]: value }))} />}
        <div className={viewerStyles.controlDock} role="group" aria-label="뷰어 조작" data-camera-safe-ui>
          <div ref={setControlsHost} className={viewerStyles.controlItems} />
          <div className={viewerStyles.zoom} role="group" aria-label="월드 줌"><button type="button" title="확대" aria-label="확대" disabled={!cameraControls} onClick={() => cameraControls.zoomBy(1.25)}>+</button><output aria-label="현재 줌 비율">{zoom}%</output><button type="button" title="축소" aria-label="축소" disabled={!cameraControls} onClick={() => cameraControls.zoomBy(0.8)}>−</button></div>
        </div>
      </main>
      <div ref={setPanelHost} className={viewerStyles.panelHost}>
      {overviewAlarms && alarmOpen && <aside className={[monitoringStyles.panel, monitoringStyles.dataPanel, monitoringStyles.viewerPanel].join(" ")} data-section="ALARMS" aria-label="경고 이벤트" data-camera-safe-ui="right">
        <MonitoringDataPanel section="ALARMS" telemetry={projectAlarms} rois={EMPTY_ITEMS} onAlarmConfirmed={(roiId) => {
          const roi = monitoring.rois.find((item) => item.id === roiId);
          if (roi) selectTreeNode({ type: "ROI", id: roi.id, equipmentId: roi.equipmentId, item: roi });
        }} onClose={() => changeAlarm(false)} />
      </aside>}
      </div>
      {detailOpen && <aside className={`${portalStyles.detailPanel} ${portalStyles.detailPanelOpen}`} data-section="DETAIL" data-camera-safe-ui="left" aria-label={buildingDetails ? "건축물 상세 정보" : "관측 지표"}>
        <div className={portalStyles.detailHeader}>
          <div>{!(equipmentContext || showEquipment) && <span>{buildingDetails ? "건축물 상세 관측" : "월드 관측"}</span>}<h2>{buildingDetails?.building.name || selectedItem?.name || projectName}</h2>{!(equipmentContext || showEquipment) && <p>{buildingDetails ? "저장된 도면과 층별 설비" : "프로젝트 전체 관측 현황"}</p>}</div>
          <ViewerPanelCloseButton panel="상세 패널" onClose={() => setDetailOpen(false)} />
        </div>
        {buildingDetails ? <>
          <section className={portalStyles.detailSection}>
            <header><span>건축물 기본 정보</span><small>저장 기준</small></header>
            <dl className={viewerStyles.summaryGrid}>
              <div><dt>층수</dt><dd>{buildingDetails.floors.length}</dd></div>
              <div><dt>설비</dt><dd>{buildingDetails.floors.reduce((count, floor) => count + floor.allEquipment.length, 0)}</dd></div>
              <div><dt>너비</dt><dd>{selectedBuilding.parameters?.width ?? "—"} m</dd></div>
              <div><dt>깊이</dt><dd>{selectedBuilding.parameters?.depth ?? "—"} m</dd></div>
            </dl>
          </section>
          <section className={`${portalStyles.detailSection} ${viewerStyles.buildingControls}`}>
            <header><span>관측 표시</span></header>
            <label>외벽 불투명도 <output>{Math.round(wallOpacity * 100)}%</output><input type="range" min="0" max="1" step="0.05" value={wallOpacity} onChange={(event) => setWallOpacity(Number(event.target.value))} /></label>
            <label>층 분리 간격 <output>{floorDisplayGap.toFixed(1)} m</output><input type="range" min="0" max="12" step="0.5" value={floorDisplayGap} onChange={(event) => setFloorDisplayGap(normalizeFloorDisplayGap(event.target.value))} /></label>
            <div>
              <button type="button" onClick={() => setFloorDisplayGap(0)} disabled={!observedBuildingId || floorDisplayGap === 0}>층 분리 해제</button>
              {observedBuildingId ? <button type="button" onClick={() => selectBuilding(selectedBuildingId)}>건축물 전체 보기</button>
                : <button type="button" onClick={() => selectBuilding(selectedBuildingId)}>상세 관측</button>}
              <button type="button" onClick={() => selectBuilding(null)}>선택 해제</button>
            </div>
          </section>
          <section className={portalStyles.detailSection}>
            <header><span>층 목록</span><small>높이 순서</small></header>
            <ul className={viewerStyles.sensorList}>{[...buildingDetails.floors].reverse().map((floor) => <li key={floor.id}>
              <button type="button" aria-pressed={selectedFloorId === floor.id} onClick={() => selectFloor(floor.id)}><span>{floor.name}<small>{floor.summary}</small></span></button>
            </li>)}</ul>
            {!buildingDetails.floors.length && <p className={viewerStyles.empty}>저장된 층이 없습니다.</p>}
          </section>
          <section className={portalStyles.detailSection}>
            <header><span>{floorDetails?.name ?? "층별 현황"}</span></header>
            {floorDetails ? <>
              <p className={viewerStyles.empty}>{floorDetails.hasPlan ? "저장된 도면 표시 중" : "저장된 도면 없음"} · 공간 {floorDetails.spaces.length}개 · 설비 {floorDetails.allEquipment.length}개</p>
              <p className={viewerStyles.empty}>{floorDetails.facilities.join(" · ") || "공간·시설 정보 없음"}</p>
              <ul className={viewerStyles.equipmentNames}>{floorDetails.allEquipment.map((item, index) => <li key={item.id}>{item.name || `설비 ${index + 1}`}</li>)}</ul>
              {!floorDetails.allEquipment.length && <p className={viewerStyles.empty}>배치된 설비가 없습니다.</p>}
            </> : <p className={viewerStyles.empty}>층 또는 층 라벨을 선택하세요.</p>}
          </section>
        </> : <>
        <div className={viewerStyles.dataStatus} data-status={liveConnected ? focusedLiveStatus ?? (liveSummary.DANGER ? "DANGER" : liveSummary.WARNING ? "WARNING" : liveSummary.NORMAL ? "NORMAL" : "NO_DATA") : live.status}><i aria-hidden="true" /><strong>{liveHeadline}</strong></div>
        <section className={portalStyles.detailSection}>
          <header><span>{equipmentContext || showEquipment ? "선택 설비 요약" : "프로젝트 요약"}</span><small>저장된 구성</small></header>
          <div className={portalStyles.metricGrid}><div><span>센서</span><strong>{sensors.length}<em>개</em></strong></div><div><span>관심 영역</span><strong>{points.length}<em>개</em></strong></div></div>
        </section>
        <section className={portalStyles.detailSection}>
          <header><span>실시간 KPI</span><small>판정 수신 {roiJudgementCounts.NORMAL + roiJudgementCounts.WARNING + roiJudgementCounts.DANGER}/{scopedRoiJudgements.length}개</small></header>
          {scopedRoiJudgements.length ? <>
            <div className={`${portalStyles.metricGrid} ${viewerStyles.roiJudgementGrid}`} aria-label="관심 영역 판정 수" aria-live="polite">
              {["NORMAL", "WARNING", "DANGER"].map((status) => <div key={status} data-status={status}>
                <span>{status === "NORMAL" ? "정상" : status === "WARNING" ? "요주의" : "이상"}</span>
                <strong>{roiJudgementCounts[status]}<em>개</em></strong>
              </div>)}
            </div>
            {scopedHighRoiJudgements.length > 0 && <details className={viewerStyles.roiJudgementList}>
              <summary>요주의 이상 관심 영역 <b>{scopedHighRoiJudgements.length}개</b></summary>
              <ul>{scopedHighRoiJudgements.map(({ roi, status }) => <li key={roi.id}>
                <button type="button" onClick={() => selectTreeNode({ type: "ROI", id: roi.id, equipmentId: roi.equipmentId, item: roi })}>
                  <span data-status={status}>{status === "DANGER" ? "이상" : "요주의"}</span><strong>{roi.name || "관심 영역"}</strong>
                  <small>{model.equipment.find((item) => item.id === roi.equipmentId)?.name ?? model.siteObjects.find((item) => item.id === roi.equipmentId)?.name ?? "설비"}</small>
                </button>
              </li>)}</ul>
            </details>}
          </> : <p className={viewerStyles.empty}>{equipmentContext || showEquipment ? "선택한 설비에 등록된 관심 영역이 없습니다." : "등록된 관심 영역이 없습니다."}</p>}
        </section>
        <section className={portalStyles.detailSection}>
          <header><span>센서</span><b>{sensors.length}개</b></header>
          {sensors.length ? <div className={viewerStyles.sensorGroups}>
            {sensorGroups.map(({ label, sensors: groupSensors }) => <details key={label} name="viewer-sensor-type" className={viewerStyles.sensorGroup} data-empty={groupSensors.length === 0}>
              <summary aria-disabled={groupSensors.length === 0} tabIndex={groupSensors.length ? undefined : -1}
                onClick={(event) => { if (!groupSensors.length) event.preventDefault(); }}><span>{label}</span><b>{groupSensors.length}개</b></summary>
              {groupSensors.length ? <ul className={viewerStyles.sensorList}>{groupSensors.map((sensor) => {
                const sensorState = live.snapshot?.sensors.find((item) => item.bindingId === sensor.id
                  && (!focusedLiveEquipmentId || item.equipmentId === focusedLiveEquipmentId) && isFreshMeasurement(item, live.now));
                return <li key={sensor.id}>
                  <button type="button" aria-pressed={selectedSensorId === sensor.id} onClick={() => selectDetailSensor(sensor)}>
                    <span>{sensor.name || "센서"}<small>{sensorCapabilityLabel(sensor)}</small></span><em>{sensorState ? { ONLINE: "연결됨", OFFLINE: "연결 끊김", UNREGISTERED: "미등록", FAULT: "센서 오류", UNKNOWN: "상태 미확인" }[sensorState.connectionStatus] : "수신 대기"}</em></button>
                </li>;
              })}</ul> : <p className={viewerStyles.empty}>이 종류의 센서가 없습니다.</p>}
            </details>)}
          </div> : <p className={viewerStyles.empty}>등록된 센서가 없습니다.</p>}
        </section>
        </>}
      </aside>}
    </div>
    </ViewerOverlayContext>
    </UltrasonicContext>
    </div>
    <ViewerServicePanel active={activeService} initialRecord={operationsRecord} onNavigate={navigateViewerService} onClose={() => setActiveService(null)} operations={operations} directory={directory} onLocate={(key) => { const node = tree.nodes.get(key); if (node) selectTreeNode(node); }} projectName={projectName}
      editorHref={`/editor?project=${encodeURIComponent(project.id)}`}
      viewerLinks={<>        <section className={viewerStyles.linkTools} aria-label="관제 화면 링크 공유"><button type="button" onClick={() => copyViewerLink()}>공간 링크 복사</button>
          {activeEquipment && <button type="button" onClick={() => copyViewerLink(activeEquipment.id)}>설비 링크 복사</button>}
          {linkNotice && <p role="status">{linkNotice}</p>}{copiedLink && <input aria-label="복사할 관제 화면 링크" readOnly value={copiedLink} onFocus={(event) => event.target.select()} />}
        </section><p className={viewerStyles.empty}>공간 링크는 프로젝트의 기본 관측 화면을, 설비 링크는 선택한 설비의 상세 화면을 엽니다.</p></>}
      theme={theme} onThemeChange={setTheme} movementEnabled={movementEnabled} onMovementToggle={setMovementEnabled}
      viewMode={viewMode} onViewModeChange={setViewMode} onReset={() => { if (observedBuildingId) selectBuilding(null); else cameraControls?.reset(); }} onProjects={goHome} />
  </div>;
}

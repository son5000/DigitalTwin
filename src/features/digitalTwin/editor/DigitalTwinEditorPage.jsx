import EditorExitDialog from "./components/EditorExitDialog.jsx";
import { captureEditorSnapshot, restoreEditorSnapshot } from "@/features/portal/projects/editorExitSnapshot.js";
import FloorTerrainPanel from "./components/FloorTerrainPanel";
import { getFloorTerrainEnvironment } from "./terrain/floorTerrain";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ArrowRightIcon, FloorGapIcon, FloorSelectIcon, MoonIcon, SaveIcon, SunIcon } from "@/components/icons";
import { navigateTo as navigateToAppRoute } from "@/features/customAssets/core/customAssetNavigation";
import { beginProtectedSave, getNavigationGuard, showProtectedProgress } from "@/navigationGuard.js";
import { getRuntimeCustomAsset } from "@/features/customAssets/core/customAssetRegistry";
import { CUSTOM_BUILDING_CREATE_ID, CUSTOM_EQUIPMENT_CREATE_ID } from "@/features/customAssets/core/customAssetTypes";
import { loadLayout, saveLayout, serializeLayout } from "@/features/digitalTwin/editor/api/layoutRepository";
import { monitoringApiBase } from "@/features/digitalTwin/editor/api/monitoringClient";
import { markProjectPublishedRevision, readProjects } from "@/features/portal/projects/projectRepository";
import { activeSessionProject, getSessionStorage, removeSessionProject, serveViewerSession, setSessionAssetOwner } from "@/features/portal/projects/projectSession.js";
import TemporaryProjectNotice from "@/features/portal/projects/TemporaryProjectNotice.jsx";
import { projectApiBase, publishProjectConfiguration } from "@/features/portal/projects/projectConfigurationApi";
import { persistImportedProject } from "@/features/portal/projects/projectPersistence.js";
import { reportSaveFailure } from "@/features/portal/projects/projectSaveDiagnostics.js";
import BuildingDetailNavigator from "@/features/digitalTwin/editor/components/BuildingDetailNavigator";
import EditorToolbar from "@/features/digitalTwin/editor/components/EditorToolbar";
import EnvironmentSettingsPanel from "@/features/digitalTwin/editor/components/EnvironmentSettingsPanel";
import EquipmentProperties from "@/features/digitalTwin/editor/components/EquipmentProperties";
import EquipmentDetailWorkspace from "@/features/digitalTwin/editor/components/EquipmentDetailWorkspace";
import FloatingPanel from "@/features/digitalTwin/editor/components/FloatingPanel";
import FloorObjectList from "@/features/digitalTwin/editor/components/FloorObjectList";
import FloorPlanNavigator from "@/features/digitalTwin/editor/components/FloorPlanNavigator";
import FloorWorkspaceCatalog from "@/features/digitalTwin/editor/components/FloorWorkspaceCatalog";
import MonitoringSettingsPanel from "@/features/digitalTwin/editor/components/MonitoringSettingsPanel";
import MonitoringEquipmentPicker from "@/features/digitalTwin/editor/components/MonitoringEquipmentPicker";
import MovementTimeline from "@/features/digitalTwin/editor/components/MovementTimeline";
import ObservationScopeSelector from "@/features/digitalTwin/editor/components/ObservationScopeSelector";
import ObjectDetailPanel from "@/features/digitalTwin/editor/components/ObjectDetailPanel";
import PropertySection from "@/features/digitalTwin/editor/components/PropertySection";
import SiteAuthoringPanel from "@/features/digitalTwin/editor/components/SiteAuthoringPanel";
import TerrainEditorPanel from "@/features/digitalTwin/editor/components/TerrainEditorPanel";
import ViewModeToggle from "@/features/digitalTwin/editor/components/ViewModeToggle";
import WorldHierarchyPanel from "@/features/digitalTwin/editor/components/WorldHierarchyPanel";
import WorldStructureProperties from "@/features/digitalTwin/editor/components/WorldStructureProperties";
import WorldWorkspaceNavigation from "@/features/digitalTwin/editor/components/WorldWorkspaceNavigation";
import { VIEW_MODES } from "@/features/digitalTwin/editor/constants/equipmentShapeTemplates";
import { EDITOR_THEMES } from "@/features/digitalTwin/editor/constants/sceneThemes";
import { getDefaultObjectVariants, OBJECT_LIBRARY_DEFINITION_MAP } from "@/features/digitalTwin/editor/constants/objectLibraryCatalog";
import {
  formatFloorOptionLabel,
  normalizeFloorDisplayGap,
  sortFloorsByLevel,
} from "@/features/digitalTwin/editor/model/floorDisplay";
import { SITE_INTERACTION_MODES } from "@/features/digitalTwin/editor/constants/siteEnvironmentTemplates";
import { intersectAreaWithSite } from "@/features/digitalTwin/editor/constants/siteEnvironmentSettings";
import { WORLD_PANEL_IDS } from "@/features/digitalTwin/editor/constants/worldPanel";
import { getWizardStepIndex, WORLD_WIZARD_STEP_IDS, WORLD_WIZARD_STEPS } from "@/features/digitalTwin/editor/constants/worldWizard";
import { EDITOR_MODES, WORLD_STRUCTURE_TEMPLATES } from "@/features/digitalTwin/editor/constants/worldStructureTemplates";
import useDigitalTwinEditorState from "@/features/digitalTwin/editor/store/useDigitalTwinEditorState";
import useEditorPreferences from "@/features/digitalTwin/editor/store/useEditorPreferences";
import useEditorTheme from "@/features/digitalTwin/editor/store/useEditorTheme";
import FloorPlan3DScene from "@/features/digitalTwin/editor/three/FloorPlan3DScene";
import EquipmentObservationScene from "@/features/digitalTwin/editor/three/EquipmentObservationScene";
import MonitoringRoiWorkspace from "@/features/digitalTwin/editor/components/MonitoringRoiWorkspace";
import FloorPlanScene from "@/features/digitalTwin/editor/three/FloorPlanScene";
import SiteOverviewScene from "@/features/digitalTwin/editor/three/SiteOverviewScene";
import { placeObjectsInArea } from "@/features/digitalTwin/editor/utils/siteAreaPlacement";
import { DEFAULT_TERRAIN_BRUSH } from "@/features/digitalTwin/editor/terrain/TerrainEditor";
import {
  appendMovementWaypoint,
  changeMovementWaypoint,
  createDefaultMovementConfig,
  insertMovementWaypoint,
  isMovableSiteObject,
  MOVEMENT_PLAYBACK_STATES,
  normalizeMovementConfig,
  removeMovementWaypoint,
  validateMovementConfig,
} from "@/features/digitalTwin/editor/model/movementPath";
import { GROUND_VIEW_MODES } from "@/features/digitalTwin/editor/model/undergroundModel";
import {
  initializeLayout,
  LAYOUT_INITIALIZATION_STATUS,
} from "@/features/digitalTwin/editor/model/layoutInitialization";
import {
  getObservationScopeDefinition,
  normalizeObservationWorkflow,
  OBSERVATION_SCOPE_TYPES,
  resolveObservationEquipmentId,
} from "@/features/digitalTwin/editor/model/observationWorkflow";
import { createLocalEquipmentAssetRecord } from "@/features/digitalTwin/editor/model/equipmentAssetFiles";
import { saveEquipmentScanFiles } from "./api/equipmentScanUpload.js";
import { getEquipmentSetup, getEquipmentSetupSaveSummary, hasEquipmentModelPreview, updateEquipmentSetup } from "@/features/digitalTwin/editor/model/equipmentSetup";

import styles from "./DigitalTwinEditorPage.module.css";

const FLOOR_PLAN_TEMPLATE_IDS = Object.freeze(
  WORLD_STRUCTURE_TEMPLATES
    .filter((template) => !template.legacyOnly && !["FLOOR_REGION", "CUSTOM_STRUCTURE"].includes(template.id))
    .map((template) => template.id),
);
const WORKSPACE_VIEWS = Object.freeze({ PLAN_2D: "PLAN_2D", SPACE_3D: "SPACE_3D" });
const WORKSPACE_MODES = Object.freeze({ PLAN: "PLAN", EQUIPMENT: "EQUIPMENT" });
const VIEW_SCOPES = Object.freeze({ FLOOR: "FLOOR", BUILDING: "BUILDING" });

function isFormTarget(target) {
  return target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement || target.isContentEditable;
}

const STEP_TRANSITION_ACTION_IDS = Object.freeze({
  CHANGE_SCOPE: "CHANGE_SCOPE",
  PLACE_BUILDING: "PLACE_BUILDING",
  SELECT_BUILDING: "SELECT_BUILDING",
  PLACE_EQUIPMENT: "PLACE_EQUIPMENT",
  SELECT_EQUIPMENT: "SELECT_EQUIPMENT",
  SAVE_AND_EXIT: "SAVE_AND_EXIT",
  CANCEL: "CANCEL",
});

function getStepTransitionPrompt({ currentStepId, targetStepId, scopeType, buildingCount, equipmentCount }) {
  if (currentStepId === targetStepId) return null;
  if (targetStepId === WORLD_WIZARD_STEP_IDS.MONITORING) {
    return equipmentCount ? null : {
      message: "월드에 배치된 설비가 없습니다. 도면·설비 단계에서 설비를 배치해 주세요.",
      actions: [{ id: STEP_TRANSITION_ACTION_IDS.PLACE_EQUIPMENT, label: "설비 배치" }, { id: STEP_TRANSITION_ACTION_IDS.CANCEL, label: "취소" }],
    };
  }
  const requiresUserBuilding = [OBSERVATION_SCOPE_TYPES.SITE, OBSERVATION_SCOPE_TYPES.BUILDING].includes(scopeType);
  if (!requiresUserBuilding || currentStepId === targetStepId) return null;

  const buildingAction = scopeType === OBSERVATION_SCOPE_TYPES.BUILDING
    ? { id: STEP_TRANSITION_ACTION_IDS.SELECT_BUILDING, label: "건축물 선택" }
    : { id: STEP_TRANSITION_ACTION_IDS.PLACE_BUILDING, label: "건축물 배치" };
  const buildingActions = scopeType === OBSERVATION_SCOPE_TYPES.SITE
    ? [
      { id: STEP_TRANSITION_ACTION_IDS.CHANGE_SCOPE, label: "관측 범위 변경" },
      buildingAction,
      { id: STEP_TRANSITION_ACTION_IDS.CANCEL, label: "취소" },
    ]
    : [
      buildingAction,
      { id: STEP_TRANSITION_ACTION_IDS.CHANGE_SCOPE, label: "관측 범위 변경" },
      { id: STEP_TRANSITION_ACTION_IDS.CANCEL, label: "취소" },
    ];

  if (currentStepId === WORLD_WIZARD_STEP_IDS.COMPOSITION
      && targetStepId === WORLD_WIZARD_STEP_IDS.FLOOR_AND_EQUIPMENT
      && buildingCount === 0) {
    return { message: "도면·설비로 이동하려면 먼저 관측할 건축물을 준비해야 합니다.", actions: buildingActions };
  }
  return null;
}

export default function DigitalTwinEditorPage({ customAssetRevision = "" }) {
  const editor = useDigitalTwinEditorState();
  const { theme, toggleTheme } = useEditorTheme();
  const { editorPreferences, setShadowEnabled } = useEditorPreferences();
  const [wizardStepId, setWizardStepId] = useState(WORLD_WIZARD_STEP_IDS.COMPOSITION);
  const [layoutInitialization, setLayoutInitialization] = useState({
    status: LAYOUT_INITIALIZATION_STATUS.LOADING,
    message: "저장된 관측 구성을 확인하는 중입니다.",
  });
  const [layoutInitializationAttempt, setLayoutInitializationAttempt] = useState(0);
  const [showObservationScopeSelector, setShowObservationScopeSelector] = useState(false);
  const [stepTransitionPrompt, setStepTransitionPrompt] = useState(null);
  const [monitoringEquipmentPickerOpen, setMonitoringEquipmentPickerOpen] = useState(false);
  const [monitoringEquipmentNotice, setMonitoringEquipmentNotice] = useState("");
  const [saveStatus, setSaveStatus] = useState("");
  const [pendingAssetUploads, setPendingAssetUploads] = useState(0);
  const [activeFloatingPanelId, setActiveFloatingPanelId] = useState(null);
  const [initialViewFramingId, setInitialViewFramingId] = useState(null);
  const [siteAreaSelection, setSiteAreaSelection] = useState(null);
  const [siteInteractionMode, setSiteInteractionMode] = useState(SITE_INTERACTION_MODES.NAVIGATE);
  const [activeSiteTemplateId, setActiveSiteTemplateId] = useState(null);
  const [activeSiteVariants, setActiveSiteVariants] = useState({});
  const [sitePlacementNotice, setSitePlacementNotice] = useState("");
  const [terrainBrush, setTerrainBrush] = useState(DEFAULT_TERRAIN_BRUSH);
  const [terrainAreaSelection, setTerrainAreaSelection] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const projectSaveControllerRef = useRef(null);
  const [isExporting, setIsExporting] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [previewChannel] = useState(() => `viewer-session:${crypto.randomUUID()}`);
  const [showOnlySelectedBuilding, setShowOnlySelectedBuilding] = useState(false);
  const [showFloorReference, setShowFloorReference] = useState(false);
  const [referenceFloorId, setReferenceFloorId] = useState(null);
  const [workspaceView, setWorkspaceView] = useState(WORKSPACE_VIEWS.PLAN_2D);
  const [workspaceMode, setWorkspaceMode] = useState(WORKSPACE_MODES.PLAN);
  const [viewScope, setViewScope] = useState(VIEW_SCOPES.FLOOR);
  const [floorDisplayGap, setFloorDisplayGap] = useState(0);
  const [equipmentTargetFloorIds, setEquipmentTargetFloorIds] = useState([]);
  const [buildingsTranslucent, setBuildingsTranslucent] = useState(false);
  const [equipmentTranslucent, setEquipmentTranslucent] = useState(true);
  const [groundViewMode, setGroundViewMode] = useState(GROUND_VIEW_MODES.VISIBLE);
  const [movementPlayback, setMovementPlayback] = useState({ status: MOVEMENT_PLAYBACK_STATES.STOPPED, currentTime: 0, revision: 0 });
  const [movementPlaybackError, setMovementPlaybackError] = useState("");
  const movementClockRef = useRef({ currentTime: 0, duration: 0, status: MOVEMENT_PLAYBACK_STATES.STOPPED, onUiTimeChange: null });
  const equipmentCameraControllerRef = useRef(null);
  const creatingSingleEquipmentRef = useRef(false);
  const equipmentWorkspaceViewRef = useRef(null);
  const buildingSaveRequestRef = useRef(0);
  const buildingReplacementPendingRef = useRef(false);
  const siteWorldCameraStateRef = useRef(null);
  const representativeSnapshotRef = useRef(null);
  const layoutReadyRef = useRef(false);
  const exitSnapshotRef = useRef(null);
  const initialSetupTouchedRef = useRef(false);
  const leavingRef = useRef(false);
  const [showExitDialog, setShowExitDialog] = useState(false);
  const hydrateLayoutRef = useRef(null);
  useEffect(() => {
    setSessionAssetOwner(activeSessionProject()?.id ?? null);
    const closePreview = serveViewerSession(previewChannel);
    return () => {
      closePreview();
      const snapshot = exitSnapshotRef.current;
      const project = activeSessionProject();
      if (snapshot && project?.id === snapshot.id) {
        if (!leavingRef.current && project.savedRevision === snapshot.revision) restoreEditorSnapshot(snapshot);
        if (!activeSessionProject()?.layout && !project.pendingSave) removeSessionProject(project.id);
      }
      setSessionAssetOwner(null);
    };
  }, [previewChannel]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const debug = window.__DIGITAL_TWIN_MOVEMENT_DEBUG__ ?? { activeRafLoops: 0, rafLoopStarts: 0 };
    debug.pageRenderCount = (debug.pageRenderCount ?? 0) + 1;
    window.__DIGITAL_TWIN_MOVEMENT_DEBUG__ = debug;
  });

  const {
    updateSiteEnvironment, resetLayout, hydrateLayout, updateBuilding, updateEquipment,
    addSiteObjectFromArea, addSiteObjectsFromArea, replaceObservationBuildingFromArea, selectSiteObject, updateSiteObject,
    duplicateSelectedSiteEntity, removeSelectedSiteObject, deleteHierarchyNode,
    selectBuilding, navigateToSite, navigateToFloor, selectFloorInBuilding,
    clearSelection, setViewMode, toggleTransformTool, setSnapSize, setGridSnapEnabled,
    setWorldStructuresLocked, undo, redo,
    selectFloorPlanTemplate, addFloorPlanStructure, updateFloorPlanStructure,
    selectFloorPlanStructure, removeSelectedFloorPlanStructure, duplicateSelectedFloorPlanStructure,
    copyFloorPlanFromFloor, applyFloorPlanToFloors, applyFloorStyleToFloors, toggleFloorPlanVisibilityFilter,
    selectSpatialEntity, setFloorFootprintMode, updateFloorFootprintVertex,
    appendFloorFootprintVertex, deleteFloorFootprintVertex, appendFloorFootprintRegion,
    appendFloorFootprintHole, deleteFloorFootprintHole, drawFloorFootprintPolygon,
    combineFloorFootprintRegions, subtractFloorFootprintRegions,
    createElevationZone, changeElevationZone, divideElevationZone,
    createRoom, changeRoom, changeSharedWall, createDoor, changeDoor, deleteDoor,
    selectFloorEquipmentTemplate, addFloorEquipment, updateFloorEquipment, selectFloorEquipment,
    removeSelectedFloorEquipment, duplicateSelectedFloorEquipment,
    addObservationPoint, updateObservationPoint, removeObservationPoint, selectObservationPoint,
    addAssetBinding, updateAssetBinding, removeAssetBinding, selectAssetBinding,
    addMonitoringDevice, updateMonitoringDevice, updateMonitoringDevices, removeMonitoringDevice, selectMonitoringDevice,
    addMonitoringBinding, updateMonitoringBinding, selectMonitoringBinding,
    configureObservationWorkflow, updateObservationViewerSettings,
    updateViewerPreset, updateEquipmentRepresentationOverride,
    setRepresentativeImage,
    updateMonitoringEquipment,
  } = editor.actions;

  const activeWizardSteps = useMemo(() => {
    const ids = editor.observationWorkflow.activeStepIds?.length
      ? editor.observationWorkflow.activeStepIds
      : WORLD_WIZARD_STEPS.map((step) => step.id);
    const scopeDefinition = getObservationScopeDefinition(editor.observationWorkflow.scopeType);
    return ids.map((id, index) => {
      const step = WORLD_WIZARD_STEPS.find((item) => item.id === id);
      if (!step) return null;
      const scopeLabel = editor.observationWorkflow.scopeType === OBSERVATION_SCOPE_TYPES.BUILDING && id === WORLD_WIZARD_STEP_IDS.COMPOSITION
        ? "건물·층 설정"
        : editor.observationWorkflow.scopeType === OBSERVATION_SCOPE_TYPES.MULTI_EQUIPMENT && id === WORLD_WIZARD_STEP_IDS.FLOOR_AND_EQUIPMENT
          ? "설비 선택·배치"
          : scopeDefinition.stepLabels[index] ?? step.shortLabel;
      return { ...step, shortLabel: scopeLabel };
    }).filter(Boolean);
  }, [editor.observationWorkflow.activeStepIds, editor.observationWorkflow.scopeType]);
  const wizardStepIndex = Math.max(0, activeWizardSteps.findIndex((step) => step.id === wizardStepId));
  const wizardStep = activeWizardSteps[wizardStepIndex] ?? WORLD_WIZARD_STEPS[getWizardStepIndex(wizardStepId)];
  const isCompositionStep = wizardStepId === WORLD_WIZARD_STEP_IDS.COMPOSITION;
  const isFloorWorkspaceStep = wizardStepId === WORLD_WIZARD_STEP_IDS.FLOOR_AND_EQUIPMENT;
  const isMonitoringStep = wizardStepId === WORLD_WIZARD_STEP_IDS.MONITORING;
  const isEquipmentSpace = [OBSERVATION_SCOPE_TYPES.SINGLE_EQUIPMENT, OBSERVATION_SCOPE_TYPES.MULTI_EQUIPMENT].includes(editor.observationWorkflow.scopeType);
  const monitoringEquipmentId = resolveObservationEquipmentId(editor.observationWorkflow, editor.allMonitoringEquipment);
  const monitoringEquipment = editor.allMonitoringEquipment.find((item) => item.id === monitoringEquipmentId) ?? null;
  const initialViewFraming = Boolean(initialViewFramingId && isMonitoringStep
    && initialViewFramingId === monitoringEquipmentId && getEquipmentSetup(monitoringEquipment, editor.equipmentAssetBindings).currentStep === "REVIEW");
  const userBuildings = useMemo(() => editor.buildings.filter((building) => !building.systemHost), [editor.buildings]);
  const isBuildingObservationMode = isCompositionStep
    && editor.observationWorkflow.scopeType === OBSERVATION_SCOPE_TYPES.BUILDING;
  const isEmptyBuildingObservation = isBuildingObservationMode && userBuildings.length === 0;
  const focusedBuilding = editor.selectedBuilding ?? editor.currentBuilding ?? userBuildings[0] ?? editor.buildings[0] ?? null;
  const selectedBuildingId = focusedBuilding?.id ?? null;
  const buildingFloors = useMemo(
    () => sortFloorsByLevel(editor.floors.filter((floor) => floor.parentId === focusedBuilding?.id)),
    [editor.floors, focusedBuilding?.id],
  );
  const selectedFloor = editor.currentFloor?.parentId === focusedBuilding?.id
    ? editor.currentFloor
    : buildingFloors.find((floor) => Number(floor.level) === 1) ?? buildingFloors[0] ?? null;
  const floorTerrainEnvironment = useMemo(() => getFloorTerrainEnvironment(editor.activeFloorSpatialPlan, editor.siteEnvironment), [editor.activeFloorSpatialPlan, editor.siteEnvironment]);
  const editingFloorTerrain = isFloorWorkspaceStep && activeFloatingPanelId === WORLD_PANEL_IDS.TERRAIN && Boolean(selectedFloor);
  const aboveGroundFloorCount = buildingFloors.filter((floor) => Number(floor.level) > 0).length;
  const selectedMovableObject = isMovableSiteObject(editor.selectedSiteObject) ? editor.selectedSiteObject : null;
  const referenceFloor = useMemo(() => (
    buildingFloors.find((floor) => floor.id === referenceFloorId && floor.id !== selectedFloor?.id)
    ?? buildingFloors.find((floor) => floor.id !== selectedFloor?.id)
    ?? null
  ), [buildingFloors, referenceFloorId, selectedFloor?.id]);
  const referenceFloorStructures = useMemo(
    () => referenceFloor ? editor.floorPlansById[referenceFloor.id]?.structures ?? [] : [],
    [editor.floorPlansById, referenceFloor],
  );
  const currentFloorSpaces = editor.floorPlanStructures.filter((item) => ["ROOM", "CORRIDOR"].includes(item.type));
  const buildingFloorPlanStructures = useMemo(() => {
    const floorStructures = buildingFloors.flatMap((floor) => (
      (editor.floorPlansById[floor.id]?.structures ?? []).map((structure) => ({
        ...structure,
        floorId: structure.floorId ?? floor.id,
      }))
    ));
    const verticalStructures = editor.verticalStructuresByBuildingId[focusedBuilding?.id] ?? [];
    return [...floorStructures, ...verticalStructures];
  }, [buildingFloors, editor.floorPlansById, editor.verticalStructuresByBuildingId, focusedBuilding?.id]);
  const hasSiteSelection = Boolean(editor.selectedBuilding || editor.selectedSiteObject);
  const activeWorkspaceSelection = workspaceMode === WORKSPACE_MODES.PLAN ? editor.selectedFloorPlanStructure : editor.selectedFloorEquipment;
  const hasTransformSelection = isCompositionStep
    ? hasSiteSelection
    : isMonitoringStep
      ? Boolean(editor.selectedSensorBinding)
      : Boolean(isFloorWorkspaceStep && activeWorkspaceSelection);
  const handleFloorDisplayGapChange = useCallback((value) => {
    const nextGap = normalizeFloorDisplayGap(value);
    setFloorDisplayGap(nextGap);
    if (nextGap > 0) setViewScope(VIEW_SCOPES.BUILDING);
  }, []);
  const handleMovementEditStart = useCallback(() => {
    if (!editor.selectedSiteObjectId || !editor.selectedSiteObject) return;
    if (siteInteractionMode === SITE_INTERACTION_MODES.EDIT_MOVEMENT_PATH) {
      setSiteInteractionMode(SITE_INTERACTION_MODES.NAVIGATE);
      return;
    }
    const movement = editor.selectedSiteObject.movement
      ? normalizeMovementConfig(editor.selectedSiteObject.movement, editor.selectedSiteObject.position)
      : createDefaultMovementConfig(editor.selectedSiteObject.position);
    updateSiteObject(editor.selectedSiteObjectId, { movement: { ...movement, enabled: true } });
    setSiteInteractionMode(SITE_INTERACTION_MODES.EDIT_MOVEMENT_PATH);
    setMovementPlaybackError("");
    setMovementPlayback((current) => ({ ...current, status: MOVEMENT_PLAYBACK_STATES.PAUSED, currentTime: 0, revision: current.revision + 1 }));
  }, [editor.selectedSiteObject, editor.selectedSiteObjectId, siteInteractionMode, updateSiteObject]);
  const handleMovementEditComplete = useCallback(() => {
    setSiteInteractionMode(SITE_INTERACTION_MODES.NAVIGATE);
  }, []);
  const handleMovementWaypointAdd = useCallback((point) => {
    if (!editor.selectedSiteObjectId || !editor.selectedSiteObject) return;
    updateSiteObject(editor.selectedSiteObjectId, {
      movement: appendMovementWaypoint(editor.selectedSiteObject.movement, point, editor.selectedSiteObject.position),
    });
    setMovementPlaybackError("");
  }, [editor.selectedSiteObject, editor.selectedSiteObjectId, updateSiteObject]);
  const handleMovementWaypointChange = useCallback((waypointId, point) => {
    if (!editor.selectedSiteObjectId || !editor.selectedSiteObject) return;
    updateSiteObject(editor.selectedSiteObjectId, {
      movement: changeMovementWaypoint(editor.selectedSiteObject.movement, waypointId, point),
    });
    setMovementPlaybackError("");
  }, [editor.selectedSiteObject, editor.selectedSiteObjectId, updateSiteObject]);
  const handleMovementWaypointInsert = useCallback((index, point) => {
    if (!editor.selectedSiteObjectId || !editor.selectedSiteObject) return;
    updateSiteObject(editor.selectedSiteObjectId, { movement: insertMovementWaypoint(editor.selectedSiteObject.movement, index, point, editor.selectedSiteObject.position) });
    setMovementPlaybackError("");
  }, [editor.selectedSiteObject, editor.selectedSiteObjectId, updateSiteObject]);
  const handleMovementWaypointDelete = useCallback((waypointId) => {
    if (!editor.selectedSiteObjectId || !editor.selectedSiteObject) return;
    const result = removeMovementWaypoint(editor.selectedSiteObject.movement, waypointId);
    if (!result.removed) {
      setMovementPlaybackError("경로에는 경유점이 2개 이상 필요합니다.");
      return;
    }
    updateSiteObject(editor.selectedSiteObjectId, { movement: result.config });
    setMovementPlaybackError("");
  }, [editor.selectedSiteObject, editor.selectedSiteObjectId, updateSiteObject]);
  const handleMovementPlaybackChange = useCallback((nextPlayback) => {
    const object = editor.selectedSiteObject;
    if (nextPlayback.status === MOVEMENT_PLAYBACK_STATES.PLAYING) {
      if (!object || !isMovableSiteObject(object)) {
        setMovementPlaybackError("재생할 차량 또는 사람을 선택하세요.");
        return;
      }
      const validation = validateMovementConfig(object.movement);
      if (!validation.valid) {
        setMovementPlaybackError(validation.message);
        return;
      }
      if (!object.movement.enabled) updateSiteObject(object.id, { movement: { ...object.movement, enabled: true } });
      setMovementPlaybackError("");
      setMovementPlayback((current) => ({
        ...nextPlayback,
        objectId: object.id,
        currentTime: current.objectId && current.objectId !== object.id ? 0 : nextPlayback.currentTime,
      }));
      return;
    }
    setMovementPlaybackError("");
    setMovementPlayback((current) => ({ ...nextPlayback, objectId: current.objectId ?? object?.id ?? null }));
  }, [editor.selectedSiteObject, updateSiteObject]);
  const sitePlacementPlan = useMemo(() => {
    const definition = OBJECT_LIBRARY_DEFINITION_MAP[activeSiteTemplateId];
    if (!siteAreaSelection || !definition) return null;
    const area = intersectAreaWithSite(siteAreaSelection, editor.siteEnvironment);
    return area ? placeObjectsInArea({ area, object: definition, gridEnabled: editor.gridSettings.enabled, cellSize: area.cellSize ?? editor.gridSettings.baseSize }) : null;
  }, [activeSiteTemplateId, editor.gridSettings.baseSize, editor.gridSettings.enabled, editor.siteEnvironment, siteAreaSelection]);

  useEffect(() => {
    hydrateLayoutRef.current = hydrateLayout;
  }, [hydrateLayout]);

  useEffect(() => {
    let cancelled = false;
    async function initializeEditor() {
      const result = await initializeLayout({ storage: getSessionStorage() });
      if (cancelled) return;
      if (result.status !== LAYOUT_INITIALIZATION_STATUS.ERROR && !exitSnapshotRef.current) exitSnapshotRef.current = captureEditorSnapshot();
      if (result.status === LAYOUT_INITIALIZATION_STATUS.SUCCESS) {
        try {
          const hydrated = hydrateLayoutRef.current(result.layout);
          if (!hydrated) throw new Error("저장된 관측 구성의 구조가 올바르지 않습니다.");
          const workflow = normalizeObservationWorkflow(result.layout.observationWorkflow, { legacyLayout: !result.layout.observationWorkflow });
          setWizardStepId(workflow.activeStepIds[0] ?? WORLD_WIZARD_STEP_IDS.COMPOSITION);
          layoutReadyRef.current = true;
          setLayoutInitialization({ status: LAYOUT_INITIALIZATION_STATUS.SUCCESS, message: "관측 구성을 불러왔습니다." });
          return;
        } catch {
          setLayoutInitialization({ status: LAYOUT_INITIALIZATION_STATUS.ERROR, message: "저장된 관측 구성의 일부가 손상되었습니다. 기존 데이터는 삭제되지 않았습니다." });
          return;
        }
      }
      if (result.status === LAYOUT_INITIALIZATION_STATUS.ERROR) {
        setLayoutInitialization({ status: result.status, message: result.message });
        return;
      }
      layoutReadyRef.current = true;
      setLayoutInitialization({ status: LAYOUT_INITIALIZATION_STATUS.EMPTY, message: "저장된 구성이 없어 새 관측 범위를 선택합니다." });
    }
    void initializeEditor();
    return () => { cancelled = true; };
  }, [layoutInitializationAttempt]);

  useEffect(() => {
    if (!editor.observationWorkflow.configured) return;
    if (editor.observationWorkflow.activeStepIds.includes(wizardStepId)) return;
    const timer = window.setTimeout(() => {
      setWizardStepId(editor.observationWorkflow.activeStepIds[0] ?? WORLD_WIZARD_STEP_IDS.MONITORING);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [editor.observationWorkflow.activeStepIds, editor.observationWorkflow.configured, wizardStepId]);

  useEffect(() => {
    if (!isMonitoringStep || !editor.observationWorkflow.configured) return undefined;
    const equipmentId = monitoringEquipment?.monitoringSource === "FLOOR" ? monitoringEquipment.id : null;
    if (equipmentId === editor.selectedFloorEquipmentId) return undefined;
    const timer = window.setTimeout(() => selectFloorEquipment(equipmentId), 0);
    return () => window.clearTimeout(timer);
  }, [editor.observationWorkflow.configured, editor.selectedFloorEquipmentId, isMonitoringStep, monitoringEquipment, selectFloorEquipment]);

  useEffect(() => {
    if (!layoutReadyRef.current) return undefined;
    const timer = window.setTimeout(() => {
      try {
        if (!leavingRef.current && !projectSaveControllerRef.current) saveLayout(editor.layoutDocument);
      } catch {
        // The manual save status remains the user-facing recovery path.
      }
    }, 700);
    return () => window.clearTimeout(timer);
  }, [editor.layoutDocument]);

  useEffect(() => {
    const pendingTemplateId = sessionStorage.getItem("digital-twin:pending-custom-template");
    if (!pendingTemplateId || !OBJECT_LIBRARY_DEFINITION_MAP[pendingTemplateId]) return;
    const timer = window.setTimeout(() => {
      sessionStorage.removeItem("digital-twin:pending-custom-template");
      setWizardStepId(WORLD_WIZARD_STEP_IDS.COMPOSITION);
      setActiveFloatingPanelId(WORLD_PANEL_IDS.OBJECTS);
      setActiveSiteTemplateId(pendingTemplateId);
      setActiveSiteVariants(getDefaultObjectVariants(OBJECT_LIBRARY_DEFINITION_MAP[pendingTemplateId]));
      setSiteInteractionMode(SITE_INTERACTION_MODES.PLACE_OBJECT);
      navigateToSite();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [customAssetRevision, navigateToSite]);

  useEffect(() => {
    editor.buildings.forEach((building) => {
      if (!building.customAssetId || building.customAssetAutoUpdate === false) return;
      const customAsset = getRuntimeCustomAsset(building.customAssetId);
      if (!customAsset || customAsset.status !== "ready") return;
      if (
        customAsset.revision === building.customAssetRevision
        && customAsset.updatedAt === building.customAssetSnapshot?.updatedAt
      ) return;
      const scale = building.customAssetScale ?? {
        x: building.parameters.width / Math.max(0.01, building.customAssetSnapshot?.bounds?.width ?? customAsset.bounds.width),
        y: 1,
        z: building.parameters.depth / Math.max(0.01, building.customAssetSnapshot?.bounds?.depth ?? customAsset.bounds.depth),
      };
      updateBuilding(building.id, {
        customAssetRevision: customAsset.revision,
        customAssetSnapshot: structuredClone(customAsset),
        customAssetScale: scale,
        parameters: {
          width: customAsset.bounds.width * scale.x,
          depth: customAsset.bounds.depth * scale.z,
          floorCount: customAsset.metrics.floorCount,
          floorHeight: customAsset.levels?.[0]?.height ?? customAsset.sections[0]?.floorHeight ?? building.parameters.floorHeight,
        },
      });
    });
  }, [customAssetRevision, editor.buildings, updateBuilding]);

  useEffect(() => {
    const syncEquipment = (equipment, update) => {
      if (!equipment.customAssetId) return;
      const customAsset = getRuntimeCustomAsset(equipment.customAssetId);
      if (!customAsset || customAsset.status !== "ready" || (customAsset.revision === equipment.customAssetRevision && customAsset.updatedAt === equipment.customAssetSnapshot?.updatedAt)) return;
      update(equipment.id, { customAssetRevision: customAsset.revision, customAssetSnapshot: structuredClone(customAsset) });
    };
    editor.equipmentInstances.forEach((equipment) => syncEquipment(equipment, updateEquipment));
    editor.allFloorEquipment.forEach((equipment) => syncEquipment(equipment, updateFloorEquipment));
    editor.siteObjects.forEach((equipment) => syncEquipment(equipment, updateSiteObject));
  }, [customAssetRevision, editor.allFloorEquipment, editor.equipmentInstances, editor.siteObjects, updateEquipment, updateFloorEquipment, updateSiteObject]);

  useEffect(() => {
    if (!isCompositionStep || !hasUnsavedChanges) return undefined;
    const requestId = ++buildingSaveRequestRef.current;
    const timerId = window.setTimeout(() => {
      if (leavingRef.current) return;
      setIsSaving(true);
      try {
        const payload = saveLayout(editor.layoutDocument);
        if (requestId === buildingSaveRequestRef.current) {
          setHasUnsavedChanges(false);
          setSaveStatus(`구성에 반영됨 · ${new Date(payload.savedAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}`);
        }
      } catch {
        if (requestId === buildingSaveRequestRef.current) setSaveStatus("건축물 설정을 자동 저장하지 못했습니다");
      } finally {
        if (requestId === buildingSaveRequestRef.current) setIsSaving(false);
      }
    }, 350);
    return () => window.clearTimeout(timerId);
  }, [editor.layoutDocument, hasUnsavedChanges, isCompositionStep]);

  const resetSiteInteraction = useCallback((mode = SITE_INTERACTION_MODES.NAVIGATE) => {
    setSiteInteractionMode(mode);
    setActiveSiteTemplateId(null);
    setActiveSiteVariants({});
    setSiteAreaSelection(null);
    setSitePlacementNotice("");
  }, []);
  const clearSitePlacement = useCallback(() => {
    resetSiteInteraction();
    selectBuilding(null);
    selectSiteObject(null);
    setShowOnlySelectedBuilding(false);
  }, [resetSiteInteraction, selectBuilding, selectSiteObject]);
  const clearFloorPlacement = useCallback(() => {
    selectFloorPlanTemplate(null);
    selectFloorEquipmentTemplate(null);
  }, [selectFloorEquipmentTemplate, selectFloorPlanTemplate]);
  const handleSiteEnvironmentChange = useCallback((changes) => {
    const next = { ...editor.siteEnvironment, ...changes };
    setSiteAreaSelection((current) => current ? intersectAreaWithSite(current, next) : null);
    updateSiteEnvironment(changes);
  }, [editor.siteEnvironment, updateSiteEnvironment]);
  const handleSiteInteractionModeChange = useCallback((mode) => {
    resetSiteInteraction(mode);
    selectBuilding(null);
    selectSiteObject(null);
    setShowOnlySelectedBuilding(false);
    setActiveFloatingPanelId(null);
  }, [resetSiteInteraction, selectBuilding, selectSiteObject]);
  const handleFloatingPanelChange = useCallback((panelId) => {
    setInitialViewFramingId(null);
    if (isCompositionStep && siteInteractionMode === SITE_INTERACTION_MODES.PLACE_OBJECT) clearSitePlacement();
    if (isCompositionStep && panelId === WORLD_PANEL_IDS.TERRAIN) {
      resetSiteInteraction(SITE_INTERACTION_MODES.EDIT_TERRAIN);
      selectBuilding(null);
      selectSiteObject(null);
      setShowOnlySelectedBuilding(false);
    } else if (isCompositionStep && siteInteractionMode === SITE_INTERACTION_MODES.EDIT_TERRAIN) {
      resetSiteInteraction();
    }
    if (isFloorWorkspaceStep && panelId !== WORLD_PANEL_IDS.OBJECTS) clearFloorPlacement();
    setActiveFloatingPanelId(panelId);
  }, [clearFloorPlacement, clearSitePlacement, isCompositionStep, isFloorWorkspaceStep, resetSiteInteraction, selectBuilding, selectSiteObject, siteInteractionMode]);
  const handleFloatingPanelClose = useCallback(() => {
    if (isCompositionStep && siteInteractionMode === SITE_INTERACTION_MODES.EDIT_TERRAIN) resetSiteInteraction();
    setActiveFloatingPanelId(null);
  }, [isCompositionStep, resetSiteInteraction, siteInteractionMode]);
  const startInitialViewFraming = useCallback((equipmentId) => {
    setInitialViewFramingId(equipmentId);
    setActiveFloatingPanelId(null);
  }, []);
  const finishInitialViewFraming = useCallback((save) => {
    const controller = equipmentCameraControllerRef.current;
    if (save && initialViewFramingId && controller?.equipmentId === initialViewFramingId && controller.ready()) {
      updateViewerPreset({ equipmentViews: {
        ...editor.viewerPreset?.equipmentViews,
        [initialViewFramingId]: controller.capture(),
      } });
    } else if (!save && controller?.equipmentId === initialViewFramingId && controller.ready()) {
      const savedView = editor.viewerPreset?.equipmentViews?.[initialViewFramingId];
      if (savedView) controller.preview(savedView);
      else controller.fit();
    }
    setInitialViewFramingId(null);
    setActiveFloatingPanelId(WORLD_PANEL_IDS.DETAILS);
  }, [editor.viewerPreset?.equipmentViews, initialViewFramingId, updateViewerPreset]);
  const handleCompositionViewModeChange = useCallback((mode) => {
    if (siteInteractionMode === SITE_INTERACTION_MODES.PLACE_OBJECT) clearSitePlacement();
    setViewMode(mode);
  }, [clearSitePlacement, setViewMode, siteInteractionMode]);
  const handleUndo = useCallback(() => {
    if (isCompositionStep && siteInteractionMode === SITE_INTERACTION_MODES.PLACE_OBJECT) clearSitePlacement();
    if (isFloorWorkspaceStep) clearFloorPlacement();
    undo();
  }, [clearFloorPlacement, clearSitePlacement, isCompositionStep, isFloorWorkspaceStep, siteInteractionMode, undo]);
  const handleRedo = useCallback(() => {
    if (isCompositionStep && siteInteractionMode === SITE_INTERACTION_MODES.PLACE_OBJECT) clearSitePlacement();
    if (isFloorWorkspaceStep) clearFloorPlacement();
    redo();
  }, [clearFloorPlacement, clearSitePlacement, isCompositionStep, isFloorWorkspaceStep, redo, siteInteractionMode]);
  const handleSiteTemplateSelect = useCallback((templateId) => {
    if (templateId === CUSTOM_BUILDING_CREATE_ID) {
      navigateToAppRoute("/custom/buildings");
      return;
    }
    if (templateId === CUSTOM_EQUIPMENT_CREATE_ID) {
      navigateToAppRoute("/custom/equipment");
      return;
    }
    const definition = OBJECT_LIBRARY_DEFINITION_MAP[templateId];
    const defaultVariants = getDefaultObjectVariants(definition);
    if (isBuildingObservationMode && definition?.createsBuilding) {
      if (buildingReplacementPendingRef.current) return;
      const replacing = userBuildings.length > 0;
      if (replacing && editor.observationBuildingHasEdits && !window.confirm("기존 건축물의 편집 내용은 저장되지 않습니다. 건축물을 교체하시겠습니까?")) return;
      buildingReplacementPendingRef.current = true;
      const area = { center: { x: 0, z: 0 }, width: definition.width, depth: definition.depth };
      const buildingId = replacing
        ? replaceObservationBuildingFromArea(area, templateId, defaultVariants)
        : addSiteObjectFromArea(templateId, area, defaultVariants);
      if (buildingId) {
        setActiveSiteTemplateId(null);
        setActiveSiteVariants({});
        setSiteInteractionMode(SITE_INTERACTION_MODES.NAVIGATE);
        setSitePlacementNotice(replacing ? "건축물과 부지를 교체했습니다." : "건축물 크기에 맞춰 부지를 자동 생성했습니다.");
        setActiveFloatingPanelId(WORLD_PANEL_IDS.DETAILS);
      }
      window.setTimeout(() => { buildingReplacementPendingRef.current = false; }, 300);
      return;
    }
    const same = siteInteractionMode === SITE_INTERACTION_MODES.PLACE_OBJECT && activeSiteTemplateId === templateId;
    setActiveSiteTemplateId(same ? null : templateId);
    setActiveSiteVariants(same ? {} : defaultVariants);
    setSiteInteractionMode(same ? SITE_INTERACTION_MODES.NAVIGATE : SITE_INTERACTION_MODES.PLACE_OBJECT);
    setSitePlacementNotice("");
    selectBuilding(null);
    selectSiteObject(null);
    setShowOnlySelectedBuilding(false);
  }, [activeSiteTemplateId, addSiteObjectFromArea, editor.observationBuildingHasEdits, isBuildingObservationMode, replaceObservationBuildingFromArea, selectBuilding, selectSiteObject, siteInteractionMode, userBuildings.length]);
  const handleSiteTemplatePlace = useCallback((templateId, area, variants = activeSiteVariants) => {
    const id = templateId && area ? addSiteObjectFromArea(templateId, area, variants) : null;
    if (!id) return;
    selectBuilding(null);
    selectSiteObject(null);
    setShowOnlySelectedBuilding(false);
    setSitePlacementNotice("오브젝트 1개를 배치했습니다.");
  }, [activeSiteVariants, addSiteObjectFromArea, selectBuilding, selectSiteObject]);
  const completeAreaPlacement = useCallback((templateId, area, variants = activeSiteVariants) => {
    if (!templateId || !area) return null;
    const result = addSiteObjectsFromArea(templateId, area, variants);
    setSitePlacementNotice(result.canPlace ? `${result.count}개 오브젝트를 배치했습니다.` : result.message);
    if (result.canPlace) {
      selectBuilding(null);
      selectSiteObject(null);
      setShowOnlySelectedBuilding(false);
      setSiteAreaSelection(null);
    }
    return result;
  }, [activeSiteVariants, addSiteObjectsFromArea, selectBuilding, selectSiteObject]);
  const handleSiteBuildingSelect = useCallback((buildingId) => {
    resetSiteInteraction();
    selectBuilding(buildingId);
    if (!buildingId) setShowOnlySelectedBuilding(false);
    setActiveFloatingPanelId(buildingId ? WORLD_PANEL_IDS.DETAILS : null);
  }, [resetSiteInteraction, selectBuilding]);
  const handleSiteObjectSelect = useCallback((objectId) => {
    resetSiteInteraction();
    selectSiteObject(objectId);
    setShowOnlySelectedBuilding(false);
    setActiveFloatingPanelId(objectId ? WORLD_PANEL_IDS.DETAILS : null);
  }, [resetSiteInteraction, selectSiteObject]);
  const handleBuildingChange = useCallback((changes) => {
    if (!selectedBuildingId) return;
    updateBuilding(selectedBuildingId, changes);
    setHasUnsavedChanges(true);
  }, [selectedBuildingId, updateBuilding]);
  const handleAdjacentBuilding = useCallback((offset) => {
    const index = editor.buildings.findIndex((item) => item.id === selectedBuildingId);
    const next = editor.buildings[index + offset];
    if (next) handleSiteBuildingSelect(next.id);
  }, [editor.buildings, handleSiteBuildingSelect, selectedBuildingId]);
  const handleDeleteSiteSelection = useCallback(() => {
    if (editor.selectedSiteObject) removeSelectedSiteObject();
    else if (editor.selectedBuilding) deleteHierarchyNode(editor.selectedBuilding.id);
    setShowOnlySelectedBuilding(false);
    setActiveFloatingPanelId(null);
  }, [deleteHierarchyNode, editor.selectedBuilding, editor.selectedSiteObject, removeSelectedSiteObject]);

  const handlePlanAdd = useCallback((templateId, position) => {
    return addFloorPlanStructure(templateId, position, { buildingId: focusedBuilding?.id, floorId: selectedFloor?.id });
  }, [addFloorPlanStructure, focusedBuilding?.id, selectedFloor?.id]);
  const handlePlanSelect = useCallback((id) => {
    selectFloorPlanTemplate(null);
    if (id) setWorkspaceMode(WORKSPACE_MODES.PLAN);
    selectFloorPlanStructure(id);
    setActiveFloatingPanelId(id ? WORLD_PANEL_IDS.DETAILS : WORLD_PANEL_IDS.OBJECTS);
  }, [selectFloorPlanStructure, selectFloorPlanTemplate]);
  const handleSpatialSelect = useCallback((entity) => {
    selectFloorPlanTemplate(null);
    selectFloorPlanStructure(null);
    selectSpatialEntity(entity);
    if (entity) setWorkspaceMode(WORKSPACE_MODES.PLAN);
    setActiveFloatingPanelId(WORLD_PANEL_IDS.OBJECTS);
  }, [selectFloorPlanStructure, selectFloorPlanTemplate, selectSpatialEntity]);
  const handlePlanChange = useCallback((changes) => {
    if (editor.selectedFloorPlanStructureId) updateFloorPlanStructure(editor.selectedFloorPlanStructureId, changes);
  }, [editor.selectedFloorPlanStructureId, updateFloorPlanStructure]);
  const handleFloorEquipmentAdd = useCallback((templateId, position) => {
    const targetFloorIds = [...new Set([selectedFloor?.id, ...equipmentTargetFloorIds].filter(Boolean))];
    return addFloorEquipment(templateId, position, { floorId: selectedFloor?.id, targetFloorIds });
  }, [addFloorEquipment, equipmentTargetFloorIds, selectedFloor?.id]);
  const handleFloorEquipmentSelect = useCallback((id) => {
    selectFloorPlanTemplate(null);
    selectFloorEquipmentTemplate(null);
    if (id) setWorkspaceMode(WORKSPACE_MODES.EQUIPMENT);
    selectFloorEquipment(id);
    if (id && [OBSERVATION_SCOPE_TYPES.SINGLE_EQUIPMENT, OBSERVATION_SCOPE_TYPES.MULTI_EQUIPMENT].includes(editor.observationWorkflow.scopeType)) {
      updateObservationViewerSettings({
        equipmentIds: [...new Set([...(editor.observationWorkflow.viewerSettings?.equipmentIds ?? []), id])],
        activeEquipmentId: id,
      });
    }
    setActiveFloatingPanelId(id ? WORLD_PANEL_IDS.DETAILS : WORLD_PANEL_IDS.OBJECTS);
  }, [editor.observationWorkflow.scopeType, editor.observationWorkflow.viewerSettings?.equipmentIds, selectFloorEquipment, selectFloorEquipmentTemplate, selectFloorPlanTemplate, updateObservationViewerSettings]);
  const handleFloorEquipmentChange = useCallback((changes) => {
    if (editor.selectedFloorEquipmentId) updateFloorEquipment(editor.selectedFloorEquipmentId, changes);
  }, [editor.selectedFloorEquipmentId, updateFloorEquipment]);
  const handleMonitoringEquipmentAdd = useCallback((templateId) => {
    const floorId = selectedFloor?.id ?? editor.currentFloor?.id;
    if (!floorId) {
      setMonitoringEquipmentNotice("설비를 담을 기본 작업 공간을 준비하지 못했습니다. 관측 범위를 다시 선택해 주세요.");
      return null;
    }
    const spacing = Math.max(2, Number(editor.gridSettings.baseSize) || 1);
    const [equipmentId] = addFloorEquipment(templateId, { x: editor.allFloorEquipment.length * spacing, y: 0, z: 0 }, { floorId });
    if (!equipmentId) {
      setMonitoringEquipmentNotice("선택한 설비를 등록하지 못했습니다.");
      return null;
    }
    selectFloorEquipment(equipmentId);
    updateObservationViewerSettings({
      equipmentIds: [...new Set([...(editor.observationWorkflow.viewerSettings?.equipmentIds ?? []), equipmentId])],
      activeEquipmentId: equipmentId,
    });
    setActiveFloatingPanelId(WORLD_PANEL_IDS.DETAILS);
    setMonitoringEquipmentNotice("관측 설비를 등록했습니다.");
    setMonitoringEquipmentPickerOpen(false);
    return equipmentId;
  }, [addFloorEquipment, editor.allFloorEquipment.length, editor.currentFloor?.id, editor.gridSettings.baseSize, editor.observationWorkflow.viewerSettings?.equipmentIds, selectFloorEquipment, selectedFloor?.id, updateObservationViewerSettings]);
  useEffect(() => {
    if (editor.observationWorkflow.scopeType !== OBSERVATION_SCOPE_TYPES.SINGLE_EQUIPMENT || editor.allMonitoringEquipment.length) {
      creatingSingleEquipmentRef.current = false;
      return;
    }
    if (!layoutReadyRef.current || !editor.currentFloor?.id || creatingSingleEquipmentRef.current) return;
    creatingSingleEquipmentRef.current = true;
    const equipmentId = handleMonitoringEquipmentAdd("CABINET_SINGLE");
    if (!equipmentId) {
      creatingSingleEquipmentRef.current = false;
      return;
    }
    updateFloorEquipment(equipmentId, { name: "", enclosure: { enabled: false }, metadata: { initialModelPending: true, exteriorSelected: false } });
  }, [editor.allMonitoringEquipment.length, editor.currentFloor?.id, editor.observationWorkflow.scopeType, handleMonitoringEquipmentAdd, updateFloorEquipment]);
  const handleMonitoringAssetFiles = useCallback(async (equipmentId, files, { preserveExterior = true, scanSlot = null, bindingId = null, primaryFilePath = null, relatedOnly = false } = {}) => {
    const equipment = editor.allMonitoringEquipment.find((item) => item.id === equipmentId);
    const composition = equipment?.metadata?.modelComposition;
    const showExterior = composition === "SHAPE" || composition === "BOTH" || !composition && preserveExterior;
    const showScan = composition !== "SHAPE";
    setPendingAssetUploads((count) => count + 1);
    try {
      const existingBinding = editor.equipmentAssetBindings.find((item) => item.id === bindingId);
      const prepared = await saveEquipmentScanFiles({ equipmentId, files, existingBinding, primaryFilePath, relatedOnly });
      const id = prepared.append ? existingBinding.id : addAssetBinding(equipmentId, {
        ...prepared.bindingChanges,
        name: prepared.primary.name,
        fileName: prepared.primary.name,
        displayMode: showScan ? showExterior ? "COMPARE" : "ACTUAL" : "PROXY",
        includeProxy: showExterior,
        scanSlot,
      });
      if (prepared.append) updateAssetBinding(id, prepared.bindingChanges);
      const message = `${prepared.append ? "관련 파일을 추가했습니다. 모델의 위치와 크기는 유지됩니다." : "스캔 파일을 연결했습니다."}${prepared.resources.warnings.length ? ` ${prepared.resources.warnings.join(" · ")}` : ""}`;
      setMonitoringEquipmentNotice(message);
      return { id, message };
    } catch (error) {
      const message = error.message || "파일을 저장하지 못했습니다. 브라우저 저장소 권한을 확인하세요.";
      setMonitoringEquipmentNotice(message);
      return { id: null, message };
    } finally {
      setPendingAssetUploads((count) => count - 1);
    }
  }, [addAssetBinding, updateAssetBinding, editor.allMonitoringEquipment, editor.equipmentAssetBindings]);
  const handleMonitoringNewAssetFiles = useCallback(async (files) => {
    const prepared = createLocalEquipmentAssetRecord(files);
    if (!prepared.ok) {
      setMonitoringEquipmentNotice(prepared.message);
      return;
    }
    const models = Array.from(files).filter((file) => /\.(obj|ply)$/i.test(file.name));
    if (models.length !== 1) {
      setMonitoringEquipmentNotice("OBJ 또는 PLY 모델 한 개와 관련 MTL·이미지 파일을 선택하세요.");
      return;
    }
    const equipmentId = handleMonitoringEquipmentAdd("CABINET_SINGLE");
    if (!equipmentId) return;
    updateFloorEquipment(equipmentId, { name: prepared.primary.name.replace(/\.[^.]+$/, "") || "사용자 설비" });
    await handleMonitoringAssetFiles(equipmentId, files, { preserveExterior: false });
  }, [handleMonitoringAssetFiles, handleMonitoringEquipmentAdd, updateFloorEquipment]);
  const handleMonitoringEquipmentSelect = useCallback((equipmentId) => {
    setInitialViewFramingId(null);
    selectAssetBinding(null);
    selectObservationPoint(null);
    selectMonitoringDevice(null);
    selectMonitoringBinding(null);
    updateObservationViewerSettings({ activeEquipmentId: equipmentId });
    setActiveFloatingPanelId(WORLD_PANEL_IDS.DETAILS);
    setMonitoringEquipmentPickerOpen(false);
  }, [selectAssetBinding, selectMonitoringBinding, selectMonitoringDevice, selectObservationPoint, updateObservationViewerSettings]);
  const handleMonitoringEquipmentChange = useCallback((changes) => {
    if (monitoringEquipmentId) updateMonitoringEquipment(monitoringEquipmentId, changes);
  }, [monitoringEquipmentId, updateMonitoringEquipment]);
  const handleMonitoringDuplicate = useCallback(() => {
    const equipmentId = duplicateSelectedFloorEquipment();
    if (!equipmentId) return;
    updateObservationViewerSettings({
      equipmentIds: [...new Set([...(editor.observationWorkflow.viewerSettings?.equipmentIds ?? []), equipmentId])],
      activeEquipmentId: equipmentId,
    });
  }, [duplicateSelectedFloorEquipment, editor.observationWorkflow.viewerSettings?.equipmentIds, updateObservationViewerSettings]);
  const handleMonitoringDelete = useCallback(() => {
    const removedId = editor.selectedFloorEquipmentId;
    if (!removedId) return;
    const nextEquipment = editor.allMonitoringEquipment.find((item) => item.id !== removedId) ?? null;
    removeSelectedFloorEquipment();
    updateObservationViewerSettings({
      equipmentIds: (editor.observationWorkflow.viewerSettings?.equipmentIds ?? []).filter((id) => id !== removedId),
      activeEquipmentId: nextEquipment?.id ?? null,
    });
  }, [editor.allMonitoringEquipment, editor.observationWorkflow.viewerSettings?.equipmentIds, editor.selectedFloorEquipmentId, removeSelectedFloorEquipment, updateObservationViewerSettings]);
  const handleWorkspaceModeChange = useCallback((mode) => {
    if (mode === workspaceMode) {
      setActiveFloatingPanelId(WORLD_PANEL_IDS.OBJECTS);
      return;
    }
    setWorkspaceMode(mode);
    setActiveFloatingPanelId(WORLD_PANEL_IDS.OBJECTS);
    if (mode === WORKSPACE_MODES.PLAN) {
      selectFloorEquipmentTemplate(null);
      selectFloorEquipment(null);
    } else {
      selectFloorPlanTemplate(null);
      selectFloorPlanStructure(null);
    }
  }, [selectFloorEquipment, selectFloorEquipmentTemplate, selectFloorPlanStructure, selectFloorPlanTemplate, workspaceMode]);

  const enterStep = useCallback((stepId) => {
    if (!editor.observationWorkflow.activeStepIds.includes(stepId)) return;
    setInitialViewFramingId(null);
    setWizardStepId(stepId);
    resetSiteInteraction();
    setShowOnlySelectedBuilding(false);
    if (stepId === WORLD_WIZARD_STEP_IDS.COMPOSITION) {
      navigateToSite();
      setActiveFloatingPanelId(null);
      return;
    }
    if (stepId === WORLD_WIZARD_STEP_IDS.MONITORING) {
      handleMonitoringEquipmentSelect(monitoringEquipmentId);
      setActiveFloatingPanelId(WORLD_PANEL_IDS.DETAILS);
      return;
    }
    const floor = selectedFloor ?? editor.floors.find((item) => item.parentId === focusedBuilding?.id);
    if (floor) navigateToFloor(floor.id);
    setActiveFloatingPanelId(stepId === WORLD_WIZARD_STEP_IDS.MONITORING ? WORLD_PANEL_IDS.DETAILS : WORLD_PANEL_IDS.OBJECTS);
  }, [editor.floors, editor.observationWorkflow.activeStepIds, focusedBuilding?.id, handleMonitoringEquipmentSelect, monitoringEquipmentId, navigateToFloor, navigateToSite, resetSiteInteraction, selectedFloor]);
  const requestStepChange = useCallback((stepId) => {
    if (!editor.observationWorkflow.activeStepIds.includes(stepId)) return;
    const prompt = getStepTransitionPrompt({
      currentStepId: wizardStepId,
      targetStepId: stepId,
      scopeType: editor.observationWorkflow.scopeType,
      buildingCount: userBuildings.length,
      equipmentCount: editor.allMonitoringEquipment.length,
    });
    if (prompt) {
      setStepTransitionPrompt(prompt);
      return;
    }
    setStepTransitionPrompt(null);
    enterStep(stepId);
  }, [editor.allMonitoringEquipment.length, editor.observationWorkflow.activeStepIds, editor.observationWorkflow.scopeType, enterStep, userBuildings.length, wizardStepId]);
  const getCurrentSetupSummary = useCallback((equipment = editor.allMonitoringEquipment) => getEquipmentSetupSaveSummary(
    equipment, editor.equipmentAssetBindings,
    { sensors: editor.sensorBindings, points: editor.observationPoints, viewerPreset: editor.viewerPreset },
  ), [editor.allMonitoringEquipment, editor.equipmentAssetBindings, editor.sensorBindings, editor.observationPoints, editor.viewerPreset]);
  const saveAndReturnToProjects = useCallback(async (projectStatus = "DRAFT") => {
    if (isSaving || projectSaveControllerRef.current || getNavigationGuard()) return;
    if (pendingAssetUploads > 0) {
      setSaveStatus("3D 파일 저장이 끝난 후 다시 저장해 주세요.");
      return;
    }
    const guard = beginProtectedSave("현재 설정과 파일을 확인하고 있습니다…", { title: "프로젝트를 저장하고 있습니다" });
    setIsSaving(true);
    try {
    await showProtectedProgress();
    const summary = getCurrentSetupSummary();
    const needsEquipment = [OBSERVATION_SCOPE_TYPES.SINGLE_EQUIPMENT, OBSERVATION_SCOPE_TYPES.MULTI_EQUIPMENT].includes(editor.observationWorkflow.scopeType);
    const finalStatus = projectStatus === "READY" && (summary.equipmentCount || needsEquipment && !editor.allMonitoringEquipment.length) ? "DRAFT" : projectStatus;
    let payload = null;
    try {
      payload = saveLayout({ ...editor.layoutDocument, projectStatus: finalStatus });
    } catch {
      setSaveStatus("저장하지 못했습니다");
      setStepTransitionPrompt({
        caption: "저장 안내", title: "저장하지 못했습니다",
        projectStatus,
        message: "현재 구성을 준비하지 못했습니다. 편집 화면에서 다시 시도해 주세요.",
        actions: [{ id: STEP_TRANSITION_ACTION_IDS.CANCEL, label: "계속 편집" }, { id: STEP_TRANSITION_ACTION_IDS.SAVE_AND_EXIT, label: "다시 저장" }],
      });
      return;
    }
    if (payload) {
      const controller = new AbortController();
      projectSaveControllerRef.current = controller;
      const { signal } = controller;
      setIsSaving(true);
      setSaveStatus("3D 파일과 텍스처를 준비하고 서버에 전송하는 중입니다…");
      let stage = "서버 초안 저장";
      let savedResult = null;
      try {
        if (!projectApiBase) throw new Error("서버 저장을 연결하지 못했습니다. 프로젝트 API 주소 설정을 확인해 주세요.");
        const projects = readProjects();
        const projectId = projects.activeId;
        const result = await persistImportedProject(projectId, undefined, { signal, layout: payload, onProgress: setSaveStatus, navigationGuard: guard });
        savedResult = result;
        const serverProjectId = result.projectId;
        if (finalStatus === "READY") {
          stage = "초안 저장 완료 후 게시 검증·공개";
          setSaveStatus("서버 게시 검증과 공개를 진행하는 중입니다…");
          guard.update("저장한 프로젝트를 확인하고 게시하고 있습니다…");
          await publishProjectConfiguration(serverProjectId, result.revision, signal, guard);
          signal.throwIfAborted();
          stage = "서버 게시 완료 후 브라우저 상태 갱신";
          markProjectPublishedRevision(projectId, result.revision);
        }
        setSaveStatus(`서버 ${finalStatus === "READY" ? "게시" : "초안 저장"} 완료 · 버전 ${result.revision}`);
      } catch (error) {
        if (signal.aborted) return;
        setSaveStatus(`서버 저장 실패 · ${error.message}`);
        reportSaveFailure(error, { localSaved: false, temporary: true, stage, confirmedDraftRevision: savedResult?.revision, serverProjectId: savedResult?.projectId });
        setStepTransitionPrompt(null);
        return;
      } finally {
        projectSaveControllerRef.current = null;
        if (!signal.aborted) setIsSaving(false);
      }
    }
    setHasUnsavedChanges(false);
    setStepTransitionPrompt(null);
    guard.release();
    navigateToAppRoute("/projects");
    } finally { guard.release(); setIsSaving(false); }
  }, [editor.allMonitoringEquipment.length, editor.layoutDocument, editor.observationWorkflow.scopeType, getCurrentSetupSummary, isSaving, pendingAssetUploads]);
  const requestReturnToProjects = useCallback(() => {
    if (getNavigationGuard()) return;
    const untouchedNewProject = exitSnapshotRef.current?.values[0][1] === null
      && !editor.observationWorkflow.configured && !showObservationScopeSelector
      && !initialSetupTouchedRef.current && !editor.projectName.trim();
    if (untouchedNewProject) {
      try {
        restoreEditorSnapshot(exitSnapshotRef.current);
        leavingRef.current = true;
        navigateToAppRoute("/projects");
        return;
      } catch (error) { setSaveStatus(error.message); }
    }
    setShowExitDialog(true);
  }, [editor.observationWorkflow.configured, editor.projectName, showObservationScopeSelector]);
  const handleStepTransitionAction = useCallback((actionId) => {
    if (getNavigationGuard()) return;
    if (actionId === STEP_TRANSITION_ACTION_IDS.SAVE_AND_EXIT) {
      saveAndReturnToProjects(stepTransitionPrompt?.projectStatus ?? "DRAFT");
      return;
    }
    setStepTransitionPrompt(null);
    if (actionId === STEP_TRANSITION_ACTION_IDS.CANCEL) return;
    if (actionId === STEP_TRANSITION_ACTION_IDS.CHANGE_SCOPE) {
      setShowObservationScopeSelector(true);
      return;
    }
    if ([STEP_TRANSITION_ACTION_IDS.PLACE_BUILDING, STEP_TRANSITION_ACTION_IDS.SELECT_BUILDING].includes(actionId)) {
      enterStep(WORLD_WIZARD_STEP_IDS.COMPOSITION);
      setActiveFloatingPanelId(WORLD_PANEL_IDS.OBJECTS);
      return;
    }
    if (actionId === STEP_TRANSITION_ACTION_IDS.PLACE_EQUIPMENT) {
      enterStep(WORLD_WIZARD_STEP_IDS.FLOOR_AND_EQUIPMENT);
      setWorkspaceMode(WORKSPACE_MODES.EQUIPMENT);
      setActiveFloatingPanelId(WORLD_PANEL_IDS.OBJECTS);
      return;
    }
    if (actionId === STEP_TRANSITION_ACTION_IDS.SELECT_EQUIPMENT) {
      enterStep(WORLD_WIZARD_STEP_IDS.FLOOR_AND_EQUIPMENT);
      setWorkspaceMode(WORKSPACE_MODES.EQUIPMENT);
      setActiveFloatingPanelId(WORLD_PANEL_IDS.OBJECT_LIST);
    }
  }, [enterStep, saveAndReturnToProjects, stepTransitionPrompt]);
  const handleObservationScopeSelect = useCallback((scopeType, options = {}) => {
    const result = configureObservationWorkflow(scopeType, {
      ...options,
      viewerSettings: {
        ...editor.observationWorkflow.viewerSettings,
        ...options.viewerSettings,
        mode: getObservationScopeDefinition(scopeType).viewerMode,
      },
    }).workflow;
    const firstStepId = result.activeStepIds[0] ?? WORLD_WIZARD_STEP_IDS.MONITORING;
    resetSiteInteraction();
    clearFloorPlacement();
    setShowOnlySelectedBuilding(false);
    setWorkspaceMode(scopeType === OBSERVATION_SCOPE_TYPES.MULTI_EQUIPMENT ? WORKSPACE_MODES.EQUIPMENT : WORKSPACE_MODES.PLAN);
    setMonitoringEquipmentPickerOpen(false);
    setMonitoringEquipmentNotice("");
    if (firstStepId === WORLD_WIZARD_STEP_IDS.COMPOSITION) navigateToSite();
    setWizardStepId(firstStepId);
    setStepTransitionPrompt(null);
    setShowObservationScopeSelector(false);
    setActiveFloatingPanelId(firstStepId === WORLD_WIZARD_STEP_IDS.MONITORING ? WORLD_PANEL_IDS.DETAILS : WORLD_PANEL_IDS.OBJECTS);
  }, [clearFloorPlacement, configureObservationWorkflow, editor.observationWorkflow.viewerSettings, navigateToSite, resetSiteInteraction]);
  const handlePrimaryAction = useCallback(() => {
    const currentIndex = activeWizardSteps.findIndex((step) => step.id === wizardStepId);
    const nextStep = activeWizardSteps[currentIndex + 1];
    if (nextStep) {
      requestStepChange(nextStep.id);
    } else {
      if (pendingAssetUploads > 0) {
        setSaveStatus("3D 파일 저장이 끝난 후 다시 저장해 주세요.");
        return;
      }
      const summary = getCurrentSetupSummary();
      const needsEquipment = [OBSERVATION_SCOPE_TYPES.SINGLE_EQUIPMENT, OBSERVATION_SCOPE_TYPES.MULTI_EQUIPMENT].includes(editor.observationWorkflow.scopeType);
      if (summary.equipmentCount > 0 || needsEquipment && !editor.allMonitoringEquipment.length) {
        setStepTransitionPrompt({
          caption: "저장 확인", title: summary.equipmentCount ? "아직 완료되지 않은 단계가 있습니다" : "관측할 설비가 없습니다",
          message: summary.equipmentCount ? `설비 ${summary.equipmentCount}개에 미완료·재확인 ${summary.pendingCount}단계, 건너뛴 ${summary.skippedCount}단계가 있습니다. 현재 상태를 작업 중으로 저장하고 나중에 이어서 편집할 수 있습니다.` : "설비를 등록해야 뷰어를 완성할 수 있습니다. 현재 상태를 작업 중으로 저장하시겠습니까?",
          actions: [{ id: STEP_TRANSITION_ACTION_IDS.CANCEL, label: "계속 편집" }, { id: STEP_TRANSITION_ACTION_IDS.SAVE_AND_EXIT, label: "저장 후 목록으로" }],
        });
        return;
      }
      setStepTransitionPrompt({
        caption: "저장 확인", title: "프로젝트 목록으로 돌아가시겠습니까?", projectStatus: "READY",
        message: "현재 구성을 저장하고 프로젝트 목록으로 이동합니다.",
        actions: [{ id: STEP_TRANSITION_ACTION_IDS.CANCEL, label: "계속 편집" }, { id: STEP_TRANSITION_ACTION_IDS.SAVE_AND_EXIT, label: "저장 후 목록으로" }],
      });
    }
  }, [activeWizardSteps, editor.allMonitoringEquipment.length, editor.observationWorkflow.scopeType, getCurrentSetupSummary, pendingAssetUploads, requestStepChange, wizardStepId]);
  const handleFinalReviewSave = useCallback((equipmentId) => {
    if (pendingAssetUploads > 0) {
      setSaveStatus("3D 파일 저장이 끝난 후 다시 저장해 주세요.");
      return;
    }
    const reviewedEquipment = editor.allMonitoringEquipment.map((item) => item.id === equipmentId
      ? { ...item, metadata: { ...item.metadata, detailSetup: updateEquipmentSetup(item, "REVIEW", "DONE", editor.equipmentAssetBindings) } }
      : item);
    const summary = getCurrentSetupSummary(reviewedEquipment);
    setStepTransitionPrompt(summary.equipmentCount > 0 ? {
      caption: "저장 확인", title: "아직 완료되지 않은 단계가 있습니다",
      message: `설비 ${summary.equipmentCount}개에 미완료·재확인 ${summary.pendingCount}단계, 건너뛴 ${summary.skippedCount}단계가 있습니다. 현재 상태를 작업 중으로 저장하고 나중에 이어서 편집할 수 있습니다.`,
      actions: [{ id: STEP_TRANSITION_ACTION_IDS.CANCEL, label: "계속 편집" }, { id: STEP_TRANSITION_ACTION_IDS.SAVE_AND_EXIT, label: "저장 후 목록으로" }],
    } : {
      caption: "최종 확인", title: "이 화면으로 저장하시겠습니까?", projectStatus: "READY",
      message: "확인한 시작 화면과 설비 설정을 저장하고 프로젝트 목록으로 이동합니다.",
      actions: [{ id: STEP_TRANSITION_ACTION_IDS.CANCEL, label: "계속 편집" }, { id: STEP_TRANSITION_ACTION_IDS.SAVE_AND_EXIT, label: "저장 후 목록으로" }],
    });
  }, [editor.allMonitoringEquipment, editor.equipmentAssetBindings, getCurrentSetupSummary, pendingAssetUploads]);
  const handleLoad = useCallback(() => {
    const saved = loadLayout();
    setSaveStatus(saved && hydrateLayout(saved) ? "저장된 월드를 불러왔습니다" : "저장된 배치가 없습니다");
  }, [hydrateLayout]);
  const handleExportBundle = async () => {
    if (pendingAssetUploads > 0 || isExporting || getNavigationGuard()) return;
    const guard = beginProtectedSave("설정과 업로드 파일을 확인하고 있습니다…", { title: "프로젝트 압축파일을 만들고 있습니다", help: "현재까지 작업한 설정과 파일을 모으고 있습니다. 다운로드가 준비될 때까지 잠시 기다려 주세요." });
    setIsExporting(true);
    setSaveStatus("설정과 업로드 파일을 확인하고 있습니다…");
    // Capture now, before loading the ZIP code or reading IndexedDB files.
    try {
      await showProtectedProgress();
      const project = { id: readProjects().activeId, layout: serializeLayout(editor.layoutDocument) };
      const { downloadProjectBundle, exportProjectBundle } = await import("@/features/portal/projects/projectBundle");
      const blob = await exportProjectBundle(project, { onProgress: (message) => { setSaveStatus(message); guard.update(message); } });
      downloadProjectBundle(blob, project);
      setSaveStatus("프로젝트를 압축파일로 내보냈습니다.");
      return true;
    } catch (error) {
      setSaveStatus(`프로젝트 내보내기 실패 · ${error.message}`);
      throw error;
    } finally {
      guard.release();
      setIsExporting(false);
    }
  };
  const previewProject = () => {
    if (getNavigationGuard() || pendingAssetUploads > 0) return;
    const project = activeSessionProject();
    if (!project) return;
    try {
      saveLayout(editor.layoutDocument);
      const params = new URLSearchParams({ project: project.id, session: previewChannel });
      window.open(`/viewer?${params}`, "_blank", "noopener");
    } catch (error) { setSaveStatus(`미리보기를 열지 못했습니다. ${error.message}`); }
  };
  const handleSendBundle = async () => {
    if (pendingAssetUploads > 0 || isExporting || getNavigationGuard() || !monitoringApiBase || projectApiBase) return;
    const guard = beginProtectedSave("서버에 보낼 파일을 준비하고 있습니다…");
    setIsExporting(true);
    setSaveStatus("서버에 보낼 설정과 파일을 확인하고 있습니다…");
    try {
      await showProtectedProgress();
      const project = { id: readProjects().activeId, layout: serializeLayout(editor.layoutDocument) };
      const { exportProjectBundle, sendProjectBundle } = await import("@/features/portal/projects/projectBundle");
      const blob = await exportProjectBundle(project, { namedFolder: false, onProgress: (message) => { setSaveStatus(message); guard.update(message); } });
      guard.update("프로젝트 압축파일을 서버에 전송하고 있습니다…");
      const result = await sendProjectBundle(project, blob);
      setSaveStatus(`프로젝트 압축파일을 서버로 전송했습니다 · 저장 버전 ${result.revision}`);
    } catch (error) {
      setSaveStatus(`서버 저장 실패 · ${error.message}`);
      reportSaveFailure(error, { localSaved: false, stage: "이전 방식 압축파일 서버 전송" });
    } finally {
      guard.release();
      setIsExporting(false);
    }
  };
  const handleRepresentativeSnapshot = useCallback(() => {
    try {
      const image = representativeSnapshotRef.current?.();
      if (!image) throw new Error("SNAPSHOT_UNAVAILABLE");
      setRepresentativeImage(image);
      const payload = saveLayout({ ...editor.layoutDocument, representativeImage: image });
      setHasUnsavedChanges(false);
      setSaveStatus(`대표 이미지 저장 · ${new Date(payload.savedAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}`);
    } catch {
      setSaveStatus("대표 이미지를 저장하지 못했습니다");
    }
  }, [editor.layoutDocument, setRepresentativeImage]);
  const handleReset = useCallback(() => {
    resetLayout();
    setWizardStepId(WORLD_WIZARD_STEP_IDS.COMPOSITION);
    setStepTransitionPrompt(null);
    setShowObservationScopeSelector(false);
    setSaveStatus("새 월드로 초기화했습니다");
  }, [resetLayout]);

  useEffect(() => {
    function onKeyDown(event) {
      if (event.key === "Escape") {
        if (stepTransitionPrompt) {
          event.preventDefault();
          setStepTransitionPrompt(null);
          return;
        }
        if (isCompositionStep && siteInteractionMode === SITE_INTERACTION_MODES.EDIT_MOVEMENT_PATH) {
          event.preventDefault();
          handleMovementEditComplete();
          return;
        }
        if (isCompositionStep) clearSitePlacement();
        if (isFloorWorkspaceStep) clearFloorPlacement();
        clearSelection();
        selectFloorPlanStructure(null);
        selectFloorEquipment(null);
        setActiveFloatingPanelId(null);
        return;
      }
      if (isFormTarget(event.target)) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        event.shiftKey ? handleRedo() : handleUndo();
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        if (isCompositionStep) handleDeleteSiteSelection();
        else if (isFloorWorkspaceStep && workspaceMode === WORKSPACE_MODES.PLAN) removeSelectedFloorPlanStructure();
        else if (isFloorWorkspaceStep) removeSelectedFloorEquipment();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "d") {
        event.preventDefault();
        if (isCompositionStep) duplicateSelectedSiteEntity();
        else if (workspaceMode === WORKSPACE_MODES.PLAN) duplicateSelectedFloorPlanStructure();
        else duplicateSelectedFloorEquipment();
      }
      if (hasTransformSelection && event.key.toLowerCase() === "w") toggleTransformTool("translate");
      if (hasTransformSelection && event.key.toLowerCase() === "e") toggleTransformTool("rotate");
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [clearFloorPlacement, clearSelection, clearSitePlacement, duplicateSelectedFloorEquipment, duplicateSelectedFloorPlanStructure, duplicateSelectedSiteEntity, handleDeleteSiteSelection, handleMovementEditComplete, handleRedo, handleUndo, hasTransformSelection, isCompositionStep, isFloorWorkspaceStep, removeSelectedFloorEquipment, removeSelectedFloorPlanStructure, selectFloorEquipment, selectFloorPlanStructure, siteInteractionMode, stepTransitionPrompt, toggleTransformTool, workspaceMode]);

  const hasNextWizardStep = wizardStepIndex < activeWizardSteps.length - 1;
  const primaryDisabled = pendingAssetUploads > 0 || (hasNextWizardStep && isFloorWorkspaceStep && !selectedFloor && !editor.allMonitoringEquipment.length);
  const panelTitle = isCompositionStep
    ? activeFloatingPanelId === WORLD_PANEL_IDS.OBJECTS ? "오브젝트 배치" : activeFloatingPanelId === WORLD_PANEL_IDS.OBJECT_LIST ? "오브젝트 목록" : [WORLD_PANEL_IDS.TERRAIN, WORLD_PANEL_IDS.SETTINGS].includes(activeFloatingPanelId) ? "지형·부지 관리" : "오브젝트 설정"
    : isFloorWorkspaceStep
      ? activeFloatingPanelId === WORLD_PANEL_IDS.TERRAIN ? "지형·부지 관리" : activeFloatingPanelId === WORLD_PANEL_IDS.OBJECTS
        ? "오브젝트"
        : activeFloatingPanelId === WORLD_PANEL_IDS.OBJECT_LIST
          ? "오브젝트 목록"
          : workspaceMode === WORKSPACE_MODES.PLAN
            ? "구조 속성"
            : "설비 속성"
      : "설비 상세";
  const panelOpen = isMonitoringStep ? Boolean(monitoringEquipment) && activeFloatingPanelId === WORLD_PANEL_IDS.DETAILS : (Boolean(activeFloatingPanelId) && (!isCompositionStep || activeFloatingPanelId !== WORLD_PANEL_IDS.DETAILS || hasSiteSelection));
  const workspaceSelection = isCompositionStep
    ? editor.selectedSiteObject ?? editor.selectedBuilding
    : isMonitoringStep ? monitoringEquipment : activeWorkspaceSelection;
  const panelDescription = activeFloatingPanelId === WORLD_PANEL_IDS.OBJECTS
    ? "항목을 선택한 뒤 작업 영역에 배치하세요."
    : activeFloatingPanelId === WORLD_PANEL_IDS.OBJECT_LIST
      ? "배치된 항목을 선택해 위치와 속성을 확인하세요."
      : [WORLD_PANEL_IDS.TERRAIN, WORLD_PANEL_IDS.SETTINGS].includes(activeFloatingPanelId)
        ? "지형 편집과 부지·표시 설정"
        : isMonitoringStep ? undefined : workspaceSelection?.name ?? "작업 영역에서 항목을 선택하세요.";
  const interactionLabel = editingFloorTerrain ? "지형 편집"
    : isCompositionStep ? ({
      [SITE_INTERACTION_MODES.NAVIGATE]: "선택·탐색",
      [SITE_INTERACTION_MODES.AREA_SELECT]: "영역 선택",
      [SITE_INTERACTION_MODES.PLACE_OBJECT]: "오브젝트 배치",
      [SITE_INTERACTION_MODES.EDIT_TERRAIN]: "지형 편집",
      [SITE_INTERACTION_MODES.EDIT_MOVEMENT_PATH]: "이동 경로 편집",
    }[siteInteractionMode] ?? "선택·탐색")
    : isMonitoringStep ? "관측 설정"
    : (workspaceMode === WORKSPACE_MODES.PLAN ? editor.activeFloorPlanTemplateId : editor.activeFloorEquipmentTemplateId)
      ? "오브젝트 배치" : "선택·탐색";
  const targetFloorIds = equipmentTargetFloorIds.filter((id) => buildingFloors.some((floor) => floor.id === id) && id !== selectedFloor?.id);
  const floorNavigator = isFloorWorkspaceStep ? (
    <FloorPlanNavigator
      embedded
      building={focusedBuilding}
      floors={buildingFloors}
      currentFloorId={selectedFloor?.id}
      floorPlansById={editor.floorPlansById}
      showFloorReference={showFloorReference}
      referenceFloorId={referenceFloor?.id ?? ""}
      onFloorChange={navigateToFloor}
      onCopyFloorPlan={copyFloorPlanFromFloor}
      onApplyToFloors={applyFloorPlanToFloors}
      onApplyFloorStyle={applyFloorStyleToFloors}
      onReferenceFloorChange={setReferenceFloorId}
      onShowFloorReferenceChange={setShowFloorReference}
      spatialPlan={editor.activeFloorSpatialPlan}
      structures={editor.floorPlanStructures}
      equipment={editor.activeFloorEquipment}
      selectedSpatialEntity={editor.selectedSpatialEntity}
      spatialActions={{
        selectSpatialEntity,
        setFloorFootprintMode,
        updateFloorFootprintVertex,
        appendFloorFootprintVertex,
        deleteFloorFootprintVertex,
        appendFloorFootprintRegion,
        appendFloorFootprintHole,
        deleteFloorFootprintHole,
        drawFloorFootprintPolygon,
        combineFloorFootprintRegions,
        subtractFloorFootprintRegions,
        createElevationZone,
        changeElevationZone,
        divideElevationZone,
        createRoom,
        changeRoom,
        changeSharedWall,
        createDoor,
        changeDoor,
        deleteDoor,
      }}
    />
  ) : null;

  const leaveWithoutSaving = () => {
    restoreEditorSnapshot(exitSnapshotRef.current);
    leavingRef.current = true;
    navigateToAppRoute("/projects");
  };
  const exitDialog = showExitDialog ? <EditorExitDialog
    onCancel={() => setShowExitDialog(false)}
    onSave={async () => {
      if (!projectApiBase) throw new Error("서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.");
      await saveAndReturnToProjects("DRAFT");
      setShowExitDialog(false);
    }}
    onExport={async () => { if (await handleExportBundle()) leaveWithoutSaving(); }}
    onLeave={leaveWithoutSaving}
  /> : null;
  const transitionDialog = stepTransitionPrompt ? (
        <div className={styles.transitionPromptBackdrop} onMouseDown={(event) => {
          if (!isSaving && event.target === event.currentTarget) setStepTransitionPrompt(null);
        }}>
          <section className={styles.transitionPrompt} role="alertdialog" aria-modal="true" aria-labelledby="step-transition-title" aria-describedby="step-transition-message">
            <span>{stepTransitionPrompt.caption ?? "단계 이동 안내"}</span>
            <h2 id="step-transition-title">{isSaving ? "서버에 저장하고 있습니다" : stepTransitionPrompt.title ?? "선행 작업이 필요합니다"}</h2>
            <p id="step-transition-message">{isSaving ? "파일 전송과 저장 확인이 끝날 때까지 기다려 주세요." : stepTransitionPrompt.message}</p>
            {isSaving && <p role="status">{saveStatus}</p>}
            <div className={styles.transitionPromptActions}>
              {isSaving ? (
                <button type="button" className={styles.transitionPromptPrimary} disabled>저장 중…</button>
              ) : stepTransitionPrompt.actions.map((action, index) => (
                <button
                  key={action.id}
                  type="button"
                  className={index === 0 ? styles.transitionPromptPrimary : ""}
                  autoFocus={index === 0}
                  onClick={() => handleStepTransitionAction(action.id)}
                >
                  {action.label}
                </button>
              ))}
            </div>
          </section>
        </div>
      ) : null;

  if (layoutInitialization.status === LAYOUT_INITIALIZATION_STATUS.LOADING) {
    return <main className={styles.editor}><div className={styles.detailLoading} role="status">{layoutInitialization.message}</div></main>;
  }

  if (layoutInitialization.status === LAYOUT_INITIALIZATION_STATUS.ERROR) {
    return (
      <main className={styles.editor}>
        <section className={styles.initializationError} role="alert">
          <h1>관측 구성을 불러오지 못했습니다</h1>
          <p>{layoutInitialization.message}</p>
          <p>브라우저에 저장된 원본 데이터는 그대로 보존됩니다.</p>
          <div>
            <button type="button" onClick={() => {
              setLayoutInitialization({ status: LAYOUT_INITIALIZATION_STATUS.LOADING, message: "관측 구성을 다시 확인하는 중입니다." });
              setLayoutInitializationAttempt((attempt) => attempt + 1);
            }}>다시 시도</button>
            <button type="button" onClick={() => {
              layoutReadyRef.current = true;
              setLayoutInitialization({ status: LAYOUT_INITIALIZATION_STATUS.EMPTY, message: "새 관측 구성을 시작합니다." });
            }}>새 구성으로 계속</button>
          </div>
        </section>
      </main>
    );
  }

  if (!editor.observationWorkflow.configured || showObservationScopeSelector) {
    return (
      <main className={styles.editor}>
        <header className={styles.header}>
          <div className={styles.brandIdentity} aria-label="Check Guard Digital Twin Spatial Editor">
            <div className={styles.brandMark} aria-hidden="true"><img className={styles.brandLogo} src="/portal/check-guard-logo.png" alt="" width="180" height="49" /></div>
          </div>
          <div className={styles.scopeHeaderActions}>
            <button type="button" className={styles.projectBackButton} disabled={pendingAssetUploads > 0 || isSaving} onClick={requestReturnToProjects}>프로젝트 목록으로 돌아가기</button>
            <button type="button" className={styles.themeToggle} onClick={toggleTheme} aria-label={`${theme === EDITOR_THEMES.DARK ? "라이트" : "다크"} 테마로 전환`}>
              <span aria-hidden="true">{theme === EDITOR_THEMES.DARK ? <MoonIcon size={19} /> : <SunIcon size={19} />}</span>
            </button>
          </div>
        </header>
        <ObservationScopeSelector
          projectName={editor.projectName}
          onProjectNameChange={(name) => { initialSetupTouchedRef.current = true; editor.setProjectName(name); }}
          expansion={showObservationScopeSelector}
          currentScopeType={editor.observationWorkflow.scopeType}
          onSelect={handleObservationScopeSelect}
          onCancel={() => setShowObservationScopeSelector(false)}
        />
        <TemporaryProjectNotice />
        {transitionDialog}{exitDialog}
      </main>
    );
  }

  return (
    <main className={styles.editor}>
      <TemporaryProjectNotice />
      <header className={`${styles.header} ${styles.compactHeader}`}>
        <div className={styles.brandIdentity} aria-label="Check Guard Digital Twin Spatial Editor">
          <div className={styles.brandMark} aria-hidden="true"><img className={styles.brandLogo} src="/portal/check-guard-logo.png" alt="" width="180" height="49" /></div>
          <div className={styles.brandCopy}><strong className={styles.projectTitle} title={editor.projectName}>{editor.projectName || "Digital Twin"}</strong></div>
        </div>
        <div className={styles.workspaceNavigation}><WorldWorkspaceNavigation activeViewId={wizardStepId} onViewChange={requestStepChange} steps={activeWizardSteps} /></div>
          <div className={styles.workflowControls}>
            {isMonitoringStep ? (
              <label>
                <span>관측 설비</span>
                <select
                  value={monitoringEquipmentId ?? ""}
                  disabled={editor.allMonitoringEquipment.length === 0}
                  onChange={(event) => {
                    handleMonitoringEquipmentSelect(event.target.value || null);
                  }}
                >
                  <option value="">설비를 선택하세요</option>
                  {editor.allMonitoringEquipment.map((equipment) => <option key={equipment.id} value={equipment.id}>{equipment.name || "새 관측 설비"}{!isEquipmentSpace ? ` · ${equipment.locationLabel}` : ""}</option>)}
                </select>
              </label>
            ) : null}
            {isMonitoringStep ? <button type="button" onClick={() => setMonitoringEquipmentPickerOpen(true)}>설비 추가</button> : null}
            <button type="button" className={styles.expandScopeButton} onClick={() => setShowObservationScopeSelector(true)}>관측 범위 변경</button>
            <button type="button" disabled={pendingAssetUploads > 0 || isSaving || isExporting} onClick={previewProject}>뷰어 미리보기</button>
            {hasNextWizardStep && <button type="button" disabled={pendingAssetUploads > 0 || isSaving || isExporting} onClick={() => saveAndReturnToProjects("DRAFT")}>서버에 저장</button>}
            <button type="button" disabled={pendingAssetUploads > 0 || isSaving || isExporting} onClick={() => { void handleExportBundle().catch(() => {}); }} title="현재 설정과 대표 이미지·스캔·텍스처를 함께 내보내기">{isExporting ? "압축파일 생성 중…" : "프로젝트 내보내기"}</button>
            {monitoringApiBase && !projectApiBase && <button type="button" disabled={pendingAssetUploads > 0 || isSaving || isExporting} onClick={handleSendBundle} title="설정과 등록된 파일을 프로젝트 서버로 전송">서버로 전송</button>}
            <button type="button" className={styles.projectBackButton} disabled={pendingAssetUploads > 0 || isSaving} onClick={requestReturnToProjects}>프로젝트 목록으로 돌아가기</button>
          </div>
          <section className={styles.stageGuide} aria-label="현재 화면 작업"><button type="button" disabled={primaryDisabled} title={pendingAssetUploads > 0 ? "3D 파일 저장 중입니다" : primaryDisabled ? "건축물과 층을 먼저 선택하세요" : wizardStep.primaryLabel} onClick={handlePrimaryAction}>{hasNextWizardStep ? <ArrowRightIcon size={16} /> : <SaveIcon size={16} />}<span>{pendingAssetUploads > 0 ? "파일 저장 중…" : hasNextWizardStep ? "다음" : "저장"}</span></button></section>
        <button
          type="button"
          className={styles.themeToggle}
          onClick={toggleTheme}
          aria-label={`${theme === EDITOR_THEMES.DARK ? "라이트" : "다크"} 테마로 전환`}
          title={`${theme === EDITOR_THEMES.DARK ? "라이트" : "다크"} 테마로 전환`}
        >
          <span aria-hidden="true">{theme === EDITOR_THEMES.DARK ? <MoonIcon size={19} /> : <SunIcon size={19} />}</span>
        </button>
      </header>

      <div
        className={`${styles.workspace} ${panelOpen ? styles.panelOpen : ""} ${isMonitoringStep ? styles.monitoringWorkspace : ""}`}
        style={{
          "--editor-overlay-right-safe": "var(--editor-overlay-gap)",
          "--editor-overlay-mobile-bottom-safe": "74px",
          "--scene-status-right": "var(--editor-overlay-gap)",
          "--floor-view-toggle-offset": isFloorWorkspaceStep
            ? "calc(var(--view-toggle-inline-size) + 8px)"
            : "0px",
        }}
      >

        <div className={styles.sceneArea} data-scene-area>
          {isFloorWorkspaceStep && !isEquipmentSpace ? (
            <div className={styles.workspaceControls} data-camera-safe-ui>
              <details className={styles.floorSelectControl} onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
              }} onKeyDown={(event) => {
                if (event.key === "Escape") { event.currentTarget.open = false; event.currentTarget.querySelector("summary")?.focus(); }
              }}>
                <summary aria-label="편집할 층 선택"><FloorSelectIcon size={20} /><span>{selectedFloor ? formatFloorOptionLabel(selectedFloor) : "층 선택"}</span><span aria-hidden="true">▴</span></summary>
                <div className={styles.floorOptions} role="group" aria-label="편집할 층">
                  {buildingFloors.map((floor, index) => <button key={floor.id} type="button" aria-pressed={selectedFloor?.id === floor.id}
                    onClick={(event) => { navigateToFloor(floor.id); const menu = event.currentTarget.closest("details"); menu.open = false; menu.querySelector("summary")?.focus(); }}>
                    {formatFloorOptionLabel(floor, index + 1)}
                  </button>)}
                </div>
              </details>
              {workspaceView === WORKSPACE_VIEWS.SPACE_3D ? (
                <div className={styles.workspaceControlGroup} role="group" aria-label="3D 표시 범위">
                  <button type="button" aria-pressed={viewScope === VIEW_SCOPES.FLOOR} className={viewScope === VIEW_SCOPES.FLOOR ? styles.activeControl : ""} onClick={() => setViewScope(VIEW_SCOPES.FLOOR)}>현재 층</button>
                  <button type="button" aria-pressed={viewScope === VIEW_SCOPES.BUILDING} className={viewScope === VIEW_SCOPES.BUILDING ? styles.activeControl : ""} onClick={() => setViewScope(VIEW_SCOPES.BUILDING)}>전체 건축물</button>
                </div>
              ) : null}
              <div className={styles.workspaceControlGroup} role="group" aria-label="층 표시 간격 설정">
                <label className={styles.spreadControl}>
                  <span className={styles.workspaceControlLabel}><FloorGapIcon size={20} />층 간격</span>
                  <input type="range" min="0" max="12" step="0.5" value={floorDisplayGap} onChange={(event) => handleFloorDisplayGapChange(event.target.value)} />
                  <input type="number" min="0" max="12" step="0.5" value={floorDisplayGap} aria-label="층 표시 간격 미터" onChange={(event) => handleFloorDisplayGapChange(event.target.value)} />
                  <output>{floorDisplayGap.toFixed(1)} m</output>
                </label>
                <button type="button" disabled={floorDisplayGap === 0} onClick={() => handleFloorDisplayGapChange(0)}>초기화</button>
              </div>
            </div>
          ) : null}

          <div key={wizardStepId} className={styles.sceneTransition}>
            {isCompositionStep ? (
              <SiteOverviewScene
                siteEnvironment={editor.siteEnvironment} buildings={editor.buildings} floors={editor.floors} siteObjects={editor.siteObjects}
                selectedBuildingId={editor.selectedBuilding?.id ?? null} selectedSiteObjectId={editor.selectedSiteObjectId}
                selectedFloorId={null}
                interiorBuildingId={null}
                focusRequestKey={editor.navigationContext.transitionId} focusMode={showOnlySelectedBuilding} cameraStateRef={siteWorldCameraStateRef}
                snapshotCaptureRef={representativeSnapshotRef}
                buildingsTranslucent={buildingsTranslucent}
                groundViewMode={groundViewMode} movementPlayback={movementPlayback} movementClockRef={movementClockRef}
                interactionMode={siteInteractionMode} placementTemplateId={activeSiteTemplateId} placementVariants={activeSiteVariants}
                areaSelection={siteAreaSelection} theme={theme} viewMode={editor.viewMode} transformTools={editor.transformTools}
                gridSettings={editor.gridSettings} gridScopeId={editor.hierarchy.rootId}
                onSelectBuilding={handleSiteBuildingSelect} onSelectSiteObject={handleSiteObjectSelect}
                onUpdateBuilding={(id, changes) => id === selectedBuildingId ? handleBuildingChange(changes) : updateBuilding(id, changes)}
                onUpdateSiteObject={updateSiteObject} onEnterBuilding={handleSiteBuildingSelect} onSelectFloor={selectFloorInBuilding}
                onEnterFloor={(floorId) => { navigateToFloor(floorId); setWizardStepId(WORLD_WIZARD_STEP_IDS.FLOOR_AND_EQUIPMENT); setShowOnlySelectedBuilding(false); resetSiteInteraction(); setActiveFloatingPanelId(WORLD_PANEL_IDS.OBJECTS); }}
                onAreaSelectionChange={setSiteAreaSelection} onPlaceTemplate={handleSiteTemplatePlace} onPlaceTemplateArea={completeAreaPlacement} onCancelPlacement={clearSitePlacement}
                terrainBrush={terrainBrush} onTerrainChange={(terrain) => updateSiteEnvironment({ terrain })}
                terrainAreaSelection={terrainAreaSelection} onTerrainAreaSelectionChange={setTerrainAreaSelection}
                onMovementWaypointAdd={handleMovementWaypointAdd}
                onMovementWaypointChange={handleMovementWaypointChange}
                onMovementWaypointInsert={handleMovementWaypointInsert}
                onMovementWaypointDelete={handleMovementWaypointDelete}
                onMovementEditComplete={handleMovementEditComplete}
              />
            ) : editingFloorTerrain ? (
              <SiteOverviewScene key={selectedFloor.id}
                siteEnvironment={floorTerrainEnvironment} buildings={[]} floors={[]} siteObjects={[]}
                selectedBuildingId={null} selectedSiteObjectId={null} selectedFloorId={null}
                interactionMode={SITE_INTERACTION_MODES.EDIT_TERRAIN} theme={theme} groundViewMode={groundViewMode}
                viewMode={workspaceView === WORKSPACE_VIEWS.PLAN_2D ? VIEW_MODES.LAYOUT_2D : VIEW_MODES.VIEW_3D}
                transformTools={editor.transformTools} gridSettings={editor.gridSettings} gridScopeId={selectedFloor.id}
                terrainBrush={terrainBrush} onTerrainChange={(terrain) => editor.actions.updateFloorTerrain({ terrain })}
                terrainAreaSelection={terrainAreaSelection} onTerrainAreaSelectionChange={setTerrainAreaSelection}
                onSelectBuilding={() => {}} onSelectSiteObject={() => {}} onCancelPlacement={clearFloorPlacement}
              />
            ) : isFloorWorkspaceStep && workspaceView === WORKSPACE_VIEWS.PLAN_2D ? (
              <FloorPlanScene
                spaceName={isEquipmentSpace ? editor.projectName : undefined}
                building={focusedBuilding} floor={selectedFloor} floors={buildingFloors} structures={editor.floorPlanStructures}
                verticalStructures={editor.activeVerticalStructures} selectedStructureId={editor.selectedFloorPlanStructureId}
                activeTemplateId={workspaceMode === WORKSPACE_MODES.PLAN ? editor.activeFloorPlanTemplateId : null}
                transformTools={editor.transformTools} gridSettings={editor.gridSettings} theme={theme}
                floorStyle={editor.floorPlansById[selectedFloor?.id]?.floorStyle}
                spatialPlan={editor.activeFloorSpatialPlan} selectedSpatialEntity={editor.selectedSpatialEntity} onSpatialSelect={handleSpatialSelect}
                showFloorReference={showFloorReference && Boolean(referenceFloor)} referenceFloorStructures={referenceFloorStructures} referenceFloorName={referenceFloor?.name}
                buildingVerticalStructureCount={editor.verticalStructuresByBuildingId[focusedBuilding?.id]?.length ?? 0}
                onAdd={handlePlanAdd} onSelect={handlePlanSelect} onTransform={updateFloorPlanStructure}
                editMode={workspaceMode} equipmentInstances={editor.activeFloorEquipment}
                equipmentTranslucent={equipmentTranslucent}
                selectedEquipmentId={editor.selectedFloorEquipmentId}
                activeEquipmentTemplateId={workspaceMode === WORKSPACE_MODES.EQUIPMENT ? editor.activeFloorEquipmentTemplateId : null}
                onEquipmentAdd={handleFloorEquipmentAdd} onEquipmentSelect={handleFloorEquipmentSelect} onEquipmentTransform={updateFloorEquipment}
                onCancelPlacement={clearFloorPlacement}
                externalStatus={editor.floorPlanValidationMessage}
                shadowEnabled={editorPreferences.shadowEnabled}
              />
            ) : isMonitoringStep ? (
              <EquipmentDetailWorkspace
                workspaceViewControllerRef={equipmentWorkspaceViewRef}
                cameraController={equipmentCameraControllerRef}
                initialViewFraming={initialViewFraming}
                onConfirmInitialView={() => finishInitialViewFraming(true)}
                onCancelInitialView={() => finishInitialViewFraming(false)}
                singleEquipment={editor.observationWorkflow.scopeType === OBSERVATION_SCOPE_TYPES.SINGLE_EQUIPMENT}
                equipment={monitoringEquipment}
                listOpen={activeFloatingPanelId === WORLD_PANEL_IDS.OBJECT_LIST}
                onCloseList={handleFloatingPanelClose}
                onSetupStepChange={(detailSetup) => { setInitialViewFramingId(null); handleMonitoringEquipmentChange({ metadata: { detailSetup } }); setActiveFloatingPanelId(WORLD_PANEL_IDS.DETAILS); }}
                equipmentList={editor.allMonitoringEquipment}
                equipmentCount={editor.allMonitoringEquipment.length}
                onSelectEquipment={handleMonitoringEquipmentSelect}
                sensorBindings={editor.sensorBindings}
                observationPoints={editor.observationPoints}
                assetBindings={editor.equipmentAssetBindings}
                selectedAsset={editor.selectedAssetBinding}
                selectedSensor={editor.selectedSensorBinding}
                transformTools={editor.transformTools}
                theme={theme}
                groundViewMode={groundViewMode}
                viewerPreset={editor.viewerPreset}
                onViewerPresetChange={updateViewerPreset}
                onEquipmentRepresentationChange={updateEquipmentRepresentationOverride}
                onAddEquipment={() => setMonitoringEquipmentPickerOpen(true)}
                equipmentPicker={(monitoringEquipmentPickerOpen || !monitoringEquipment && editor.observationWorkflow.scopeType !== OBSERVATION_SCOPE_TYPES.SINGLE_EQUIPMENT) ? <MonitoringEquipmentPicker
                  equipment={editor.allMonitoringEquipment}
                  selectedEquipmentId={monitoringEquipmentId}
                  required={!monitoringEquipment}
                  notice={monitoringEquipmentNotice}
                  onClose={() => setMonitoringEquipmentPickerOpen(false)}
                  onSelect={handleMonitoringEquipmentSelect}
                  onAddTemplate={handleMonitoringEquipmentAdd}
                  onUploadAsset={handleMonitoringNewAssetFiles}
                /> : null}
                onAlignmentChange={(changes, bindingId) => bindingId && updateAssetBinding(bindingId, { alignmentTransform: changes })}
                pointOptions={{ selectedId: editor.selectedObservationPoint?.id, onSelect: selectObservationPoint, onChange: updateObservationPoint, onAdd: addObservationPoint }}
                worldView={monitoringEquipment && (editor.observationWorkflow.scopeType !== OBSERVATION_SCOPE_TYPES.SINGLE_EQUIPMENT || hasEquipmentModelPreview(monitoringEquipment, editor.equipmentAssetBindings)) ? <MonitoringRoiWorkspace key={monitoringEquipment.id} editorMode
                  equipment={monitoringEquipment}
                  assetBindings={editor.equipmentAssetBindings}
                  viewerPreset={editor.viewerPreset}
                  previewReadings
                  focusEquipmentId={monitoringEquipment.id}
                  sensors={editor.sensorBindings}
                  observationPoints={editor.observationPoints}
                  bindings={editor.serverBindings}
                  selectedSensorId={editor.selectedSensorBinding?.id}
                  transformTools={editor.transformTools}
                  theme={theme}
                  groundViewMode={groundViewMode}
                  onSensorSelect={selectMonitoringDevice}
                  onSensorChange={updateMonitoringDevice}
                /> : null}
                overviewView={<EquipmentObservationScene
                  equipmentList={editor.allMonitoringEquipment}
                  focusEquipmentId={monitoringEquipmentId}
                  onEquipmentSelect={handleMonitoringEquipmentSelect}
                  assetBindings={editor.equipmentAssetBindings}
                  viewerPreset={editor.viewerPreset}
                  sensors={editor.sensorBindings}
                  observationPoints={editor.observationPoints}
                  bindings={editor.serverBindings}
                  selectedSensorId={editor.selectedSensorBinding?.id}
                  transformTools={editor.transformTools}
                  theme={theme}
                  groundViewMode={groundViewMode}
                  onSensorSelect={selectMonitoringDevice}
                  onSensorChange={updateMonitoringDevice}
                />}
              />
            ) : (
              <FloorPlan3DScene
                building={focusedBuilding} floors={buildingFloors} currentFloor={selectedFloor}
                floorPlansById={editor.floorPlansById} verticalStructures={editor.verticalStructuresByBuildingId[focusedBuilding?.id] ?? []}
                equipmentByFloorId={editor.equipmentByFloorId} viewScope={isMonitoringStep ? VIEW_SCOPES.BUILDING : viewScope}
                floorDisplayGap={isFloorWorkspaceStep && viewScope === VIEW_SCOPES.BUILDING ? floorDisplayGap : 0} onFloorSelect={navigateToFloor}
                editMode={workspaceMode} activePlanTemplateId={isFloorWorkspaceStep && workspaceMode === WORKSPACE_MODES.PLAN ? editor.activeFloorPlanTemplateId : null}
                activeEquipmentTemplateId={isFloorWorkspaceStep && workspaceMode === WORKSPACE_MODES.EQUIPMENT ? editor.activeFloorEquipmentTemplateId : null}
                selectedStructureId={editor.selectedFloorPlanStructureId} selectedEquipmentId={editor.selectedFloorEquipmentId}
                selectedSpatialEntity={editor.selectedSpatialEntity} onSpatialSelect={handleSpatialSelect}
                equipmentTranslucent={isFloorWorkspaceStep ? equipmentTranslucent : true}
                theme={theme} monitoringDevices={editor.monitoringDevices} monitoringMode={isMonitoringStep}
                transformTools={editor.transformTools}
                onPlanTransform={updateFloorPlanStructure} onEquipmentTransform={updateFloorEquipment}
                onPlanAdd={handlePlanAdd} onEquipmentAdd={handleFloorEquipmentAdd}
                onPlanSelect={handlePlanSelect} onEquipmentSelect={handleFloorEquipmentSelect}
                onCancelPlacement={clearFloorPlacement}
                externalStatus={editor.floorPlanValidationMessage}
                shadowEnabled={editorPreferences.shadowEnabled}
                groundViewMode={groundViewMode}
              />
            )}
          </div>

          {isEmptyBuildingObservation ? (
            <section className={styles.observationBuildingEmpty} data-camera-safe-ui aria-labelledby="observation-building-empty-title">
              <span>건물 중심 관측</span>
              <h2 id="observation-building-empty-title">관측할 건축물을 선택하세요</h2>
              <p>오브젝트 목록에서 건축물을 선택하면 실제 바닥 크기를 기준으로 여유 공간을 포함한 부지를 자동 생성합니다.</p>
              <button type="button" onClick={() => setActiveFloatingPanelId(WORLD_PANEL_IDS.OBJECTS)}>건축물 선택</button>
            </section>
          ) : null}

          <EditorToolbar
            onEquipmentEnvironmentOpen={isMonitoringStep && monitoringEquipment ? () => {
              handleMonitoringEquipmentChange({ metadata: { detailSetup: updateEquipmentSetup(monitoringEquipment, "ASSET") } });
              setActiveFloatingPanelId(WORLD_PANEL_IDS.DETAILS);
              requestAnimationFrame(() => document.getElementById("equipment-environment-settings")?.scrollIntoView({ block: "nearest" }));
            } : undefined}
            focusedScope hierarchyScopeLabel={wizardStep.contextLabel}
            panelMode={isCompositionStep ? "SPACE" : isFloorWorkspaceStep ? "FLOOR" : "MONITORING"}
            activePanelId={activeFloatingPanelId} onPanelChange={handleFloatingPanelChange}
            viewerTranslucent={isCompositionStep ? buildingsTranslucent : isFloorWorkspaceStep ? equipmentTranslucent : undefined}
            viewerTransparencyLabel={isCompositionStep
              ? `건축물 반투명 보기 ${buildingsTranslucent ? "끄기" : "켜기"}`
              : `설비 반투명 보기 ${equipmentTranslucent ? "끄기" : "켜기"}`}
            onViewerTransparencyChange={isCompositionStep ? setBuildingsTranslucent : setEquipmentTranslucent}
            showSelectionActions={!isMonitoringStep || monitoringEquipment?.monitoringSource === "FLOOR"} showSiteInteractionTools={isCompositionStep}
            showMovementPathTool={Boolean(isCompositionStep && selectedMovableObject)}
            onMovementPathEdit={handleMovementEditStart}
            showBuildingIsolationToggle={isCompositionStep}
            buildingIsolationEnabled={showOnlySelectedBuilding}
            buildingIsolationAvailable={Boolean(editor.selectedBuilding)}
            showShadowToggle={isFloorWorkspaceStep || isMonitoringStep}
            shadowEnabled={editorPreferences.shadowEnabled}
            onShadowEnabledChange={setShadowEnabled}
            onBuildingIsolationChange={(enabled) => {
              resetSiteInteraction();
              setShowOnlySelectedBuilding(Boolean(enabled && editor.selectedBuilding));
            }}
            siteInteractionMode={siteInteractionMode} editorMode={workspaceMode === WORKSPACE_MODES.PLAN ? EDITOR_MODES.WORLD : EDITOR_MODES.EQUIPMENT}
            viewMode={isCompositionStep ? editor.viewMode : workspaceView === WORKSPACE_VIEWS.PLAN_2D ? VIEW_MODES.LAYOUT_2D : VIEW_MODES.VIEW_3D}
            transformTools={editor.transformTools} snapSize={editor.snapSize} gridSnapEnabled={editor.gridSettings.enabled}
            hasSelection={isCompositionStep ? hasSiteSelection : isMonitoringStep ? Boolean(editor.selectedFloorEquipment) : Boolean(activeWorkspaceSelection)} worldLocked={false}
            saveStatus={saveStatus} canUndo={editor.canUndo} canRedo={editor.canRedo}
            onEditorModeChange={() => {}} onSiteInteractionModeChange={handleSiteInteractionModeChange} onViewModeChange={isCompositionStep ? handleCompositionViewModeChange : setViewMode}
            onTransformToolToggle={toggleTransformTool} onSnapSizeChange={setSnapSize} onGridSnapChange={setGridSnapEnabled}
            onToggleWorldLock={setWorldStructuresLocked}
            onDuplicate={isCompositionStep ? duplicateSelectedSiteEntity : isMonitoringStep ? handleMonitoringDuplicate : workspaceMode === WORKSPACE_MODES.PLAN ? duplicateSelectedFloorPlanStructure : duplicateSelectedFloorEquipment}
            onDelete={isCompositionStep ? handleDeleteSiteSelection : isMonitoringStep ? handleMonitoringDelete : workspaceMode === WORKSPACE_MODES.PLAN ? removeSelectedFloorPlanStructure : removeSelectedFloorEquipment}
            onReset={handleReset} onLoad={handleLoad} onSave={handlePrimaryAction} onUndo={handleUndo} onRedo={handleRedo}
            onCaptureSnapshot={isCompositionStep ? handleRepresentativeSnapshot : undefined}
            captureSnapshotDisabled={editor.viewMode !== VIEW_MODES.VIEW_3D}
          />
          {isCompositionStep && selectedMovableObject?.movement ? <MovementTimeline key={selectedMovableObject.id} object={selectedMovableObject} playback={movementPlayback} movementClockRef={movementClockRef} error={movementPlaybackError} onChange={handleMovementPlaybackChange} /> : null}
          {isCompositionStep || isFloorWorkspaceStep ? (
            <ViewModeToggle
              topAligned={isCompositionStep}
              sceneMetaAligned={isFloorWorkspaceStep}
              value={isCompositionStep ? editor.viewMode : workspaceView === WORKSPACE_VIEWS.PLAN_2D ? VIEW_MODES.LAYOUT_2D : VIEW_MODES.VIEW_3D}
              onChange={isCompositionStep
                ? handleCompositionViewModeChange
                : (mode) => { clearFloorPlacement(); setWorkspaceView(mode === VIEW_MODES.LAYOUT_2D ? WORKSPACE_VIEWS.PLAN_2D : WORKSPACE_VIEWS.SPACE_3D); }}
            />
          ) : null}
        </div>

        <div className={styles.floatingPanelHost} data-editor-inspector>
          <FloatingPanel open={panelOpen} title={panelTitle} description={panelDescription} contentKey={`${wizardStepId}:${activeFloatingPanelId}`} contentScrollable={!isMonitoringStep} hideHeader={isMonitoringStep} docked onClose={handleFloatingPanelClose}>
            {editingFloorTerrain ? (
              <FloorTerrainPanel key={selectedFloor.id} floor={selectedFloor} floors={buildingFloors}
                areaSelection={terrainAreaSelection} onAreaSelectionChange={setTerrainAreaSelection}
                environment={floorTerrainEnvironment} brush={terrainBrush} gridCellSize={editor.gridSettings.baseSize}
                onBrushChange={setTerrainBrush} onEnvironmentChange={editor.actions.updateFloorTerrain}
                onApplyRange={editor.actions.applyFloorTerrainRange} groundViewMode={groundViewMode} onGroundViewModeChange={setGroundViewMode} />
            ) : isCompositionStep && activeFloatingPanelId === WORLD_PANEL_IDS.OBJECTS ? (
              <SiteAuthoringPanel areaSelection={siteAreaSelection} placementPlan={sitePlacementPlan} placementNotice={sitePlacementNotice} activeTemplateId={activeSiteTemplateId} activeVariants={activeSiteVariants} onClearArea={resetSiteInteraction} onConfirmAreaPlacement={() => completeAreaPlacement(activeSiteTemplateId, siteAreaSelection)} onSelectTemplate={handleSiteTemplateSelect} onVariantsChange={setActiveSiteVariants} />
            ) : isCompositionStep && [WORLD_PANEL_IDS.TERRAIN, WORLD_PANEL_IDS.SETTINGS].includes(activeFloatingPanelId) ? (
              <>
                <PropertySection title="지형 편집" summary="브러시·영역" defaultOpen flush>
                <TerrainEditorPanel environment={editor.siteEnvironment} brush={terrainBrush} gridCellSize={editor.gridSettings.baseSize} onBrushChange={setTerrainBrush} onEnvironmentChange={handleSiteEnvironmentChange} areaSelection={terrainAreaSelection} onAreaSelectionChange={setTerrainAreaSelection} />
                </PropertySection>
                <PropertySection title="부지·환경 설정" summary="크기·배경·표시" flush>
                <EnvironmentSettingsPanel
                  environment={editor.siteEnvironment}
                  boundaryNotice={editor.siteBoundaryNotice}
                  groundViewMode={groundViewMode}
                  onChange={handleSiteEnvironmentChange}
                  onGroundViewModeChange={setGroundViewMode}
                />
                </PropertySection>
              </>
            ) : isCompositionStep && activeFloatingPanelId === WORLD_PANEL_IDS.OBJECT_LIST ? (
              <WorldHierarchyPanel buildings={editor.buildings} siteObjects={editor.siteObjects} selectedBuildingId={editor.selectedBuilding?.id ?? null} selectedSiteObjectId={editor.selectedSiteObjectId} onSelectBuilding={handleSiteBuildingSelect} onSelectSiteObject={handleSiteObjectSelect} />
            ) : isCompositionStep ? (
              <>
                {editor.selectedBuilding ? <BuildingDetailNavigator buildings={editor.buildings} selectedBuildingId={editor.selectedBuilding.id} isSaving={isSaving} hasUnsavedChanges={hasUnsavedChanges} onPrevious={() => handleAdjacentBuilding(-1)} onNext={() => handleAdjacentBuilding(1)} /> : null}
                <ObjectDetailPanel building={editor.selectedBuilding} siteObject={editor.selectedSiteObject} siteEnvironment={editor.siteEnvironment} siteObjects={editor.siteObjects} buildings={editor.buildings} floors={editor.floors} floorCount={aboveGroundFloorCount} floorPlanSummary={editor.floorPlanSummaryByBuildingId[focusedBuilding?.id]} onBuildingChange={handleBuildingChange} onOpenFloorPlans={() => requestStepChange(WORLD_WIZARD_STEP_IDS.FLOOR_AND_EQUIPMENT)} onSiteObjectChange={(changes) => editor.selectedSiteObjectId && updateSiteObject(editor.selectedSiteObjectId, changes)} onMovementEditStart={handleMovementEditStart} onDeleteSiteObject={handleDeleteSiteSelection} />
              </>
            ) : isFloorWorkspaceStep && activeFloatingPanelId === WORLD_PANEL_IDS.OBJECTS ? (
              <FloorWorkspaceCatalog
                showFloorControls={!isEquipmentSpace}
                mode={workspaceMode}
                onModeChange={handleWorkspaceModeChange}
                allowedStructureTemplateIds={FLOOR_PLAN_TEMPLATE_IDS}
                activeStructureTemplateId={editor.activeFloorPlanTemplateId}
                activeEquipmentTemplateId={editor.activeFloorEquipmentTemplateId}
                floors={buildingFloors}
                currentFloorId={selectedFloor?.id}
                targetFloorIds={targetFloorIds}
                onTargetFloorIdsChange={setEquipmentTargetFloorIds}
                floorNavigator={floorNavigator}
                onSelectStructureTemplate={(id) => { handleWorkspaceModeChange(WORKSPACE_MODES.PLAN); selectFloorPlanTemplate(id); }}
                onSelectEquipmentTemplate={(id) => { handleWorkspaceModeChange(WORKSPACE_MODES.EQUIPMENT); selectFloorEquipmentTemplate(id); }}
              />
            ) : isFloorWorkspaceStep && activeFloatingPanelId === WORLD_PANEL_IDS.OBJECT_LIST ? (
              <FloorObjectList
                showFloorLabels={!isEquipmentSpace}
                floors={buildingFloors}
                structures={buildingFloorPlanStructures}
                equipment={editor.buildingFloorEquipment}
                selectedStructureId={editor.selectedFloorPlanStructureId}
                selectedEquipmentId={editor.selectedFloorEquipmentId}
                visibilityFilters={editor.floorPlanVisibilityFilters}
                onSelectStructure={(structure) => {
                  const targetFloorId = structure.floorId
                    ?? structure.applicationScope?.connectedFloorIds?.[0]
                    ?? selectedFloor?.id;
                  if (targetFloorId && targetFloorId !== selectedFloor?.id) navigateToFloor(targetFloorId);
                  setWorkspaceMode(WORKSPACE_MODES.PLAN);
                  handlePlanSelect(structure.id);
                }}
                onSelectEquipment={(item) => {
                  if (item.floorId && item.floorId !== selectedFloor?.id) navigateToFloor(item.floorId);
                  setWorkspaceMode(WORKSPACE_MODES.EQUIPMENT);
                  handleFloorEquipmentSelect(item.id);
                }}
                onToggleVisibility={toggleFloorPlanVisibilityFilter}
              />
            ) : isFloorWorkspaceStep && workspaceMode === WORKSPACE_MODES.PLAN ? (
              <WorldStructureProperties structure={editor.selectedFloorPlanStructure} spaces={focusedBuilding ? [{ id: focusedBuilding.id, name: focusedBuilding.name }] : []} floors={buildingFloors} currentFloorId={selectedFloor?.id} worldLocked={false} onChange={handlePlanChange} />
            ) : isFloorWorkspaceStep ? (
              <EquipmentProperties equipment={editor.selectedFloorEquipment} detailAsset={null} hasCollision={false} snapCandidate={null} placementOnly showPlacementOwnership={!isEquipmentSpace} floors={buildingFloors} spaces={currentFloorSpaces} onChange={handleFloorEquipmentChange} />
            ) : (
              <MonitoringSettingsPanel
                workspaceViewControllerRef={equipmentWorkspaceViewRef}
                cameraController={equipmentCameraControllerRef}
                key={monitoringEquipmentId}
                singleEquipment={editor.observationWorkflow.scopeType === OBSERVATION_SCOPE_TYPES.SINGLE_EQUIPMENT}
                equipment={editor.allMonitoringEquipment} selectedEquipmentId={monitoringEquipmentId}
                viewerPreset={editor.viewerPreset} onViewerPresetChange={updateViewerPreset} onEquipmentRepresentationChange={updateEquipmentRepresentationOverride}
                uploadNotice={monitoringEquipmentNotice}
                assetBindings={editor.equipmentAssetBindings} sensorBindings={editor.sensorBindings} observationPoints={editor.observationPoints} serverBindings={editor.serverBindings}
                selectedAsset={editor.selectedAssetBinding} selectedPoint={editor.selectedObservationPoint} selectedSensor={editor.selectedSensorBinding} selectedServer={editor.selectedServerBinding}
                onAddAsset={addAssetBinding} onSelectAsset={selectAssetBinding} onUpdateAsset={updateAssetBinding} onRemoveAsset={removeAssetBinding}
                onRemovePoint={removeObservationPoint} onSelectPoint={selectObservationPoint} onUpdatePoint={updateObservationPoint}
                onAddSensor={addMonitoringDevice} onSelectSensor={selectMonitoringDevice} onUpdateSensor={updateMonitoringDevice} onUpdateSensors={updateMonitoringDevices} onRemoveSensor={removeMonitoringDevice}
                onAddServer={addMonitoringBinding} onSelectServer={selectMonitoringBinding} onUpdateServer={updateMonitoringBinding}
                onUpdateEquipment={handleMonitoringEquipmentChange}
                onUploadAssetFiles={handleMonitoringAssetFiles}
                onTexturePendingChange={(delta) => setPendingAssetUploads((count) => count + delta)}
                onStartInitialViewFraming={startInitialViewFraming}
                onRequestSave={handleFinalReviewSave}
                saveDisabled={pendingAssetUploads > 0 || isSaving}
                onClose={handleFloatingPanelClose}
              />
            )}
          </FloatingPanel>
        </div>
        <footer className={styles.workspaceStatus} aria-label="편집 상태">
          <span className={styles.interactionStatus}>{interactionLabel}</span>
          <span className={styles.selectionStatus} role="status" aria-atomic="true">
            {workspaceSelection ? `선택: ${workspaceSelection.name ?? "오브젝트"}` : editor.selectedSpatialEntity && isFloorWorkspaceStep ? "선택: 공간 요소" : "선택 없음"}
          </span>
          <span className={styles.shortcutHint}>Esc 취소·선택 해제{hasTransformSelection ? " · W 이동 · E 회전" : ""}</span>
          {saveStatus ? <span className={styles.saveFeedback} role="status">{saveStatus}</span> : null}
        </footer>
      </div>
      {transitionDialog}{exitDialog}
    </main>
  );
}

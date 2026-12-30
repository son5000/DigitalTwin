import { updateEnclosureDoors } from "../generators/EnclosureGenerator";
import { applyScanAppearance } from "./scanAppearance.js";
import EnclosureDoorControls from "../components/EnclosureDoorControls";
import { advanceEnclosureDoors, captureEnclosureDoorState, enclosureDoorOverride, enclosureDoorOverrideFromState, getEnclosure, getEnclosureScanSlot, getEnclosureSurfaces, getSensorMountPose, projectSensorMount, sensorRotationTowardEquipment, withDoorOverrides } from "../model/equipmentEnclosure";
import { modelToScanSlot, scanSlotForModelPosition, scanSlotToModel } from "../model/equipmentCoordinateFrame.js";
import { createSensorSceneLayer } from "./sensorSceneLayer";
import { sceneOverlayKey } from "../model/sceneOverlayVisibility.js";
import { isImageOnlyBinding } from "../model/visionSurfaceBinding.js";
import { createSensorFrustumLayer } from "./sensorFrustumLayer.js";
import ModelLayerControls from "../components/ModelLayerControls";
import { applyModelLayerAppearance } from "./modelLayerAppearance";
import { bindSensorProjectionLayer, projectionMeshes } from "./sensorProjectionLayer";
import { createProjectionEditPreview } from "./projectionEditPreview.js";
import { applyEquipmentFaceTextures } from "./equipmentFaceTextures.js";
import { imageSurfaceFromMesh } from "../model/textureSurfaceMapping";
import { applyEquipmentEnvironment } from "./equipmentEnvironment";
import { bindViewerCamera } from "./bindViewerCamera";
import { captureWorldSnapshot, invalidateWorldSnapshot, scheduleWorldSnapshot } from "./captureWorldSnapshot";
import { SCENE_THEMES } from "@/features/digitalTwin/editor/constants/sceneThemes";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { planeOrientation } from "../model/observationGeometry.js";
import { DEFAULT_VIRTUAL_CAMERA_ASPECT, normalizeVirtualCameraAspect } from "../model/virtualCameraImageSize.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { createDualTransformControls, attachDualTransformControls, disposeDualTransformControls, detachDualTransformControls, setDualTransformDragging } from "./dualTransformControls";

import { GROUND_VIEW_MODES, getGroundViewPresentation } from "@/features/digitalTwin/editor/model/undergroundModel";
import { createTerrainMesh, createTerrainGrid } from "../terrain/TerrainMeshFactory";
import { DEFAULT_GRID_SETTINGS } from "../constants/gridSettings";
import { normalizeEquipmentEnvironment, normalizeScanLighting, EQUIPMENT_REPRESENTATIONS, resolveEquipmentRepresentation } from "@/features/digitalTwin/editor/model/viewerPreset";
import { createEquipmentObject, getEquipmentGeometrySignature } from "@/features/digitalTwin/editor/objects/EquipmentFactory";
import { addEquipmentLabel } from "../generators/generatorHelpers";
import { normalizeEquipmentPart } from "@/features/digitalTwin/editor/constants/partTemplates";
import { createPartObject } from "@/features/digitalTwin/editor/world/PartFactory";
import { applyAssetAlignment, loadBindingObject } from "@/features/digitalTwin/editor/three/EquipmentAssetViewer";
import { equipmentScanBindings } from "../model/equipmentScanBindings.js";
import { disposeObject3D } from "@/features/digitalTwin/editor/three/disposeObject3D";
import { createSiteEnvironmentObject } from "../world/SiteEnvironmentFactory";
import { focusEquipmentInWorld, updateViewerCameraRange } from "./viewerEquipmentFocus";
import { bindCameraFocusCancellation, updateCameraFocus } from "./cameraFocus";
import { setScanLoadState } from "./scanLoadState";
import { createWebGLRendererLifecycle } from "./webglRendererLifecycle.js";
import { bindSurfaceRoiInteraction } from "./surfaceRoiInteraction";
import InteractionGuide from "../components/InteractionGuide";
import { captureViewerCamera, restoreEquipmentCamera, rememberViewerCamera, restoreViewerCamera } from "./viewerCameraMemory";
import { applySensorView, sensorPoseFromCamera } from "./sensorCamera";
import { bindMonitoringLayers } from "./monitoringLayers";
import { bindEquipmentCoordinateFrame } from "./equipmentCoordinateFrameLayer.js";
import { createImageObservationBinding, moveImageObservation } from "../model/imageObservation.js";
import { createThermalObservationBinding, thermalCalibrationKey } from "../model/observationSource.js";
import { cameraThermalBinding } from "../model/thermalRoiMask.js";
import { captureObservationImage } from "../api/imageObservationAsset.js";

import styles from "./EquipmentAssetViewer.module.css";
const hasCombinedDoorVision = (sensors, equipmentId) => sensors.some((sensor) => {
  const projection = sensor.textureProjection;
  return projection?.enabled && projection.kind === "VISION"
    && ["PROXY", "BOTH"].includes(projection.target)
    && ["front-doors-outside", "rear-doors-outside"].includes(projection.surfaceId)
    && (projection.equipmentId ?? sensor.equipmentIds?.[0]) === equipmentId;
});
function fitCamera(camera, controls, object) {
  const sphere = (object.isBox3 ? object : new THREE.Box3().setFromObject(object)).getBoundingSphere(new THREE.Sphere());
  const radius = Math.max(sphere.radius, 0.5);
  const distance = radius / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.25;
  camera.position.copy(sphere.center).add(new THREE.Vector3(distance * 0.78, distance * 0.58, distance));
  camera.near = Math.max(distance / 200, 0.01);
  camera.far = Math.max(distance * 30, 100);
  camera.updateProjectionMatrix();
  controls.target.copy(sphere.center);
  controls.update();
}
function scanVertexCount(object) {
  let count = 0;
  object.traverse((child) => { if (child.isMesh || child.isPoints) count += child.geometry?.index?.count ?? child.geometry?.getAttribute("position")?.count ?? 0; });
  return count;
}

function pointer(event, element) {
  const bounds = element.getBoundingClientRect();
  return new THREE.Vector2(
    ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
    -((event.clientY - bounds.top) / bounds.height) * 2 + 1,
  );
}

function findSensorId(object, root) {
  let current = object;
  while (current && current !== root) {
    if (current.userData.sensorId) return current.userData.sensorId;
    current = current.parent;
  }
  return null;
}

const EMPTY_ITEMS = [];

function proxySignature(item) {
  const stableDoors = (value) => value ? { ...value, doors: value.doors?.map((door) => Object.fromEntries(Object.entries(door).filter(([key]) => !["open", "angle", "hideWhenOpen"].includes(key)))) } : value;
  const enclosure = item.enclosure ? { ...stableDoors(item.enclosure), rear: stableDoors(item.enclosure.rear) } : undefined;
  const siteShape = item.siteObject ? { ...item.siteObject, position: undefined, rotation: undefined } : null;
  return JSON.stringify([getEquipmentGeometrySignature({ ...item, name: "", showNameLabel: false, enclosure }), item.parts, siteShape]);
}

function scanSourceSignature(binding) {
  return JSON.stringify([binding.id, binding.assetId, binding.assetType, binding.sourceType,
    binding.sourceKey, binding.objectUrl, binding.relatedSourceKey, binding.textureSourceKey]);
}

function scanAlignmentSignature(binding, equipment) {
  const slot = binding.scanSlot ? getEnclosureScanSlot(equipment, binding.scanSlot.index, binding.scanSlot.side, binding.scanSlot.kind) : null;
  return JSON.stringify([binding.alignmentTransform, slot, equipment.dimensions]);
}

export default function EquipmentObservationScene({
  snapshotRequest,
  onSnapshot,
  equipment: sourceEquipment,
  equipmentList: sourceEquipmentList = EMPTY_ITEMS,
  overview = false,
  terrainEnvironment = null,
  gridSettings = DEFAULT_GRID_SETTINGS,
  focusEquipmentId,
  preserveWorldOnSelection = false,
  animateEquipmentFocus = false,
  focusSelectionVersion = 0,
  selectedPartId = null,
  onEquipmentSelect,
  sensors = EMPTY_ITEMS,
  assetBindings = EMPTY_ITEMS,
  viewerPreset,
  previewReadings = false,
  selectedSensorId = null,
  groundViewMode = GROUND_VIEW_MODES.VISIBLE,
  transformTools,
  theme = "dark",
  onSensorSelect,
  onSensorChange,
  onCameraControlsChange,
  onZoomChange,
  roiOptions,
  monitoringOptions,
  sensorViewId = null,
  cameraController: cameraControllerRef, onAlignmentChange, editorStage, pointOptions,
  cameraMemory: sharedCameraMemory,
  cameraResetVersion = 0,
  cameraScope = "OBSERVATION",
}) {
  // Workflow metadata does not alter any model geometry or asset sources.
  const sceneItem = (item) => item ? { ...item, metadata: { ...item.metadata, detailSetup: undefined, coordinateFrame: undefined } } : null;
  const coordinateEquipmentRef = useRef(sourceEquipment);
  useEffect(() => { coordinateEquipmentRef.current = sourceEquipment ?? sourceEquipmentList.find((item) => item.id === focusEquipmentId); }, [sourceEquipment, sourceEquipmentList, focusEquipmentId]);
  const equipmentKey = JSON.stringify(sceneItem(sourceEquipment));
  const equipmentListKey = JSON.stringify(sourceEquipmentList.map(sceneItem));
  const equipment = useMemo(() => JSON.parse(equipmentKey), [equipmentKey]);
  const equipmentList = useMemo(() => JSON.parse(equipmentListKey), [equipmentListKey]);
  const sensorViewRef = useRef(sensorViewId);
  const pointOptionsRef = useRef(pointOptions);
  const editorStageRef = useRef(editorStage);
  const alignmentCallbackRef = useRef(onAlignmentChange);
  useEffect(() => { sensorViewRef.current = sensorViewId; }, [sensorViewId]);
  useEffect(() => { pointOptionsRef.current = pointOptions; }, [pointOptions]);
  useEffect(() => { editorStageRef.current = editorStage; }, [editorStage]);
  useEffect(() => { alignmentCallbackRef.current = onAlignmentChange; }, [onAlignmentChange]);
  const [placingSensorId, setPlacingSensorId] = useState(null);
  const [placementNotice, setPlacementNotice] = useState("");
  const projectionPreviewRef = useRef(null);
  const projectionEditingRef = useRef(false);
  const placingSensorRef = useRef(null);
  useEffect(() => { placingSensorRef.current = placingSensorId === selectedSensorId ? placingSensorId : null; }, [placingSensorId, selectedSensorId]);
  const [doorOverrides, setDoorOverrides] = useState({});
  const [modelLayers, setModelLayers] = useState({});
  const modelLayersRef = useRef(modelLayers);
  useEffect(() => { modelLayersRef.current = modelLayers; }, [modelLayers]);
  const doorOverridesRef = useRef(doorOverrides);
  useEffect(() => { doorOverridesRef.current = doorOverrides; }, [doorOverrides]);
  const doorEquipment = equipmentList.find((item) => item.id === focusEquipmentId) ?? equipment ?? (equipmentList.length === 1 ? equipmentList[0] : null);
  const displayedDoorEquipment = doorEquipment ? withDoorOverrides(doorEquipment, doorOverrides[doorEquipment.id]) : null;
  const doorBinding = equipmentScanBindings(doorEquipment, assetBindings).at(-1);
  const hasVisibleEnclosure = displayedDoorEquipment?.enclosure?.enabled && (!doorBinding || doorBinding.includeProxy || ["PROXY", "COMPARE"].includes(doorBinding.displayMode));
  const selectedPointId = pointOptions?.selectedId ?? null;
  const pointEditing = pointOptions?.editing === true;
  const sensorStateRef = useRef(null);
  const readingsRef = useRef(null);
  const sensorCallbacksRef = useRef({ onSensorSelect, onSensorChange });
  // Observation regions belong to virtual-camera images. Keep them out of the
  // 3D sensor layer; VirtualCameraViewport receives the saved points separately.
  useEffect(() => { sensorStateRef.current = { sensors, observationPoints: EMPTY_ITEMS, bindings: EMPTY_ITEMS, selectedSensorId, selectedPointId, pointEditing, transformTools, previewReadings, editorStage }; }, [sensors, selectedSensorId, selectedPointId, pointEditing, transformTools, previewReadings, editorStage]);
  useEffect(() => { sensorCallbacksRef.current = { onSensorSelect, onSensorChange }; }, [onSensorSelect, onSensorChange]);
  const lightingRef = useRef(normalizeScanLighting(viewerPreset?.lighting));
  useEffect(() => { lightingRef.current = normalizeScanLighting(viewerPreset?.lighting); }, [viewerPreset?.lighting]);
  const environmentsRef = useRef(viewerPreset?.equipmentEnvironments);
  useEffect(() => { environmentsRef.current = viewerPreset?.equipmentEnvironments; }, [viewerPreset?.equipmentEnvironments]);
  const equipmentViewsRef = useRef(viewerPreset?.equipmentViews);
  useEffect(() => { equipmentViewsRef.current = viewerPreset?.equipmentViews; }, [viewerPreset?.equipmentViews]);
  const representationKey = JSON.stringify(viewerPreset?.equipmentRepresentation ?? {});
  const mountRef = useRef(null);
  const [renderError, setRenderError] = useState(null);
  const [renderAttempt, setRenderAttempt] = useState(0);
  const localCameraMemoryRef = useRef(new Map());
  const focusRequestRef = useRef(null);
  const roiFocusRequestRef = useRef(null);
  const roiOptionsRef = useRef(roiOptions);
  const monitoringOptionsRef = useRef(monitoringOptions);
  useEffect(() => { monitoringOptionsRef.current = monitoringOptions; }, [monitoringOptions]);
  useEffect(() => { roiOptionsRef.current = roiOptions; }, [roiOptions]);
  const focusRuntimeRef = useRef(null);
  const selectedScanRef = useRef(focusEquipmentId);
  useEffect(() => { selectedScanRef.current = focusEquipmentId; }, [focusEquipmentId]);
  const sceneFocusId = preserveWorldOnSelection ? null : focusEquipmentId;
  const scenePartId = preserveWorldOnSelection ? null : selectedPartId;
  const defaultOverlayVisible = Boolean(onSensorChange);
  const sceneInputsRef = useRef(null);
  useEffect(() => { sceneInputsRef.current = { equipment, equipmentList, assetBindings, representationKey, onEquipmentSelect, onCameraControlsChange, onZoomChange }; }, [equipment, equipmentList, assetBindings, representationKey, onEquipmentSelect, onCameraControlsChange, onZoomChange]);
  const structureKey = JSON.stringify((equipmentList.length ? equipmentList : equipment ? [equipment] : []).map((item) => item.id));

  useEffect(() => {
    if (renderError) return undefined;
    const { equipment, equipmentList, assetBindings } = sceneInputsRef.current;
    const onEquipmentSelect = sceneInputsRef.current.onEquipmentSelect ? (...args) => sceneInputsRef.current.onEquipmentSelect?.(...args) : null;
    const mount = mountRef.current;
    const entries = (equipmentList.length ? equipmentList : equipment ? [equipment] : []).map((item) => withDoorOverrides(item, doorOverridesRef.current[item.id]));
    if (!mount || !entries.length) return undefined;
    const cameraMemory = sharedCameraMemory ?? localCameraMemoryRef.current;
    const cameraKey = JSON.stringify([cameraScope, sceneFocusId, scenePartId, cameraResetVersion, entries.map((item) => item.id).sort()]);
    const savedCamera = cameraMemory.get(cameraKey);
    let allowDetailedFit = !savedCamera && !sensorViewRef.current;
    let frameId, onRendered;
    let dragging = false;
    let disposed = false;
    const focusEquipment = overview ? null : entries.find((item) => item.id === sceneFocusId) ?? (entries.length === 1 ? entries[0] : null);
    const origin = focusEquipment?.position ?? { x: 0, y: 0, z: 0 };
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(theme === "light" ? 0xe8eef1 : 0x0b1217);
    const renderedEquipment = new Map();
    const rendererLifecycle = createWebGLRendererLifecycle(
      () => new THREE.WebGLRenderer({ antialias: renderAttempt === 0 }),
      (error) => {
        disposed = true;
        cancelAnimationFrame(frameId);
        renderedEquipment.forEach((entry) => {
          entry.controller?.abort();
          entry.pendingScans.forEach((job) => job.controller.abort());
        });
        console.warn("[설비 3D 화면] 그래픽 화면을 중단했습니다.", error);
        setModelLayers((current) => {
          const next = { ...current };
          entries.forEach((item) => { next[item.id] = { ...next[item.id], ACTUAL: { ...next[item.id]?.ACTUAL, visible: false }, PROXY: { ...next[item.id]?.PROXY, visible: true } }; });
          return next;
        });
        setRenderError(error.message);
      },
    );
    if (!rendererLifecycle) return undefined;
    const { renderer } = rendererLifecycle;
    let pixelRatio = Math.min(window.devicePixelRatio, renderAttempt ? 1 : 1.5);
    renderer.setPixelRatio(pixelRatio);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    // The viewer's light is fixed. Camera orbiting does not change its shadow map.
    const cacheViewerShadows = true;
    renderer.shadowMap.autoUpdate = !cacheViewerShadows;
    if (cacheViewerShadows) renderer.shadowMap.needsUpdate = true;
    renderer.domElement.setAttribute("role", "img");
    renderer.domElement.setAttribute("aria-label", "설비와 센서를 탐색하는 3D 화면. 드래그하여 회전하고 스크롤하여 확대하거나 축소합니다.");
    mount.appendChild(renderer.domElement);
    const camera = new THREE.PerspectiveCamera(60, 1, 0.01, 500);
    const isDetailedLoading = () => [...renderedEquipment.values()].some((entry) => entry.loading);
    const blockInputWhileLoading = (event) => {
      if (!isDetailedLoading()) return;
      if (event.cancelable) event.preventDefault();
      event.stopImmediatePropagation();
    };
    renderer.domElement.addEventListener("pointerdown", blockInputWhileLoading, true);
    renderer.domElement.addEventListener("pointerup", blockInputWhileLoading, true);
    renderer.domElement.addEventListener("pointercancel", blockInputWhileLoading, true);
    renderer.domElement.addEventListener("wheel", blockInputWhileLoading, { capture: true, passive: false });
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    let cameraInteractionActive = false;
    let lastCameraInteraction = 0;
    const startCameraInteraction = () => { cameraInteractionActive = true; };
    const endCameraInteraction = () => { cameraInteractionActive = false; lastCameraInteraction = performance.now(); };
    const wheelCameraInteraction = () => { lastCameraInteraction = performance.now(); };
    controls.addEventListener("start", startCameraInteraction);
    controls.addEventListener("end", endCameraInteraction);
    renderer.domElement.addEventListener("wheel", wheelCameraInteraction, { passive: true });
    const stopAutomaticFit = () => { if (!isDetailedLoading()) allowDetailedFit = false; };
    controls.addEventListener("start", stopAutomaticFit);
    renderer.domElement.addEventListener("pointerdown", stopAutomaticFit, true);
    renderer.domElement.addEventListener("wheel", stopAutomaticFit, { passive: true });
    const ambientLight = new THREE.HemisphereLight(0xe8f7ff, 0x26333a, 2.1);
    const fillLight = new THREE.AmbientLight(0xffffff, 0.7);
    scene.add(ambientLight, fillLight);
    const light = new THREE.DirectionalLight(0xffffff, 2.5);
    light.position.set(5, 8, 6);
    light.castShadow = true;
    scene.add(light);

    const root = new THREE.Group();
    const equipmentRoot = new THREE.Group();
    root.add(equipmentRoot);
    scene.add(root);
    function createProxy(item) {
      if (item.siteObject && !item.enclosure?.enabled) {
        const proxy = createSiteEnvironmentObject({ ...item.siteObject, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, visible: true }, { theme, selected: false, selectionColor: SCENE_THEMES[theme].selection, edgeColor: SCENE_THEMES[theme].worldEdge });
        applyEquipmentFaceTextures(proxy, item);
        return proxy;
      }
      return createEquipmentObject({ ...item, showNameLabel: false, dimensions: { width: 1, height: 1, depth: 1, ...item.dimensions }, appearance: { color: "#6f8f9d", opacity: 1, ...item.appearance }, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, visible: true }, {
          theme, viewerTranslucent: true, enableLod: false, selected: Boolean(onEquipmentSelect && item.id === sceneFocusId), exposeParts: Boolean(onEquipmentSelect && !overview), selectedPartId: item.id === sceneFocusId ? scenePartId : null,
        });
    }
    entries.forEach((item) => {
      const displayEquipment = {
        ...item,
        dimensions: { width: 1, height: 1, depth: 1, ...item.dimensions },
        appearance: { color: "#6f8f9d", opacity: 1, ...item.appearance },
        position: {
          x: (Number(item.position?.x) || 0) - (Number(origin.x) || 0),
          y: (Number(item.position?.y) || 0) - (Number(origin.y) || 0),
          z: (Number(item.position?.z) || 0) - (Number(origin.z) || 0),
        },
        visible: true,
      };
      const logicalRoot = new THREE.Group();
      logicalRoot.position.set(displayEquipment.position.x, displayEquipment.position.y, displayEquipment.position.z);
      logicalRoot.rotation.set(Number(item.rotation?.x) || 0, Number(item.rotation?.y) || 0, Number(item.rotation?.z) || 0);
      logicalRoot.userData.equipmentId = item.id;
      const proxy = createProxy(item);
      logicalRoot.add(proxy);
      const label = addEquipmentLabel(logicalRoot, item.showNameLabel ? item.name : null, item.enclosure?.height ?? item.dimensions?.height ?? 1, SCENE_THEMES[theme].equipmentEdge, SCENE_THEMES[theme]);
      const selectedPart = !item.customAssetId && item.id === sceneFocusId && Array.isArray(item.parts)
        ? item.parts.find((part) => part?.id === scenePartId) : null;
      if (selectedPart) {
        logicalRoot.add(createPartObject(normalizeEquipmentPart(selectedPart), displayEquipment, { selected: true, theme, selectionColor: "#ffc14d" }));
      }
      equipmentRoot.add(logicalRoot);
      const labelKey = JSON.stringify([item.name, item.showNameLabel, item.enclosure?.height ?? item.dimensions?.height]);
      renderedEquipment.set(item.id, { item, object: logicalRoot, proxy, label, labelKey, proxyKey: proxySignature(item), actual: null, loading: null,
        actualScans: null, pendingScans: new Map(), failedScans: new Map(), scanAlignmentKeys: new Map(), position: logicalRoot.position.clone() });
    });
    const detailedBindings = new Map();
    entries.forEach((item) => detailedBindings.set(item.id, equipmentScanBindings(item, assetBindings)));

    function releaseScan(entry, id) {
      const pending = entry.pendingScans.get(id);
      if (pending) { pending.controller.abort(); entry.pendingScans.delete(id); }
      const scan = entry.actualScans?.get(id);
      if (!scan) return;
      entry.actualScans.delete(id);
      entry.scanAlignmentKeys.delete(id);
      scan.aligned.removeFromParent();
      scan.revoke();
      disposeObject3D(scan.aligned);
    }

    function syncDetailedScans(entry, scanBindings) {
      if (disposed) return;
      if (entry.loading) { entry.needsScanSync = true; return; }
      const current = new Map(scanBindings.map((binding) => [binding.id, binding]));
      let failedSourceChanged = false;
      for (const [id, signature] of entry.failedScans) {
        if (!current.has(id) || scanSourceSignature(current.get(id)) !== signature) {
          entry.failedScans.delete(id);
          failedSourceChanged = true;
        }
      }
      if (!entry.actual || !entry.actualScans) {
        if (failedSourceChanged) entry.attempted = false;
        return;
      }
      let changed = false;
      let boundsChanged = false;
      for (const [id, scan] of entry.actualScans) {
        if (scan.sourceSignature !== scanSourceSignature(current.get(id) ?? {}) || !current.has(id)) { releaseScan(entry, id); changed = true; boundsChanged = true; }
      }
      for (const [id, job] of entry.pendingScans) {
        if (job.sourceSignature !== scanSourceSignature(current.get(id) ?? {}) || !current.has(id)) { releaseScan(entry, id); changed = true; }
      }
      if (!scanBindings.length) {
        entry.actual.removeFromParent();
        disposeObject3D(entry.actual);
        entry.actual = null; entry.actualScans = null; entry.attempted = false;
        entry.layerActual = null;
        setScanLoadState(entry.item.id, "");
        if (changed) {
          worldBounds.copy(new THREE.Box3().setFromObject(root)).union(new THREE.Box3().setFromObject(floor));
          invalidateWorldSnapshot(snapshotRequest); requestSnapshot();
        }
        return;
      }
      for (const binding of scanBindings) {
        if (entry.actualScans.has(binding.id) || entry.pendingScans.has(binding.id) || entry.failedScans.has(binding.id)) continue;
        changed = true;
        const controller = new AbortController();
        const job = { controller, sourceSignature: scanSourceSignature(binding) };
        entry.pendingScans.set(binding.id, job);
        setScanLoadState(entry.item.id, `스캔 ${entry.actualScans.size}/${scanBindings.length}개 표시 중 · 새 파일 불러오는 중…`);
        void loadBindingObject(binding, { signal: controller.signal }).then((loaded) => {
          const latest = detailedBindings.get(entry.item.id)?.find((candidate) => candidate.id === binding.id);
          if (disposed || controller.signal.aborted || entry.pendingScans.get(binding.id) !== job || !latest || scanSourceSignature(latest) !== job.sourceSignature) {
            disposeObject3D(loaded.object); loaded.revoke(); return;
          }
          const aligned = new THREE.Group(); aligned.userData.scanSlot = latest.scanSlot ?? null; aligned.add(loaded.object);
          if (!applyAssetAlignment({ actualObject: loaded.object, aligned }, latest, entry.item)) {
            disposeObject3D(aligned); loaded.revoke(); throw new Error("EMPTY_MODEL");
          }
          entry.actual.add(aligned);
          entry.actualScans.set(binding.id, { aligned, object: loaded.object, vertices: scanVertexCount(loaded.object), revoke: loaded.revoke, sourceSignature: job.sourceSignature });
          entry.scanAlignmentKeys.set(binding.id, scanAlignmentSignature(latest, entry.item));
          entry.layerActual = null;
          worldBounds.copy(new THREE.Box3().setFromObject(root)).union(new THREE.Box3().setFromObject(floor));
          invalidateWorldSnapshot(snapshotRequest);
          requestSnapshot();
        }).catch((error) => {
          if (!controller.signal.aborted) {
            entry.failedScans.set(binding.id, job.sourceSignature);
            console.warn(`[설비 표현] ${entry.item.name ?? entry.item.id} 스캔 파일만 갱신하지 못했습니다.`, error);
          }
        }).finally(() => {
          if (entry.pendingScans.get(binding.id) !== job) return;
          entry.pendingScans.delete(binding.id);
          const total = detailedBindings.get(entry.item.id)?.length ?? 0;
          setScanLoadState(entry.item.id, entry.actualScans?.size === total ? "스캔 모델 준비 완료"
            : `스캔 ${entry.actualScans?.size ?? 0}/${total}개 표시 중 · 파일 확인 필요`);
          if (!disposed) syncEquipmentRepresentations();
        });
      }
      if (changed) {
        if (!entry.pendingScans.size) setScanLoadState(entry.item.id, entry.actualScans.size === scanBindings.length
          ? "스캔 모델 준비 완료" : `스캔 ${entry.actualScans.size}/${scanBindings.length}개 표시 중 · 파일 확인 필요`);
        if (boundsChanged) worldBounds.copy(new THREE.Box3().setFromObject(root)).union(new THREE.Box3().setFromObject(floor));
        invalidateWorldSnapshot(snapshotRequest); requestSnapshot();
      }
    }

    async function ensureDetailed(entry, scanBindings) {
      if (disposed || entry.actual || entry.loading || entry.attempted || !scanBindings?.length) return entry.loading;
      entry.attempted = true;
      const controller = new AbortController();
      entry.controller = controller;
      setScanLoadState(entry.item.id, "모델을 불러오는 중입니다…");
      entry.loading = (async () => {
        const actual = new THREE.Group();
        const scans = new Map();
        actual.userData.releaseAssetSources = () => scans.forEach((scan) => scan.revoke());
        let firstError = null;
        const progress = scanBindings.map(() => 0);
        function report(index, fraction) {
          if (!snapshotRequest?.loading || disposed || controller.signal.aborted) return;
          progress[index] = fraction;
          snapshotRequest.loading.models(progress.reduce((sum, n) => sum + n, 0) / progress.length);
        }
        function load(index, parallelScan = false) {
          return loadBindingObject(scanBindings[index], {
            signal: controller.signal, parallelScan, onProgress: (fraction) => report(index, fraction),
          });
        }
        // Parse both sides concurrently on capable desktops but always attach
        // them in saved order so surface paths and projection targets stay stable.
        const pair = !overview && navigator.hardwareConcurrency >= 6 && navigator.deviceMemory >= 8
          && scanBindings.length === 2 && scanBindings.every((b) =>
            b.sourceType === "UPLOAD" && (b.assetType === "OBJ" || b.assetType === "GLB"));
        const second = pair ? load(1, true).then((loaded) => ({ loaded }), (error) => ({ error })) : null;
        const discardSecond = () => second.then(({ loaded }) => {
          if (loaded) { disposeObject3D(loaded.object); loaded.revoke(); }
        });
        if (second) controller.signal.addEventListener("abort", discardSecond, { once: true });
        for (const [index, binding] of scanBindings.entries()) {
          if (disposed || controller.signal.aborted) return;
          try {
            let loaded;
            if (index === 1 && second) {
              controller.signal.removeEventListener("abort", discardSecond);
              const result = await second;
              if (!result.loaded) throw result.error;
              loaded = result.loaded;
            } else loaded = await load(index);
            if (disposed || controller.signal.aborted) { disposeObject3D(loaded.object); loaded.revoke(); return; }
            const aligned = new THREE.Group();
            aligned.userData.scanSlot = binding.scanSlot ?? null;
            aligned.add(loaded.object);
            if (!applyAssetAlignment({ actualObject: loaded.object, aligned }, binding, entry.item)) {
              disposeObject3D(aligned); loaded.revoke(); throw new Error("EMPTY_MODEL");
            }
            const latest = (detailedBindings.get(entry.item.id) ?? []).find((item) => item.id === binding.id);
            applyScanAppearance(loaded.object, latest?.scanAppearance ?? binding.scanAppearance);
            if (!entry.actual) {
              entry.object.add(actual);
              entry.actual = actual;
              entry.actualScans = scans;
            }
            actual.add(aligned);
            scans.set(binding.id, { aligned, object: loaded.object, vertices: scanVertexCount(loaded.object), revoke: loaded.revoke, sourceSignature: scanSourceSignature(binding) });
            entry.scanAlignmentKeys.set(binding.id, scanAlignmentSignature(binding, entry.item));
            setScanLoadState(entry.item.id, `스캔 ${scans.size}/${scanBindings.length}개 표시 중…`);
            report(index, 1);
            // A single scan is fitted and scheduled once just after this loop.
            if (scans.size === 1 && scanBindings.length > 1) {
              worldBounds.copy(new THREE.Box3().setFromObject(root)).union(new THREE.Box3().setFromObject(floor));
              invalidateWorldSnapshot(snapshotRequest);
              requestSnapshot();
            }
            // Let the first scan paint before restoring the next large geometry.
            if (scans.size < scanBindings.length) await new Promise((resolve) => setTimeout(resolve, 0));
          } catch (error) {
            if (disposed || controller.signal.aborted) return;
            entry.failedScans.set(binding.id, scanSourceSignature(binding));
            firstError ??= error;
          }
        }
        if (disposed || controller.signal.aborted) return;
        if (!scans.size) throw firstError ?? new Error("EMPTY_MODEL");
        setScanLoadState(entry.item.id, scans.size === scanBindings.length ? "스캔 모델 준비 완료" : `스캔 ${scans.size}/${scanBindings.length}개 표시 중 · 나머지 파일 확인 필요`);
        invalidateWorldSnapshot(snapshotRequest);
        requestSnapshot();
        worldBounds.copy(new THREE.Box3().setFromObject(root)).union(new THREE.Box3().setFromObject(floor));
        if (allowDetailedFit && entry.item.id === sceneFocusId && !scenePartId) {
          if (animateEquipmentFocus) focusEquipmentInWorld(focusRuntime, entry.object, entry.item);
          else fitCamera(camera, controls, actual);
          allowDetailedFit = false;
        }
      })().catch((error) => {
        if (controller.signal.aborted) return;
        setScanLoadState(entry.item.id, error.message.includes("LIMIT") ? "모델이 표시 용량 제한을 초과했습니다. 기존 설비를 표시합니다." : "스캔 모델 로딩 실패. 다시 선택하여 재시도하세요.");
        console.warn(`[설비 표현] ${entry.item.name ?? entry.item.id} 상세 모델을 표시하지 못해 간략 모델로 복구했습니다.`, error);
        entry.actual = null;
        entry.actualScans = null;
      }).finally(() => {
        entry.loading = null;
        if (entry.controller === controller) entry.controller = null;
        if (!disposed && !controller.signal.aborted && entry.needsScanSync) {
          entry.needsScanSync = false;
          if (entry.actual) syncDetailedScans(entry, detailedBindings.get(entry.item.id) ?? []);
          else entry.attempted = false;
        }
      });
      return entry.loading;
    }

    function syncEquipmentRepresentations() {
      if (disposed) return;
      renderedEquipment.forEach((entry, equipmentId) => {
        const selected = equipmentId === selectedScanRef.current;
        if (!selected) {
          if (entry.attempted) {
            entry.controller?.abort();
            entry.pendingScans.forEach((job) => job.controller.abort());
            entry.pendingScans.clear();
            if (entry.actual) {
              entry.actual.removeFromParent();
              entry.actual.userData.releaseAssetSources?.();
              disposeObject3D(entry.actual);
              entry.actual = null;
              entry.actualScans = null;
              entry.scanAlignmentKeys.clear();
            }
            entry.attempted = false;
            entry.failedScans.clear();
            setScanLoadState(equipmentId, "");
          }
          entry.proxy.visible = true;
          const settings = modelLayersRef.current[equipmentId]?.PROXY;
          if (entry.unselectedLayers !== settings) { applyModelLayerAppearance(entry.proxy, settings, true); entry.unselectedLayers = settings; }
          entry.proxy.visible = settings?.visible ?? true;
          return;
        }
        const scanBindings = detailedBindings.get(equipmentId) ?? [];
        const binding = scanBindings.at(-1);
        const representation = resolveEquipmentRepresentation({
          preset: { equipmentRepresentation: JSON.parse(sceneInputsRef.current.representationKey) },
          equipmentId,
          hasDetailedModel: scanBindings.length > 0,
          selected,
          distance: camera.position.distanceTo(entry.object.getWorldPosition(new THREE.Vector3())),
        });
        const layers = modelLayersRef.current[equipmentId];
        const showDetailed = scanBindings.length > 0 && (layers?.ACTUAL?.visible ?? (sensorCallbacksRef.current.onSensorChange ? binding.displayMode !== "PROXY" : representation === EQUIPMENT_REPRESENTATIONS.DETAILED)) && !scenePartId;
        entry.proxy.visible = !showDetailed || hasCombinedDoorVision(sensorStateRef.current?.sensors ?? [], equipmentId)
          || Boolean(entry.actual && scanBindings.some((scan) => scan.includeProxy || scan.displayMode === "COMPARE"))
          || Boolean(entry.actual && !entry.actualScans?.size) || Boolean(entry.attempted && !entry.loading && !entry.actual);
        if (entry.actual) entry.actual.visible = showDetailed;
        else if (showDetailed && !entry.attempted && !entry.loading) void ensureDetailed(entry, scanBindings).then(() => {
          if (!disposed && entry.actual) syncEquipmentRepresentations();
        });
        if (entry.layerSource !== layers || entry.layerActual !== entry.actual || entry.layerDefault !== `${entry.proxy.visible}:${showDetailed}`) {
          entry.layerDefault = `${entry.proxy.visible}:${showDetailed}`;
          entry.layerSource = layers; entry.layerActual = entry.actual;
          applyModelLayerAppearance(entry.proxy, layers?.PROXY, entry.proxy.visible);
          applyModelLayerAppearance(entry.actual, layers?.ACTUAL, showDetailed);
        } else {
          entry.proxy.visible = layers?.PROXY?.visible ?? entry.proxy.visible;
          if (entry.actual) entry.actual.visible = layers?.ACTUAL?.visible ?? showDetailed;
        }
      });
    }

    const bounds = new THREE.Box3().setFromObject(equipmentRoot);
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const span = Math.max(size.x, size.z, 2) * 3;
    const floor = terrainEnvironment ? createTerrainMesh(terrainEnvironment) : new THREE.Mesh(
      new THREE.PlaneGeometry(span, span),
      new THREE.MeshStandardMaterial({ color: theme === "light" ? 0xcbd5da : 0x17242b, roughness: 0.94, metalness: 0 }),
    );
    if (!terrainEnvironment) {
      floor.rotation.x = -Math.PI / 2;
      floor.position.set(center.x, bounds.min.y - 0.015, center.z);
    }
    floor.receiveShadow = true;
    scene.add(floor);
    const grid = terrainEnvironment
      ? createTerrainGrid(terrainEnvironment, [], gridSettings.baseSize, { grid: SCENE_THEMES[theme].worldEdge, gridCenter: SCENE_THEMES[theme].worldEdge, edge: SCENE_THEMES[theme].worldEdge })
      : new THREE.GridHelper(span, 20, theme === "light" ? 0x6f8792 : 0x557484, theme === "light" ? 0x9fb0b7 : 0x2b424d);
    if (!terrainEnvironment) grid.position.set(center.x, bounds.min.y, center.z);
    scene.add(grid);
    let environmentKey;
    function syncEnvironment() {
      if (terrainEnvironment) {
        if (environmentKey) return;
        const presentation = getGroundViewPresentation(groundViewMode);
        floor.visible = presentation.visible;
        grid.visible = presentation.gridVisible && gridSettings.enabled;
        floor.traverse((object) => {
          if (!object.material) return;
          object.material.transparent = presentation.transparent;
          object.material.opacity = presentation.opacity;
          object.material.depthWrite = presentation.depthWrite;
        });
        environmentKey = "terrain";
        return;
      }
      const environment = focusEquipment ? normalizeEquipmentEnvironment(environmentsRef.current?.[focusEquipment.id]) : null;
      const key = JSON.stringify(environment ?? null);
      if (key === environmentKey) return;
      applyEquipmentEnvironment({ scene, renderer, ground: floor, grid }, environment, groundViewMode, theme);
      environmentKey = key;
    }
    syncEnvironment();

    const frustumLayer = createSensorFrustumLayer({ renderer, renderedEquipment });
    const sensorLayer = createSensorSceneLayer({ root, renderedEquipment, origin, theme,
      defaultOverlayVisible, addCameraFrustum: frustumLayer.addCameraFrustum });
    const sensorMarkers = sensorLayer.markers;
    let sensorState = null;
    let sensorDisplayLayers = null, lastOverlayViewId = null, lastHighlightedPointId = null;
    let lastDoorOverrides = doorOverridesRef.current;
    let selectedMarker = null;
    let viewSensor = null;
    let viewMarker = null;
    let lastViewId;
    let orbitSnapshot = null;
    const transform = createDualTransformControls(camera, renderer.domElement, scene, { translationSnap: 0.001 });
    function syncSensors() {
      const next = sensorStateRef.current;
      const displayLayers = modelLayersRef.current;
      const displayKey = sceneOverlayKey(displayLayers);
      const viewSensorId = sensorViewRef.current;
      const highlightedPointId = monitoringOptionsRef.current?.highlightRoiId;
      const overlaysChanged = sensorDisplayLayers !== displayKey || lastOverlayViewId !== viewSensorId || lastHighlightedPointId !== highlightedPointId;
      const readings = monitoringOptionsRef.current?.readings;
      const tick = Math.floor((monitoringOptionsRef.current?.now ?? 0) / 1000);
      const readingKey = readings?.length ? tick : 0;
      if (!next || (!overlaysChanged && sensorState === next && readingsRef.current?.readings === readings && readingsRef.current?.tick === readingKey) || dragging) return false;
      if (!overlaysChanged && sensorState === next) {
        readingsRef.current = { readings, tick: readingKey };
        sensorLayer.updateReadings(readings, monitoringOptionsRef.current?.now, next.previewReadings, next.selectedPointId, next.sensors);
        sensorLayer.updateVisibility(sensorViewRef.current, undefined, modelLayersRef.current, highlightedPointId);
        return false;
      }
      sensorState = next;
      sensorDisplayLayers = displayKey;
      lastOverlayViewId = viewSensorId;
      lastHighlightedPointId = highlightedPointId;
      readingsRef.current = { readings, tick: readingKey };
      const { selectedSensorId, transformTools } = next;
      detachDualTransformControls(transform);
      sensorLayer.update({ ...next, highlightSelected: !sensorCallbacksRef.current.onSensorChange && !next.editorStage,
        readings, now: monitoringOptionsRef.current?.now, displayLayers, viewSensorId, highlightedPointId });
      selectedMarker = pointOptionsRef.current?.editing && next.selectedPointId ? sensorLayer.pointMarkers.get(next.selectedPointId) : sensorMarkers.get(selectedSensorId);
      if ((!editorStageRef.current || editorStageRef.current === "SENSOR" || (editorStageRef.current === "POINT" && selectedMarker?.userData.observationPointId)) && !pointOptionsRef.current?.placing && !placingSensorRef.current && !sensorViewRef.current && selectedMarker && sensorCallbacksRef.current.onSensorChange) attachDualTransformControls(transform, selectedMarker, transformTools, { camera });
      else { transform.translate.enabled = false; transform.rotate.enabled = false; }
      return true;
    }
    function updateSensorCamera() {
      applySensorView(camera, viewMarker, viewSensor);
    }
    function syncSensorView() {
      const id = sensorViewRef.current;
      const changed = lastViewId !== id;
      if (changed && !lastViewId && id) orbitSnapshot = captureViewerCamera(camera, controls);
      viewSensor = sensorStateRef.current?.sensors.find((sensor) => sensor.id === id);
      viewMarker = sensorMarkers.get(id);
      if (viewSensor && viewMarker) {
        detachDualTransformControls(transform);
        updateSensorCamera(); controls.enabled = false;
        focusRuntime.cameraFocus = null; allowDetailedFit = false;
      } else if (changed && lastViewId) {
        restoreViewerCamera(camera, controls, orbitSnapshot); controls.enabled = true;
        renderer.setScissorTest(false);
      }
      lastViewId = id;
      return changed;
    }
    syncSensors();

    root.traverse((object) => {
      if (!object.isMesh || object.userData.monitoringOverlay) return;
      object.castShadow = true;
      object.receiveShadow = true;
    });

    for (const control of [transform.translate, transform.rotate]) control.addEventListener("dragging-changed", (event) => {
      dragging = event.value;
      setDualTransformDragging(transform, control, event.value, sensorStateRef.current?.transformTools);
      controls.enabled = !event.value;
      if (event.value) pointerStart = null;
      if (event.value || !selectedMarker) return;
      if (selectedMarker.userData.observationPointId) {
        const thermalPoint = sensorStateRef.current.observationPoints.find((p) => p.id === selectedMarker.userData.observationPointId && p.thermalBinding);
        if (thermalPoint) {
          const host = renderedEquipment.get(thermalPoint.equipmentId);
          const world = host.object.localToWorld(selectedMarker.position.clone());
          const origin = camera.getWorldPosition(new THREE.Vector3());
          const probe = new THREE.Raycaster(origin, world.clone().sub(origin).normalize());
          const hit = projectionLayer.pickObservationSurface("THERMAL", thermalPoint.equipmentId, probe, thermalPoint.thermalBinding.sensorId);
          if (hit) {
            const position = host.object.worldToLocal(hit.point.clone());
            pointOptionsRef.current?.onChange?.(thermalPoint.id, { localPosition: { x: position.x, y: position.y, z: position.z },
              thermalBinding: createThermalObservationBinding(hit, host.item, position) });
            setPlacementNotice("");
          } else { selectedMarker.position.copy(thermalPoint.localPosition); setPlacementNotice("연결된 열화상 텍스처 안에서 영역을 이동하세요."); }
          return;
        }
        const imagePoint = selectedMarker.userData.imagePoint;
        if (imagePoint) {
          const host = renderedEquipment.get(imagePoint.equipmentId);
          const world = host.object.localToWorld(selectedMarker.position.clone());
          const origin = camera.getWorldPosition(new THREE.Vector3());
          const probe = new THREE.Raycaster(origin, world.clone().sub(origin).normalize());
          const hit = projectionLayer.pickObservationSurface("VISION", imagePoint.equipmentId, probe, imagePoint.imageBinding.sensorId);
          const imageBinding = hit && moveImageObservation(imagePoint, selectedMarker.position, host.item, sensorStateRef.current.sensors, hit.sourceUv);
          if (imageBinding) { pointOptionsRef.current?.onChange?.(imagePoint.id, { imageBinding }); setPlacementNotice(""); }
          else setPlacementNotice("이미지의 표시 범위 안에서 영역을 이동하세요.");
          sensorLayer.updateMountedPoses(sensorStateRef.current.sensors);
          return;
        }

        const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(selectedMarker.quaternion);
        const xAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(selectedMarker.quaternion).applyQuaternion(planeOrientation(normal).invert());
        pointOptionsRef.current?.onChange?.(selectedMarker.userData.observationPointId, {
          localPosition: { x: selectedMarker.position.x, y: selectedMarker.position.y, z: selectedMarker.position.z },
          ...(selectedMarker.geometry?.type === "PlaneGeometry" ? { targetNormal: { x: normal.x, y: normal.y, z: normal.z }, planeRotation: Math.atan2(xAxis.y, xAxis.x) } : {}),
        }); return;
      }
      const sensor = sensorStateRef.current.sensors.find((item) => item.id === selectedMarker.userData.sensorId);
      if (sensor?.scanSlotMount) {
        const host = renderedEquipment.get(sensor.equipmentIds?.[0]);
        const slot = getEnclosureScanSlot(host?.item, sensor.scanSlotMount.index, sensor.scanSlotMount.side, sensor.scanSlotMount.kind);
        if (!slot) return;
        const candidate = modelToScanSlot(selectedMarker.position, slot);
        const local = { x: THREE.MathUtils.clamp(candidate.x, 0, slot.dimensions.width),
          y: THREE.MathUtils.clamp(candidate.y, 0, slot.dimensions.height),
          z: THREE.MathUtils.clamp(candidate.z, -slot.dimensions.depth, 0) };
        sensorCallbacksRef.current.onSensorChange?.(sensor.id, { scanSlotMount: { ...sensor.scanSlotMount, position: local },
          position: scanSlotToModel(local, slot), rotation: { x: selectedMarker.rotation.x, y: selectedMarker.rotation.y, z: selectedMarker.rotation.z } });
        return;
      }
      if (sensor?.surfaceMount) {
        const host = renderedEquipment.get(sensor.surfaceMount.equipmentId);
        const pose = getSensorMountPose(sensor, host?.item);
        if (!pose) return;
        const anchor = projectSensorMount(pose.surface, selectedMarker.position, sensor.surfaceMount.offset);
        const neutral = getSensorMountPose({ ...sensor, rotation: {} }, host.item);
        const quaternion = new THREE.Quaternion().setFromEuler(neutral.rotation).invert().multiply(selectedMarker.quaternion);
        const rotation = new THREE.Euler().setFromQuaternion(quaternion, "XYZ");
        sensorCallbacksRef.current.onSensorChange?.(sensor.id, { surfaceMount: { ...sensor.surfaceMount, ...anchor }, rotation: { x: rotation.x, y: rotation.y, z: rotation.z } });
        return;
      }
      const base = new THREE.Vector3().fromArray(selectedMarker.userData.sensorBase ?? [0, 0, 0]);
      sensorCallbacksRef.current.onSensorChange?.(selectedMarker.userData.sensorId, {
        position: {
          x: selectedMarker.position.x - base.x,
          y: selectedMarker.position.y - base.y,
          z: selectedMarker.position.z - base.z,
        },
        rotation: { x: selectedMarker.rotation.x, y: selectedMarker.rotation.y, z: selectedMarker.rotation.z },
      });
    });

    const raycaster = new THREE.Raycaster();
    let pointerStart = null;
    let hoveredPointId = null, lastHoverAt = 0;
    function pointHit() {
      // Decorative borders have a world-unit line tolerance and used to steal
      // clicks from nearby ROIs. Only surfaces and screen-sized labels are pickable.
      const candidates = [...sensorLayer.pointMarkers.values()].filter((marker) => marker.visible && marker.parent?.visible);
      const hits = candidates.flatMap((marker) => {
        marker.updateWorldMatrix(true, true);
        const targets = [marker];
        marker.traverseVisible((child) => { if (child.isSprite) targets.push(child); });
        return raycaster.intersectObjects(targets, false).map((hit) => ({ ...hit, marker }));
      }).sort((a, b) => a.distance - b.distance);
      if (hits.length) return hits[0].marker.userData.observationPointId;
      const bounds = renderer.domElement.getBoundingClientRect();
      const cursor = raycaster.ray.origin.clone().add(raycaster.ray.direction).project(camera);
      let closest = null, distance = 14;
      for (const marker of candidates) {
        const center = marker.getWorldPosition(new THREE.Vector3()).project(camera);
        if (center.z < -1 || center.z > 1) continue;
        const pixels = Math.hypot((center.x - cursor.x) * bounds.width / 2, (center.y - cursor.y) * bounds.height / 2);
        if (pixels < distance) { distance = pixels; closest = marker.userData.observationPointId; }
      }
      return closest;
    }
    function handlePointerMove(event) {
      if (event.buttons || dragging || sensorViewRef.current) { hoveredPointId = null; renderer.domElement.style.cursor = ""; return; }
      if (performance.now() - lastHoverAt < 50) return;
      lastHoverAt = performance.now();
      raycaster.setFromCamera(pointer(event, renderer.domElement), camera); hoveredPointId = pointHit();
      renderer.domElement.style.cursor = hoveredPointId ? "pointer" : "";
    }
    function clearPointHover() { hoveredPointId = null; renderer.domElement.style.cursor = ""; }
    function handlePointerDown(event) { pointerStart = { x: event.clientX, y: event.clientY }; }
    let placingBusy = false;
    async function handlePointerUp(event) {
      if (placingBusy) return;
      if (roiOptionsRef.current?.drawing || roiOptionsRef.current?.pointPicking || sensorViewRef.current || dragging || !pointerStart || event.button !== 0 || Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) > 5) return;
      pointerStart = null;
      raycaster.setFromCamera(pointer(event, renderer.domElement), camera);
      const pointOptions = pointOptionsRef.current;
      if (pointOptions?.editing) {
        if (pointOptions.placing) {
          const entry = renderedEquipment.get(selectedScanRef.current);
          if (!entry || entry.loading) return;
          const candidates = [entry.actual, entry.proxy].filter((object) => object?.visible);
          const hit = pointOptions.textureKind ? projectionLayer.pickObservationSurface(pointOptions.textureKind, entry.item.id, raycaster)
            : raycaster.intersectObjects(candidates, true).find((hit) => {
            if (!hit.object.isMesh && !hit.object.isPoints) return false;
            for (let object = hit.object; object; object = object.parent) if (!object.visible || object.userData.monitoringOverlay || object.userData.sensorId) return false;
            return true;
          });
          if (!hit) {
            if (pointOptions.textureKind) setPlacementNotice(`${pointOptions.textureKind === "VISION" ? "비전" : "열화상"} 텍스처가 실제 표시된 부분을 클릭하세요. 수신 대기·가려진 표면에는 지정할 수 없습니다.`);
            return;
          }
          const position = entry.object.worldToLocal(hit.point.clone());
          const localMatrix = entry.object.matrixWorld.clone().invert().multiply(hit.object.matrixWorld);
          const normal = (hit.face?.normal?.clone() ?? new THREE.Vector3(0, 0, 1)).applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(localMatrix));
          let imageBinding, thermalBinding;
          if (pointOptions.textureKind === "VISION") {
            const key = thermalCalibrationKey(hit.sensor, entry.item);
            placingBusy = true; setPlacementNotice("선택한 텍스처의 원본 이미지를 보관하고 있습니다…");
            try {
              const originalImage = await captureObservationImage(hit.sensor, hit.frame);
              if (disposed || !pointOptionsRef.current?.placing || pointOptionsRef.current.placementId !== pointOptions.placementId
                || selectedScanRef.current !== entry.item.id) return;
              const currentSensor = sensorStateRef.current.sensors.find((s) => s.id === hit.sensor.id);
              if (!currentSensor || thermalCalibrationKey(currentSensor, entry.item) !== key) throw new Error("텍스처 설정이 변경되었습니다. 영역을 다시 지정하세요.");
              imageBinding = createImageObservationBinding(position, entry.item, currentSensor, originalImage, hit.sourceUv);
            } catch (error) { if (!disposed) setPlacementNotice(error.message); return; }
            finally { placingBusy = false; }
          } else if (pointOptions.textureKind === "THERMAL") {
            thermalBinding = createThermalObservationBinding(hit, entry.item, position);
          }
          const createdId = pointOptions.onAdd?.(entry.item.id, { x: position.x, y: position.y, z: position.z }, { x: normal.x, y: normal.y, z: normal.z }, imageBinding, thermalBinding);
          if (createdId) pointOptions.onSelect?.(createdId);
          setPlacementNotice(""); pointOptions.onPlaced?.(); return;
        }
        const id = pointHit();
        if (id) pointOptions.onSelect?.(id);
        return;
      }
      if (placingSensorRef.current) {
        const sensor = sensorStateRef.current.sensors.find((item) => item.id === placingSensorRef.current);
        if (isImageOnlyBinding(sensor)) { setPlacingSensorId(null); return; }
        const entry = renderedEquipment.get(sensor?.equipmentIds?.[0]);
        if (!entry || !sensor) return;
        const visible = (object) => { for (let current = object; current; current = current.parent) if (!current.visible) return false; return true; };
        const hit = raycaster.intersectObject(entry.object, true).find((hit) => hit.object.isMesh && visible(hit.object));
        const panel = hit?.object.userData.enclosurePanel;
        if (!panel) { setPlacementNotice("캐비넷의 내벽이나 문을 선택하세요."); return; }
        entry.object.updateWorldMatrix(true, false);
        const point = entry.object.worldToLocal(hit.point.clone());
        const worldNormal = hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld));
        const normal = worldNormal.transformDirection(entry.object.matrixWorld.clone().invert());
        const surface = getEnclosureSurfaces(entry.item).find((surface) => (surface.id === panel || surface.id.startsWith(panel + "-")) && surface.normal.dot(normal) > .9);
        if (!surface) { setPlacementNotice("내벽 또는 문의 앞뒤 면을 선택하세요."); return; }
        const anchor = projectSensorMount(surface, point);
        const surfaceMount = { equipmentId: entry.item.id, surfaceId: surface.id, ...anchor };
        sensorCallbacksRef.current.onSensorChange?.(sensor.id, { mountMode: "EQUIPMENT", scanSlotMount: null, surfaceMount,
          rotation: sensorRotationTowardEquipment(entry.item, null, surfaceMount) });
        setPlacingSensorId(null); setPlacementNotice("");
        return;
      }
      const pointId = pointHit();
      if (pointId && pointOptions?.onSelect) { pointOptions.onSelect(pointId); return; }
      const hit = raycaster.intersectObjects([...sensorMarkers.values()].filter((marker) => marker.visible), true)[0];
      const sensorId = hit ? findSensorId(hit.object, root) : null;
      if (sensorId) { sensorCallbacksRef.current.onSensorSelect?.(sensorId); return; }
      if (!onEquipmentSelect) return;
      const visible = (object) => {
        for (let current = object; current; current = current.parent) if (!current.visible) return false;
        return true;
      };
      let object = raycaster.intersectObject(equipmentRoot, true).find((entry) => visible(entry.object))?.object;
      let partId = null;
      while (object && object !== equipmentRoot) {
        partId ??= object.userData.customEquipmentPartId ?? object.userData.partId;
        if (object.userData.equipmentId) { onEquipmentSelect(object.userData.equipmentId, partId); return; }
        object = object.parent;
      }
      onEquipmentSelect(null);
    }
    renderer.domElement.addEventListener("pointerdown", handlePointerDown);
    renderer.domElement.addEventListener("pointerup", handlePointerUp);
    renderer.domElement.addEventListener("pointermove", handlePointerMove);
    renderer.domElement.addEventListener("pointerleave", clearPointHover);
    let focusObject = focusEquipment ? renderedEquipment.get(focusEquipment.id).object : equipmentRoot;
    if (scenePartId) focusObject.traverse((object) => {
      if ((object.isGroup && object.userData.customEquipmentPartId === scenePartId) || (object.isMesh && object.userData.partId === scenePartId)) focusObject = object;
    });
    const focusRuntime = { activeCamera: camera, orbitControls: controls, container: mount };
    const roiInteraction = bindSurfaceRoiInteraction({ renderer, camera, controls, renderedEquipment,
      getOptions: () => roiOptionsRef.current ?? {},
      getPointMarker: (id) => sensorLayer.pointMarkers.get(id),
      focus: (object) => {
        const request = JSON.stringify([roiOptionsRef.current?.selectedId, roiOptionsRef.current?.focusVersion]);
        if (roiFocusRequestRef.current === request) return;
        roiFocusRequestRef.current = request;
        focusEquipmentInWorld(focusRuntime, object, renderedEquipment.get(object.userData.equipmentId)?.item);
      },
      cancelFocus: () => { focusRuntime.cameraFocus = null; },
    });
    focusRuntimeRef.current = { runtime: focusRuntime, renderedEquipment };
    const viewObject = () => {
      const bounds = new THREE.Box3();
      const entries = focusEquipment ? [renderedEquipment.get(focusEquipment.id)] : [...renderedEquipment.values()];
      for (const entry of entries) for (const object of [entry?.proxy, entry?.actual]) if (object?.visible) bounds.union(new THREE.Box3().setFromObject(object));
      if (overview && floor.visible) bounds.union(new THREE.Box3().setFromObject(floor));
      return bounds.isEmpty() ? new THREE.Box3().setFromObject(focusObject) : bounds;
    };
    const stopFit = () => { allowDetailedFit = false; focusRuntime.cameraFocus = null; };
    const coordinateLayer = bindEquipmentCoordinateFrame({ renderer, camera, controls, renderedEquipment, theme,
      getSelectedSensor: () => sensorStateRef.current?.sensors.find((item) => item.id === sensorStateRef.current?.selectedSensorId),
      getEquipment: () => coordinateEquipmentRef.current, getStage: () => editorStageRef.current, getBinding: (id) => detailedBindings.get(id)?.at(-1) });
    const focusedDoorSource = () => sceneInputsRef.current.equipmentList.find((item) => item.id === focusEquipment?.id)
      ?? (sceneInputsRef.current.equipment?.id === focusEquipment?.id ? sceneInputsRef.current.equipment : null);
    let editPreview = null;
    function releaseEditPreview() {
      editPreview?.dispose();
      editPreview = null;
    }
    let virtualCameraAspect = DEFAULT_VIRTUAL_CAMERA_ASPECT;
    const cameraApi = {
      pauseForProjectionEdit() {
        projectionEditingRef.current = true;
        return () => { projectionEditingRef.current = false; };
      },
      watchProjectionPreview(request) {
        projectionPreviewRef.current = request;
        return () => {
          if (projectionPreviewRef.current === request) projectionPreviewRef.current = null;
        };
      },
      pickProjectionSurface(equipmentId, event, canvas) {
        const entry = renderedEquipment.get(equipmentId);
        if (!entry || !editPreview) return null;
        raycaster.setFromCamera(pointer(event, canvas), editPreview.camera);
        const visible = (object) => { for (let current = object; current; current = current.parent) if (!current.visible) return false; return true; };
        const candidates = [["ACTUAL", entry.actual], ["PROXY", entry.proxy]].flatMap(([kind, model]) => projectionMeshes(model).map((item) => ({ ...item, kind })));
        const hit = raycaster.intersectObjects(candidates.map((item) => item.object), false).find((item) => visible(item.object));
        const target = hit && candidates.find((item) => item.object === hit.object);
        if (!target) return null;
        const panel = hit.object.userData.enclosurePanel;
        const normal = hit.face?.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld))
          .applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(entry.object.matrixWorld.clone().invert()));
        const surface = normal && getEnclosureSurfaces(entry.item).find((s) => (s.id === panel || (panel && s.id.startsWith(`${panel}-`))) && s.normal.dot(normal) > .9);
        return { target: target.kind, equipmentId: entry.item.id,
          surfaceId: surface?.id ?? "", meshPath: target.kind === "ACTUAL" ? target.path : null, meshName: hit.object.name || "선택한 부분",
          surfaceMapping: surface ? null : imageSurfaceFromMesh(hit.object, entry.object, normal) };
      },
      equipmentId: focusEquipment?.id,
      captureDoorState: () => {
        const source = focusedDoorSource();
        return source ? captureEnclosureDoorState(withDoorOverrides(source, doorOverridesRef.current[source.id])) : null;
      },
      previewVirtualCamera: (savedCamera) => {
        const source = focusedDoorSource(), entry = renderedEquipment.get(source?.id);
        if (!source || !entry || entry.loading) return false;
        virtualCameraAspect = normalizeVirtualCameraAspect(savedCamera.view?.aspect);
        if (savedCamera.doorState) {
          const override = enclosureDoorOverrideFromState(source, savedCamera.doorState);
          if (override) {
            const next = { ...doorOverridesRef.current, [source.id]: override };
            doorOverridesRef.current = next;
            setDoorOverrides(next);
            entry.item = withDoorOverrides(source, override);
            entry.doorTarget = entry.item;
            updateEnclosureDoors(entry.proxy, entry.item);
            sensorLayer.updateMountedPoses(sensorStateRef.current?.sensors ?? []);
          }
        }
        stopFit();
        return restoreEquipmentCamera(camera, controls, savedCamera.view);
      },
      focusThermal: (sensorIds, equipmentId) => {
        const entry = renderedEquipment.get(equipmentId);
        if (!entry || !sensorIds?.length || sensorViewRef.current) return false;
        const equipmentBounds = new THREE.Box3().setFromObject(entry.proxy ?? entry.actual);
        if (equipmentBounds.isEmpty() && entry.actual) equipmentBounds.setFromObject(entry.actual);
        if (equipmentBounds.isEmpty()) return false;
        const equipmentSphere = equipmentBounds.getBoundingSphere(new THREE.Sphere());
        const bounds = new THREE.Box3(), directions = new THREE.Vector3();
        let firstDirection = null;
        for (const id of sensorIds) {
          const sensor = sensorStateRef.current?.sensors.find((item) => item.id === id);
          const marker = sensorMarkers.get(id);
          if (!sensor || !marker) continue;
          const sensorCamera = new THREE.PerspectiveCamera();
          applySensorView(sensorCamera, marker, sensor);
          const direction = sensorCamera.getWorldDirection(new THREE.Vector3());
          firstDirection ??= direction.clone();
          const raycaster = new THREE.Raycaster();
          for (const y of [-.7, 0, .7]) for (const x of [-.7, 0, .7]) {
            raycaster.setFromCamera(new THREE.Vector2(x, y), sensorCamera);
            const point = raycaster.ray.intersectBox(equipmentBounds, new THREE.Vector3());
            if (point) bounds.expandByPoint(point);
          }
          directions.add(direction);
        }
        if (!firstDirection) return false;
        if (bounds.isEmpty()) bounds.expandByPoint(equipmentSphere.center);
        stopFit(); camera.zoom = 1;
        const focusSphere = bounds.getBoundingSphere(new THREE.Sphere());
        const radius = Math.max(focusSphere.radius, equipmentSphere.radius * .18, .15);
        const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
        const narrowHalfFov = Math.atan(Math.tan(halfFov) * Math.min(1, camera.aspect));
        const distance = Math.max(radius / Math.sin(narrowHalfFov) * 1.7, equipmentSphere.radius * 1.5);
        const direction = directions.lengthSq() > 1e-6 ? directions.normalize() : firstDirection;
        camera.position.copy(focusSphere.center).addScaledVector(direction, -distance);
        camera.up.set(0, Math.abs(direction.y) > .95 ? 0 : 1, Math.abs(direction.y) > .95 ? 1 : 0);
        controls.target.copy(focusSphere.center);
        camera.near = Math.max(.001, distance / 1000);
        camera.far = Math.max(100, distance * 30);
        camera.updateProjectionMatrix(); controls.update();
        return true;
      },
      focusObservation: (point) => {
        const entry = renderedEquipment.get(point?.equipmentId);
        if (!entry || !point?.localPosition || sensorViewRef.current) return false;
        const source = sceneInputsRef.current.equipmentList?.find((item) => item.id === point.equipmentId)
          ?? (sceneInputsRef.current.equipment?.id === point.equipmentId ? sceneInputsRef.current.equipment : entry.item);
        const matchedSlot = source.enclosure?.enabled ? scanSlotForModelPosition(source, point.localPosition) : null;
        const slot = matchedSlot && modelToScanSlot(point.localPosition, matchedSlot).z < -.015 ? matchedSlot : null;
        if (slot) {
          const displayed = withDoorOverrides(source, doorOverridesRef.current[source.id]);
          const set = slot.side === "REAR" ? getEnclosure(displayed).rear : getEnclosure(displayed);
          if (!set.doors[slot.index]?.open) {
            const override = enclosureDoorOverride(source, displayed, slot.index, true, slot.side);
            const next = { ...doorOverridesRef.current, [source.id]: override };
            doorOverridesRef.current = next; setDoorOverrides(next);
            entry.item = withDoorOverrides(source, override);
            entry.doorTarget = entry.item;
            updateEnclosureDoors(entry.proxy, entry.item);
            sensorLayer.updateMountedPoses(sensorStateRef.current?.sensors ?? []);
          }
        }
        entry.object.updateWorldMatrix(true, false);
        const roiPosition = entry.object.localToWorld(new THREE.Vector3(point.localPosition.x, point.localPosition.y, point.localPosition.z));
        const bounds = new THREE.Box3().setFromObject(entry.proxy);
        if (bounds.isEmpty()) bounds.setFromObject(entry.actual ?? entry.object);
        if (bounds.isEmpty()) return false;
        const sphere = bounds.getBoundingSphere(new THREE.Sphere());
        const target = sphere.center.clone().lerp(roiPosition, .8);
        const direction = slot ? new THREE.Vector3(0, 0, slot.side === "REAR" ? -1 : 1)
          .applyQuaternion(entry.object.getWorldQuaternion(new THREE.Quaternion())).normalize()
          : camera.position.clone().sub(controls.target).normalize();
        if (direction.lengthSq() < .5) direction.set(0, .2, 1).normalize();
        const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
        const narrowHalfFov = Math.atan(Math.tan(halfFov) * Math.min(1, camera.aspect));
        const distance = Math.max(2, sphere.radius * .45 / Math.sin(narrowHalfFov));
        stopFit(); camera.zoom = 1.5;
        camera.position.copy(target).addScaledVector(direction, distance);
        camera.up.set(0, 1, 0);
        controls.target.copy(target);
        camera.near = Math.max(.001, distance / 1000);
        camera.far = Math.max(100, distance * 30);
        camera.updateProjectionMatrix(); controls.update();
        return true;
      },
      temperatureForObservation: (point) => projectionLayer.sampleObservationTemperature(point),
      displayedThermalFrame: (sensorId) => projectionLayer.displayedThermalFrame(sensorId),
      temperatureForVirtualCamera: (equipmentId, thermalMap) => projectionLayer.sampleCameraTemperature(equipmentId, thermalMap),
      thermalBindingForRegion: (rect) => {
        if (!rect || isDetailedLoading()) return null;
        projectionLayer.update({ forceThermal: true });
        try {
          const map = captureWorldSnapshot({ renderer, scene, roots: [equipmentRoot, floor], camera,
            includeThermalMap: true, thermalRegion: rect, imageAspect: virtualCameraAspect });
          return cameraThermalBinding(map, projectionLayer.displayedThermalFrame);
        } finally { projectionLayer.update(); }
      },
      placeSensorFromView: (sensorId) => {
        const entry = renderedEquipment.get(focusEquipment?.id);
        if (!entry || isDetailedLoading() || !sensorCallbacksRef.current.onSensorChange) return false;
        stopFit();
        sensorCallbacksRef.current.onSensorChange(sensorId, sensorPoseFromCamera(camera, entry.object));
        return true;
      },
      coordinateBounds: coordinateLayer.bounds,
      previewCoordinateFrame: coordinateLayer.preview,
      pickCoordinateOrigin: coordinateLayer.pick,
      coordinateFront: (yaw) => { stopFit(); coordinateLayer.front(yaw); },
      ready: () => Boolean(viewObject()), capture: () => captureViewerCamera(camera, controls),
      captureImage: ({ thermal = false, includeThermalMap = false, outputCanvas } = {}) => {
        if (isDetailedLoading()) return null;
        if (includeThermalMap && !thermal) {
          projectionLayer.update({ forceThermal: true });
          try {
            if (!projectionLayer.isReady()) return null;
            return captureWorldSnapshot({ renderer, scene, roots: [equipmentRoot, floor], camera,
              selectionColors: [SCENE_THEMES[theme].selection, "#ffc14d"], includeThermalMap, thermalImage: false, highResolution: true, imageAspect: virtualCameraAspect, outputCanvas });
          } finally { projectionLayer.update(); }
        }
        if (thermal) {
          projectionLayer.update();
          if (!projectionLayer.isReady()) return null;
        }
        return captureWorldSnapshot({ renderer, scene, roots: [equipmentRoot, floor], camera,
          selectionColors: [SCENE_THEMES[theme].selection, "#ffc14d"], includeThermalMap, highResolution: true, imageAspect: virtualCameraAspect, outputCanvas });
      },
      pickImagePoint: (u, v, textureKind = null) => {
        const entry = renderedEquipment.get(focusEquipment?.id);
        if (!entry || entry.loading) return null;
        const snapshotCamera = camera.clone(); snapshotCamera.aspect = virtualCameraAspect;
        snapshotCamera.updateProjectionMatrix(); snapshotCamera.updateMatrixWorld(true);
        const probe = new THREE.Raycaster();
        probe.params.Points.threshold = .02;
        probe.setFromCamera(new THREE.Vector2(u * 2 - 1, 1 - v * 2), snapshotCamera);
        const candidates = [entry.actual, entry.proxy].filter((object) => object?.visible);
        const hit = textureKind ? projectionLayer.pickObservationSurface(textureKind, entry.item.id, probe)
          : probe.intersectObjects(candidates, true).find((result) => {
            if (!result.object.isMesh && !result.object.isPoints) return false;
            for (let object = result.object; object; object = object.parent) if (!object.visible || object.userData.monitoringOverlay || object.userData.sensorId) return false;
            return true;
          });
        if (!hit) return null;
        const local = entry.object.worldToLocal(hit.point.clone());
        const localMatrix = entry.object.matrixWorld.clone().invert().multiply(hit.object.matrixWorld);
        const normal = (hit.face?.normal?.clone() ?? new THREE.Vector3(0, 0, 1)).applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(localMatrix)).normalize();
        return { position: { x: local.x, y: local.y, z: local.z }, normal: { x: normal.x, y: normal.y, z: normal.z },
          sensor: hit.sensor ?? null, frame: hit.frame ?? null, hit, equipment: entry.item };
      },
      projectImagePointToPlane: (u, v, anchorPosition = null) => {
        const entry = renderedEquipment.get(focusEquipment?.id);
        if (!entry || entry.loading) return null;
        const snapshotCamera = camera.clone(); snapshotCamera.aspect = virtualCameraAspect;
        snapshotCamera.updateProjectionMatrix(); snapshotCamera.updateMatrixWorld(true);
        entry.object.updateWorldMatrix(true, false);
        const anchor = anchorPosition
          ? entry.object.localToWorld(new THREE.Vector3(anchorPosition.x, anchorPosition.y, anchorPosition.z))
          : entry.object.getWorldPosition(new THREE.Vector3());
        const worldNormal = snapshotCamera.getWorldDirection(new THREE.Vector3()).negate();
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(worldNormal, anchor);
        const probe = new THREE.Raycaster();
        probe.setFromCamera(new THREE.Vector2(u * 2 - 1, 1 - v * 2), snapshotCamera);
        const worldPoint = probe.ray.intersectPlane(plane, new THREE.Vector3());
        if (!worldPoint) return null;
        const local = entry.object.worldToLocal(worldPoint);
        const normal = worldNormal.transformDirection(entry.object.matrixWorld.clone().invert());
        return { position: { x: local.x, y: local.y, z: local.z },
          normal: { x: normal.x, y: normal.y, z: normal.z }, equipment: entry.item };
      },
      preview: (view) => { stopFit(); restoreEquipmentCamera(camera, controls, view); },
      fit: () => { stopFit(); camera.zoom = 1; fitCamera(camera, controls, viewObject()); },
      zoom: (factor) => { stopFit(); camera.zoom = Math.max(.1, Math.min(20, camera.zoom * factor)); camera.updateProjectionMatrix(); },
      zoomLevel: (value) => { stopFit(); camera.zoom = Math.max(.1, Math.min(20, value)); camera.updateProjectionMatrix(); },
      fov: (value) => { stopFit(); camera.fov = value; camera.updateProjectionMatrix(); },
      direction: (direction) => {
        stopFit(); camera.zoom = 1; fitCamera(camera, controls, viewObject());
        const distance = camera.position.distanceTo(controls.target);
        const axes = { front: [0, 0, 1], back: [0, 0, -1], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 1, 0] };
        const snapshot = captureViewerCamera(camera, controls);
        snapshot.position = controls.target.clone().addScaledVector(new THREE.Vector3(...axes[direction]), distance).toArray();
        snapshot.up = direction === "top" ? [0, 0, -1] : [0, 1, 0];
        restoreViewerCamera(camera, controls, snapshot);
      },
      floor: () => {
        const entry = renderedEquipment.get(focusEquipment?.id), binding = detailedBindings.get(focusEquipment?.id)?.at(-1);
        if (!entry?.actual || !binding?.alignmentTransform || binding.scanSlot) return;
        const bounds = new THREE.Box3().setFromObject(entry.actual);
        const aligned = entry.actualScans?.get(binding.id)?.aligned;
        if (!bounds.isEmpty() && aligned) alignmentCallbackRef.current?.({ position: { ...binding.alignmentTransform.position, y: aligned.position.y - bounds.min.y + entry.object.position.y } }, binding.id);
      },
    };
    if (cameraControllerRef) cameraControllerRef.current = cameraApi;
    const disconnectFocus = bindCameraFocusCancellation(focusRuntime, renderer.domElement);
    // Start from the complete world, then approach the selected equipment from its front.
    const initialView = !scenePartId && focusEquipment && equipmentViewsRef.current?.[focusEquipment.id];
    const restoredInitialView = !savedCamera && restoreEquipmentCamera(camera, controls, initialView, focusEquipment ? renderedEquipment.get(focusEquipment.id).object : null);
    if (restoredInitialView) allowDetailedFit = false;
    if (!restoredInitialView && !restoreViewerCamera(camera, controls, savedCamera)) {
      fitCamera(camera, controls, scenePartId ? focusObject : viewObject());
      if (animateEquipmentFocus && focusEquipment) focusEquipmentInWorld(focusRuntime, focusObject, focusEquipment);
    }
    if (viewSensor && viewMarker) updateSensorCamera();
    const worldBounds = new THREE.Box3().setFromObject(root).union(new THREE.Box3().setFromObject(floor));
    const monitoringLayers = bindMonitoringLayers({ renderedEquipment, getOptions: () => monitoringOptionsRef.current ?? {}, getSensors: () => sensorStateRef.current?.sensors ?? [] });
    const projectionContext = { renderer, renderedEquipment, markers: sensorMarkers,
      getOptions: () => monitoringOptionsRef.current, getSensors: () => sensorStateRef.current?.sensors };
    const projectionLayer = bindSensorProjectionLayer(projectionContext);
    const disconnectViewerCamera = bindViewerCamera(controls, (...args) => sceneInputsRef.current.onCameraControlsChange?.(...args), (...args) => sceneInputsRef.current.onZoomChange?.(...args));
    controls.addEventListener("end", syncEquipmentRepresentations);
    syncEquipmentRepresentations();

    function resize() {
      const rect = mount.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      renderer.setSize(rect.width, rect.height, false);
      camera.aspect = viewSensor ? Math.max(.1, Number(viewSensor.aspectRatio) || 16 / 9) : rect.width / rect.height;
      camera.updateProjectionMatrix();
      if (viewSensor) {
        const width = Math.min(rect.width, rect.height * camera.aspect), height = width / camera.aspect;
        renderer.setViewport((rect.width - width) / 2, (rect.height - height) / 2, width, height);
        renderer.setScissor((rect.width - width) / 2, (rect.height - height) / 2, width, height);
      }
    }
    const observer = new ResizeObserver(resize);
    observer.observe(mount);
    resize();
    let sampleStart = performance.now(), sampleFrames = 0;
    let previousFrame = performance.now();
    let previousShadowSignature = "";
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let previousInputs = sceneInputsRef.current;
    function syncViewerShadows() {
      if (!cacheViewerShadows) return;
      const parts = [];
      for (const entry of renderedEquipment.values()) {
        const enclosure = entry.item.enclosure;
        parts.push(entry.object.matrixWorld.elements.join(","), entry.proxy.uuid, entry.proxy.visible,
          entry.actual?.uuid, entry.actual?.visible, JSON.stringify(entry.layerSource ?? null),
          enclosure?.doors?.map((door) => `${door.open}:${door.angle}`).join(","),
          enclosure?.rear?.doors?.map((door) => `${door.open}:${door.angle}`).join(","));
        for (const [id, scan] of entry.actualScans ?? []) {
          parts.push(id, scan.aligned.uuid, entry.scanAlignmentKeys.get(id));
        }
      }
      const addMarker = (marker) => {
        marker.updateWorldMatrix(true, false);
        parts.push(marker.id, marker.visible, marker.matrixWorld.elements.join(","));
      };
      for (const marker of sensorMarkers.values()) addMarker(marker);
      for (const marker of sensorLayer.pointMarkers.values()) addMarker(marker);
      const signature = parts.join("|");
      if (signature !== previousShadowSignature) {
        previousShadowSignature = signature;
        renderer.shadowMap.needsUpdate = true;
      }
    }
    function syncEquipmentInputs() {
      const next = sceneInputsRef.current;
      if (previousInputs === next || dragging) return;
      const priorEquipment = previousInputs.equipmentList.length ? previousInputs.equipmentList : previousInputs.equipment ? [previousInputs.equipment] : [];
      const nextEquipment = next.equipmentList.length ? next.equipmentList : next.equipment ? [next.equipment] : [];
      const equipmentChanged = priorEquipment.length !== nextEquipment.length || priorEquipment.some((item, index) => item !== nextEquipment[index]);
      let scanAlignmentChanged = false;
      previousInputs = next;
      const previousScans = JSON.stringify([...detailedBindings].map(([id, scans]) => [id, scans.map(scanSourceSignature)]));
      detailedBindings.clear();
      for (const source of next.equipmentList.length ? next.equipmentList : next.equipment ? [next.equipment] : []) {
        detailedBindings.set(source.id, equipmentScanBindings(source, next.assetBindings));
      }
      if (previousScans !== JSON.stringify([...detailedBindings].map(([id, scans]) => [id, scans.map(scanSourceSignature)]))) allowDetailedFit = false;
      for (const source of next.equipmentList.length ? next.equipmentList : next.equipment ? [next.equipment] : []) {
        const entry = renderedEquipment.get(source.id);
        if (!entry) continue;
        const item = withDoorOverrides(source, doorOverridesRef.current[source.id]);
        const scanBindings = detailedBindings.get(source.id) ?? [];
        const key = proxySignature(item);
        entry.object.position.set((item.position?.x ?? 0) - (origin.x ?? 0), (item.position?.y ?? 0) - (origin.y ?? 0), (item.position?.z ?? 0) - (origin.z ?? 0));
        entry.object.rotation.set(item.rotation?.x ?? 0, item.rotation?.y ?? 0, item.rotation?.z ?? 0);
        entry.position.copy(entry.object.position);
        if (entry.proxyKey !== key) {
          entry.proxy.removeFromParent(); disposeObject3D(entry.proxy);
          entry.proxy = createProxy(item); entry.object.add(entry.proxy);
          entry.proxyKey = key; entry.layerDefault = null; entry.unselectedLayers = null;
        }
        const labelKey = JSON.stringify([item.name, item.showNameLabel, item.enclosure?.height ?? item.dimensions?.height]);
        if (entry.labelKey !== labelKey) {
          if (entry.label) { entry.label.removeFromParent(); disposeObject3D(entry.label); }
          entry.label = addEquipmentLabel(entry.object, item.showNameLabel ? item.name : null, item.enclosure?.height ?? item.dimensions?.height ?? 1, SCENE_THEMES[theme].equipmentEdge, SCENE_THEMES[theme]);
          entry.labelKey = labelKey;
        }
        entry.item = item; entry.doorTarget = item;
        updateEnclosureDoors(entry.proxy, item);
        syncDetailedScans(entry, scanBindings);
        scanBindings.forEach((binding) => {
          const scan = entry.actualScans?.get(binding.id);
          if (!scan) return;
          applyScanAppearance(scan.object, binding.scanAppearance);
          scan.aligned.userData.scanSlot = binding.scanSlot ?? null;
          const alignmentKey = scanAlignmentSignature(binding, item);
          if (entry.scanAlignmentKeys.get(binding.id) !== alignmentKey) {
            applyAssetAlignment({ actualObject: scan.object, aligned: scan.aligned }, binding, item);
            entry.scanAlignmentKeys.set(binding.id, alignmentKey);
            scanAlignmentChanged = true;
          }
        });
        entry.object.updateMatrixWorld(true);
      }
      if (equipmentChanged) sensorState = null;
      if (equipmentChanged || scanAlignmentChanged) worldBounds.copy(new THREE.Box3().setFromObject(root)).union(new THREE.Box3().setFromObject(floor));
    }
    function renderFrame() {
      if (disposed) return;
      const now = performance.now();
      const request = projectionPreviewRef.current;
      if (editPreview && !request) releaseEditPreview();
      if (projectionEditingRef.current || request) {
        if (request && !document.hidden) {
          try {
            editPreview ??= createProjectionEditPreview({ ...projectionContext, scene, camera, projectionLayer });
            editPreview.draw(request, now);
          } catch (error) {
            releaseEditPreview();
            projectionPreviewRef.current = null;
            request.fail(error);
          }
        }
        frameId = requestAnimationFrame(render);
        return;
      }
      const loadedScans = [...renderedEquipment.values()].reduce((count, entry) => count + (entry.actualScans?.size ?? 0), 0);
      const scanVertices = [...renderedEquipment.values()].reduce((count, entry) => count
        + [...(entry.actualScans?.values() ?? [])].reduce((sum, scan) => sum + scan.vertices, 0), 0);
      const thermalVisible = sensorStateRef.current?.sensors?.some((sensor) => sensor.textureProjection?.kind === "THERMAL"
        && sensor.textureProjection.enabled && projectionLayer.isVisible(sensor.id));
      const denseScene = renderAttempt > 0 || isDetailedLoading() || [...renderedEquipment.values()].some((entry) => entry.pendingScans.size) || loadedScans > 1 || scanVertices > 500000 || thermalVisible;
      const cameraMoving = cameraInteractionActive || now - lastCameraInteraction < 400 || Boolean(focusRuntime.cameraFocus);
      if (document.hidden || (denseScene && !cameraMoving && now - previousFrame < 1000 / 30)) {
        frameId = requestAnimationFrame(render);
        return;
      }
      const nextPixelRatio = Math.min(window.devicePixelRatio, denseScene ? 1 : 1.5);
      if (pixelRatio !== nextPixelRatio) { pixelRatio = nextPixelRatio; renderer.setPixelRatio(pixelRatio); resize(); }
      const delta = Math.min(.1, Math.max(.001, (now - previousFrame) / 1000)); previousFrame = now;
      syncEquipmentInputs();
      if (placingSensorRef.current || (editorStageRef.current && !["SENSOR", "POINT"].includes(editorStageRef.current)) || pointOptionsRef.current?.placing) detachDualTransformControls(transform);
      if (lastDoorOverrides !== doorOverridesRef.current && !dragging) {
        lastDoorOverrides = doorOverridesRef.current;
        renderedEquipment.forEach((entry) => {
          const original = sceneInputsRef.current.equipmentList.find((item) => item.id === entry.item.id) ?? sceneInputsRef.current.equipment ?? entry.item;
          entry.doorTarget = withDoorOverrides(original, lastDoorOverrides[entry.item.id]);
        });
      }
      let doorsMoved = false;
      if (!dragging) renderedEquipment.forEach((entry) => {
        if (!entry.doorTarget || entry.doorTarget === entry.item) return;
        entry.item = advanceEnclosureDoors(entry.item, entry.doorTarget, delta, reducedMotion.matches);
        updateEnclosureDoors(entry.proxy, entry.item); doorsMoved = true;
      });
      if (doorsMoved) {
        sensorLayer.updateMountedPoses(sensorStateRef.current?.sensors ?? []);
        if (viewSensor && viewMarker) updateSensorCamera();
      }
      const sensorsChanged = syncSensors();
      if (syncSensorView() || sensorsChanged) resize();
      if (!viewSensor) updateCameraFocus(focusRuntime);
      syncEquipmentRepresentations();
      sensorLayer.updateVisibility(sensorViewRef.current, undefined, modelLayersRef.current, monitoringOptionsRef.current?.highlightRoiId);
      frustumLayer.update(sensorStateRef.current?.sensors ?? []);
      if ((!editorStageRef.current || editorStageRef.current === "SENSOR" || (editorStageRef.current === "POINT" && selectedMarker?.userData.observationPointId)) && !pointOptionsRef.current?.placing && !sensorViewRef.current && !placingSensorRef.current && selectedMarker && sensorCallbacksRef.current.onSensorChange) {
        if (selectedMarker.visible && !transform.translate.object) attachDualTransformControls(transform, selectedMarker, sensorStateRef.current?.transformTools, { camera });
        else if (!selectedMarker.visible && transform.translate.object) detachDualTransformControls(transform);
      }
      if (selectedMarker?.userData.observationPointId) { transform.rotate.enabled = false; transform.rotate.getHelper().visible = false; }
      roiInteraction.update();
      coordinateLayer.update();
      monitoringLayers.update();
      projectionLayer.update();
      sensorLayer.updateVisibility(sensorViewRef.current, projectionLayer.isVisible, modelLayersRef.current, monitoringOptionsRef.current?.highlightRoiId);
      if (!viewSensor) { controls.update(); updateViewerCameraRange(camera, worldBounds); }
      else { controls.enabled = false; renderer.setScissorTest(false); renderer.clear(); renderer.setScissorTest(true); }
      syncEnvironment();
      ambientLight.intensity = lightingRef.current.ambient;
      light.intensity = lightingRef.current.key;
      fillLight.intensity = lightingRef.current.fill;
      camera.updateMatrixWorld();
      sensorLayer.updateObservationLabels(camera, renderer, pointOptionsRef.current?.selectedId, hoveredPointId, Boolean(sensorViewRef.current), modelLayersRef.current, monitoringOptionsRef.current?.highlightRoiId);
      syncViewerShadows();
      renderer.render(scene, camera);
      sensorLayer.renderHighlight(renderer, camera);
      onRendered?.();
      sampleFrames++;
      const elapsed = performance.now() - sampleStart;
      if (elapsed >= 1000) { if (!document.hidden) monitoringOptionsRef.current?.onFps?.(Math.round(sampleFrames * 1000 / elapsed)); sampleStart = performance.now(); sampleFrames = 0; }
      frameId = requestAnimationFrame(render);
    }
    function render() {
      try { renderFrame(); }
      catch (error) { rendererLifecycle.fail(error); }
    }
    render();
    let cancelSnapshot = () => {};
    function requestSnapshot() {
      cancelSnapshot();
      cancelSnapshot = scheduleWorldSnapshot({
        request: snapshotRequest, onSnapshot,
        subscribeFrame: (check) => {
          onRendered = check;
          return () => { onRendered = null; };
        },
        isLoadingModel: isDetailedLoading,
        isReady: () => ![...renderedEquipment.values()].some((entry) => entry.loading || entry.pendingScans.size)
          && projectionLayer.isReady({ waitForLive: !snapshotRequest.loading }),
        getSource: () => {
          const roots = snapshotRequest.scope === "SINGLE_EQUIPMENT"
            ? [renderedEquipment.get(snapshotRequest.targetId)?.object]
            : [equipmentRoot, floor];
          if (roots.some((object) => !object)) return null;
          return { renderer, scene, roots, selectionColors: [SCENE_THEMES[theme].selection, "#ffc14d"] };
        },
      });
    }
    requestSnapshot();
    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      if (cameraControllerRef?.current === cameraApi) cameraControllerRef.current = null;
      rememberViewerCamera(cameraMemory, cameraKey, camera, controls);
      cancelSnapshot();
      disconnectViewerCamera();
      roiInteraction.dispose();
      coordinateLayer.dispose();
      monitoringLayers.dispose();
      releaseEditPreview();
      projectionLayer.dispose();
      disconnectFocus();
      focusRuntimeRef.current = null;
      renderedEquipment.forEach((entry) => {
        entry.controller?.abort();
        entry.pendingScans.forEach((job) => job.controller.abort());
        entry.pendingScans.clear();
        setScanLoadState(entry.item.id, "");
      });
      observer.disconnect();
      renderer.domElement.removeEventListener("pointerup", handlePointerUp);
      renderer.domElement.removeEventListener("pointermove", handlePointerMove);
      renderer.domElement.removeEventListener("pointerleave", clearPointHover);
      renderer.domElement.removeEventListener("pointerdown", handlePointerDown);
      renderer.domElement.removeEventListener("pointerdown", blockInputWhileLoading, true);
      renderer.domElement.removeEventListener("pointerup", blockInputWhileLoading, true);
      renderer.domElement.removeEventListener("pointercancel", blockInputWhileLoading, true);
      renderer.domElement.removeEventListener("wheel", blockInputWhileLoading, true);
      renderer.domElement.removeEventListener("pointerdown", stopAutomaticFit, true);
      renderer.domElement.removeEventListener("wheel", stopAutomaticFit);
      controls.removeEventListener("start", stopAutomaticFit);
      controls.removeEventListener("start", startCameraInteraction);
      controls.removeEventListener("end", endCameraInteraction);
      renderer.domElement.removeEventListener("wheel", wheelCameraInteraction);
      controls.removeEventListener("end", syncEquipmentRepresentations);
      disposeDualTransformControls(transform);
      sensorLayer.dispose();
      frustumLayer.dispose();
      controls.dispose();
      root.traverse((object) => object.userData.releaseAssetSources?.());
      disposeObject3D(root);
      disposeObject3D(floor);
      disposeObject3D(grid);
      light.shadow.dispose();
      rendererLifecycle.dispose();
    };
  }, [snapshotRequest, onSnapshot, structureKey, sceneFocusId, scenePartId, animateEquipmentFocus, overview, terrainEnvironment, gridSettings, groundViewMode, theme, sharedCameraMemory, cameraResetVersion, cameraScope, cameraControllerRef, defaultOverlayVisible, renderError, renderAttempt]);

  useEffect(() => {
    if (!preserveWorldOnSelection) return;
    const request = JSON.stringify([focusEquipmentId, focusSelectionVersion, cameraResetVersion]);
    if (focusRequestRef.current === request) return;
    const current = focusRuntimeRef.current;
    const entry = current?.renderedEquipment.get(focusEquipmentId);
    if (entry) {
      focusRequestRef.current = request;
      current.runtime.cameraFocus = null;
      if (!restoreEquipmentCamera(current.runtime.activeCamera, current.runtime.orbitControls, equipmentViewsRef.current?.[entry.item.id], entry.object)) focusEquipmentInWorld(current.runtime, entry.object, entry.item);
    }
  }, [preserveWorldOnSelection, focusEquipmentId, focusSelectionVersion, equipmentList, theme, cameraResetVersion]);

  return <section className={styles.viewer} aria-label="설비와 센서 위치·화각">
    <div ref={mountRef} className={styles.canvas} />
    {renderError && <div className={styles.recovery} role="alert" data-camera-safe-ui>
      <p>3D 화면을 표시하지 못했습니다.</p>
      <p>등록된 파일과 설정은 유지됩니다. 다시 열면 스캔을 숨긴 상태로 복구합니다.</p>
      <button type="button" onClick={() => { setRenderError(null); setRenderAttempt((value) => value + 1); }}>3D 화면 다시 열기</button>
    </div>}
    {!renderError && <>
    {!renderError && renderAttempt > 0 && doorBinding && modelLayers[doorEquipment?.id]?.ACTUAL?.visible === false && <div className={styles.status} role="status">스캔 표시를 일시 중지했습니다. ‘설비 화면 구성’에서 다시 켤 수 있습니다.</div>}
    {!overview && doorEquipment && <ModelLayerControls value={modelLayers[doorEquipment.id]} hasScan={Boolean(doorBinding)} scanDefault={Boolean(doorBinding && doorBinding.displayMode !== "PROXY")} shapeDefault={!doorBinding || ["PROXY", "COMPARE"].includes(doorBinding.displayMode) || doorBinding.includeProxy || hasCombinedDoorVision(sensors, doorEquipment.id)} shapeOpacity={doorEquipment.enclosure?.enabled ? getEnclosure(doorEquipment).opacity : doorEquipment.appearance?.opacity ?? 1} shapeLabel={doorEquipment.enclosure?.enabled ? "외관" : "설비 외형"} showSceneOverlays overlayDefault={defaultOverlayVisible} onChange={(value) => setModelLayers((current) => ({ ...current, [doorEquipment.id]: value }))} />}
    {onSensorChange && (!editorStage || editorStage === "SENSOR") && selectedSensorId && !sensorViewId && <div className={styles.surfacePlacement} data-camera-safe-ui>
      {hasVisibleEnclosure && !isImageOnlyBinding(sensors.find((sensor) => sensor.id === selectedSensorId)) && <button type="button" aria-pressed={placingSensorId === selectedSensorId} onClick={() => { setPlacingSensorId(placingSensorId === selectedSensorId ? null : selectedSensorId); setPlacementNotice(""); }}>{placingSensorId === selectedSensorId ? "부착 취소" : "외관에 센서 부착"}</button>}
      {placingSensorId === selectedSensorId && <span role="status">{placementNotice || "벽이나 문의 부착 위치를 클릭하세요."}</span>}
    </div>}
    {pointOptions?.placing && <><InteractionGuide message={pointOptions.placementLabel ?? "모델 표면을 클릭해 관심 영역을 놓으세요."} /><div className={styles.surfacePlacement} data-camera-safe-ui><button type="button" onClick={pointOptions.onPlaced}>영역 지정 취소</button></div></>}
    {pointOptions?.editing && !pointOptions.placing && placementNotice && <div className={styles.surfacePlacement} data-camera-safe-ui role="status">{placementNotice}</div>}
    {placingSensorId && placingSensorId === selectedSensorId && <InteractionGuide message="센서를 부착할 모델 표면을 클릭하세요." />}
    {!overview && hasVisibleEnclosure && <EnclosureDoorControls equipment={displayedDoorEquipment} onToggle={(index, open, side) => setDoorOverrides((current) => ({ ...current, [doorEquipment.id]: enclosureDoorOverride(doorEquipment, displayedDoorEquipment, index, open, side) }))} />}
    </>}
  </section>;
}

import EnclosureDoorControls from "../components/EnclosureDoorControls";
import ModelLayerControls from "../components/ModelLayerControls";
import { applyModelLayerAppearance } from "./modelLayerAppearance";
import { applyScanAppearance } from "./scanAppearance.js";
import { enclosureDoorOverride, getEnclosureScanSlot, withDoorOverrides } from "../model/equipmentEnclosure";
import { applyEquipmentEnvironment } from "./equipmentEnvironment";
import { normalizeScanLighting } from "../model/viewerPreset";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

import { equipmentAssetRepository } from "@/features/digitalTwin/editor/api/equipmentAssetRepository";
import { ASSET_TYPES, EQUIPMENT_DISPLAY_MODES, unitScale } from "@/features/digitalTwin/editor/model/equipmentDetailModel";
import { GROUND_VIEW_MODES } from "@/features/digitalTwin/editor/model/undergroundModel";
import { createEquipmentObject } from "@/features/digitalTwin/editor/objects/EquipmentFactory";
import {
  attachDualTransformControls,
  configureDualTransformControls,
  createDualTransformControls,
  disposeDualTransformControls,
  setDualTransformDragging,
} from "@/features/digitalTwin/editor/three/dualTransformControls";
import { disposeObject3D } from "@/features/digitalTwin/editor/three/disposeObject3D";

import styles from "./EquipmentAssetViewer.module.css";
import { parseScanInWorker, restoreScanGeometry } from "./scanWorkerClient";
import { restoreEquipmentCamera, captureViewerCamera, rememberViewerCamera, restoreViewerCamera } from "./viewerCameraMemory";
import { findScanFile, inspectScanResources } from "../model/scanAssetResources.js";
import { findScanMaterial, loadScanMaterialCreators, loadScanTexture, settleScanTextures, trackScanTextureLoading } from "./scanMaterials.js";

function createProxy(equipment, translucent = false, theme = "dark") {
  return createEquipmentObject({
    ...equipment,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    visible: true,
    appearance: { ...equipment.appearance, opacity: translucent ? 0.28 : 1 },
  }, { theme, viewerTranslucent: translucent, enableLod: false });
}

async function resolveBindingSources(binding) {
  if (binding.sourceType !== "UPLOAD") return { source: binding.objectUrl || binding.sourceKey, relatedSource: binding.relatedSourceKey, textureSource: binding.textureSourceKey, revoke: () => {} };
  const asset = await equipmentAssetRepository.get(binding.assetId);
  if (!asset?.files?.length) throw new Error("MISSING_LOCAL_FILE");
  const objectUrls = asset.files.map((file) => ({
    name: file.name,
    path: (file.path || file.name).replace(/\\/g, "/"),
    blob: file.blob,
    url: URL.createObjectURL(file.blob),
  }));
  const findObjectUrl = (reference = "", owner = "") => findScanFile(objectUrls, reference, owner)?.url ?? null;
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    if (asset.assetType === "GLTF" || asset.assetType === "GLB") {
      // Raw glTF URIs are checked before parsing; blob URLs here may be embedded GLB images.
      if (url.startsWith("data:") || url.startsWith("blob:")) return url;
      const stored = findObjectUrl(url);
      if (!stored) throw new Error("모델이 자산 명세에 없는 외부 파일을 참조합니다.");
      return stored;
    }
    if (url.startsWith("blob:") || url.startsWith("data:")) return url;
    const local = findObjectUrl(url);
    if (!local) throw new Error("모델이 참조하는 관련 파일을 함께 등록하세요.");
    return local;
  });
  const primaryUrl = findObjectUrl(asset.primaryFilePath ?? asset.primaryFileName) ?? findObjectUrl(binding.sourceKey);
  const primary = objectUrls.find((entry) => entry.url === primaryUrl);
  return {
    // Pass the stored Blob directly: parsing must not depend on a temporary URL
    // surviving a scene change, reload, or the worker's fetch context.
    source: primary?.blob,
    relatedSource: findObjectUrl(binding.relatedSourceKey),
    textureSource: findObjectUrl(binding.textureSourceKey),
    manager,
    inspectObj: (objInfo) => inspectScanResources(objectUrls, primary, {
      materialReference: binding.relatedSourceKey, textureReference: binding.textureSourceKey, objInfo,
    }),
    resolveLocalUrl: findObjectUrl,
    displayMaterials: asset.displayMaterials ?? [],
    memberNames: objectUrls.flatMap((entry) => [entry.name, entry.path]),
    revoke: () => objectUrls.forEach((entry) => URL.revokeObjectURL(entry.url)),
  };
}

// eslint-disable-next-line react-refresh/only-export-components
export function loadBindingObject(binding, options = {}) {
  const lane = options.parallelScan ? 1 : 0;
  const job = assetLoadQueues[lane].then(() => {
    if (options.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    return loadBindingObjectNow(binding, options);
  });
  // A settled queue must not keep the previous model alive after disposal.
  assetLoadQueues[lane] = job.then(() => undefined, () => undefined);
  return job;
}

// Both workspaces share one extra lane for paired scans, including while
// a previous scene is being cancelled.
const assetLoadQueues = [Promise.resolve(), Promise.resolve()];

async function loadBindingObjectNow(binding, { signal, onProgress } = {}) {
  const sources = await resolveBindingSources(binding);
  sources.manager ??= new THREE.LoadingManager();
  const { source, relatedSource, textureSource, manager, revoke } = sources;
  if (!source) { revoke(); throw new Error("MISSING_LOCAL_FILE"); }
  try {
    onProgress?.(.1);
    if ([ASSET_TYPES.GLTF, ASSET_TYPES.GLB].includes(binding.assetType)) {
      const { loadStoredGltf } = await import("./loadStoredGltf.js");
      const object = await loadStoredGltf(source, manager, sources.displayMaterials, signal, sources.memberNames);
      return { object, revoke, fallbackMaterial: false };
    }
    if (binding.assetType === ASSET_TYPES.OBJ) {
      const waitForTextures = trackScanTextureLoading(manager);
      const { geometries: parsed, objInfo } = await parseScanInWorker(source, "OBJ", signal);
      onProgress?.(.6);
      const resources = await sources.inspectObj?.(objInfo);
      signal?.throwIfAborted();
      sources.materialSources = resources?.materials;
      sources.hasUv = resources?.hasUv;
      let materialCreators = [];
      let fallbackMaterial = Boolean(resources?.warnings?.length);
      if (relatedSource || sources.materialSources?.length) {
        try {
          materialCreators = await loadScanMaterialCreators(sources);
        } catch (error) {
          console.warn("[설비 상세 3D 뷰어] MTL 재질을 불러오지 못해 기본 재질을 사용합니다.", error);
          fallbackMaterial = true;
        }
      }
      const object = new THREE.Group();
      const materialLoader = new THREE.MaterialLoader();
      let directTexture = null;
      const hasMaterialMaps = sources.materialSources
        ? sources.materialSources.some(({ text }) => /^\s*(?:map_\w+|bump|norm|disp|decal)\s/im.test(text))
        : materialCreators.some((creator) => Object.values(creator.materialsInfo).some((info) => Object.keys(info).some((key) => /^(?:map_\w+|bump|norm|disp|decal)$/i.test(key))));
      if (!hasMaterialMaps && textureSource && parsed.some((data) => data.attributes.uv)) {
        try { directTexture = await loadScanTexture(textureSource, manager); }
        catch { fallbackMaterial = true; }
      }
      parsed.forEach((data) => {
        const geometry = restoreScanGeometry(data);
        const materials = data.materials.map((description) => {
          const linkedMaterial = data.kind === "Mesh" ? findScanMaterial(materialCreators, description.name) : null;
          if (linkedMaterial) {
            const material = linkedMaterial.clone();
            if (directTexture && data.attributes.uv && !material.map) material.map = directTexture;
            if (!data.attributes.uv) for (const [key, value] of Object.entries(material)) if (value?.isTexture) material[key] = null;
            material.vertexColors = Boolean(data.attributes.color);
            return material;
          }
          const material = materialLoader.parse(description);
          if (directTexture && data.kind === "Mesh" && data.attributes.uv) { material.map = directTexture; material.color?.set(0xffffff); }
          return material;
        });
        const Constructor = data.kind === "Points" ? THREE.Points : data.kind === "LineSegments" ? THREE.LineSegments : THREE.Mesh;
        object.add(new Constructor(geometry, materials.length === 1 ? materials[0] : materials));
      });
      let meshCount = 0;
      object.traverse((child) => {
        if (!child.isMesh) return;
        meshCount += 1;
        if (!child.material) {
          child.material = new THREE.MeshStandardMaterial({ color: 0x8fb3c2, roughness: 0.62 });
          fallbackMaterial = true;
        }
      });
      if (!meshCount) throw new Error("EMPTY_MODEL");
      onProgress?.(.8);
      await waitForTextures(signal);
      if (await settleScanTextures(object, signal)) fallbackMaterial = true;
      for (const creator of materialCreators) Object.values(creator.materials).forEach((material) => material.dispose());
      return { object, revoke, fallbackMaterial };
    }
    if (binding.assetType === ASSET_TYPES.PLY) {
      const { geometries: [data] } = await parseScanInWorker(source, "PLY", signal);
      onProgress?.(.6);
      const geometry = restoreScanGeometry(data);
      if (!geometry.getAttribute("position")?.count) throw new Error("EMPTY_MODEL");
      const hasFaces = data.kind === "Mesh";
      const hasVertexColors = geometry.hasAttribute("color");
      let texture = null;
      let fallbackMaterial = Boolean(textureSource && !geometry.hasAttribute("uv"));
      if (hasFaces && textureSource && geometry.hasAttribute("uv")) {
        try {
          texture = await new THREE.TextureLoader(manager).loadAsync(textureSource);
          texture.colorSpace = THREE.SRGBColorSpace;
        } catch (error) {
          console.warn("[설비 상세 3D 뷰어] PLY 텍스처를 불러오지 못해 기본 재질을 사용합니다.", error);
          fallbackMaterial = true;
        }
      }
      if (hasFaces) {
        const material = new THREE.MeshStandardMaterial({ map: texture, color: texture || hasVertexColors ? 0xffffff : 0x8fb3c2, roughness: 0.62, vertexColors: hasVertexColors, side: THREE.DoubleSide });
        return { object: new THREE.Mesh(geometry, material), revoke, fallbackMaterial };
      }
      // Point sprite sizes do not inherit the model's mm-to-m alignment scale.
      // Keep real point clouds small on screen regardless of their source units.
      return { object: new THREE.Points(geometry, new THREE.PointsMaterial({ size: 2, vertexColors: hasVertexColors, color: hasVertexColors ? 0xffffff : 0xaad8e8, sizeAttenuation: false })), revoke, fallbackMaterial };
    }
    throw new Error("UNSUPPORTED");
  } catch (error) {
    revoke();
    throw error;
  }
}

function fitCamera(camera, controls, object) {
  const bounds = new THREE.Box3().setFromObject(object);
  if (bounds.isEmpty()) return false;
  const sphere = bounds.getBoundingSphere(new THREE.Sphere());
  if (![sphere.center.x, sphere.center.y, sphere.center.z, sphere.radius].every(Number.isFinite)) return false;
  const radius = Math.max(sphere.radius, 0.5);
  const distance = radius / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.2;
  camera.position.copy(sphere.center).add(new THREE.Vector3(distance * 0.75, distance * 0.55, distance));
  camera.near = Math.max(distance / 300, 0.001); camera.far = distance * 50; camera.updateProjectionMatrix();
  controls.target.copy(sphere.center); controls.update();
  return true;
}

function getAssetLocalBounds(object) {
  const bounds = new THREE.Box3();
  // Exclude the alignment group and world ancestors from automatic normalization.
  function expand(node, parentMatrix) {
    if (node.matrixAutoUpdate) node.updateMatrix();
    const matrix = new THREE.Matrix4().multiplyMatrices(parentMatrix, node.matrix);
    if (node.isInstancedMesh) {
      if (!node.boundingBox) node.computeBoundingBox();
      if (node.boundingBox) bounds.union(node.boundingBox.clone().applyMatrix4(matrix));
    } else if (node.geometry) {
      if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
      if (node.geometry.boundingBox) bounds.union(node.geometry.boundingBox.clone().applyMatrix4(matrix));
    }
    node.children.forEach((child) => expand(child, matrix));
  }
  expand(object, new THREE.Matrix4());
  return bounds;
}

// eslint-disable-next-line react-refresh/only-export-components
export function applyAssetAlignment(runtime, binding, equipment) {
  if (!runtime?.actualObject || !runtime.aligned || !binding?.alignmentTransform) return false;
  const alignment = binding.alignmentTransform;
  const object = runtime.actualObject;
  applyScanAppearance(object, binding.scanAppearance);
  object.position.set(0, 0, 0);
  object.rotation.set(0, 0, 0);
  const sourceUnit = unitScale(alignment.unit);
  object.scale.setScalar(sourceUnit);
  const bounds = getAssetLocalBounds(object);
  if (bounds.isEmpty()) return false;
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  if (![center.x, center.y, center.z, size.x, size.y, size.z, bounds.min.y].every(Number.isFinite)) return false;
  const slot = binding.scanSlot ? getEnclosureScanSlot(equipment, binding.scanSlot.index, binding.scanSlot.side, binding.scanSlot.kind) : null;
  if (binding.scanSlot && !slot) return false;
  if (slot && alignment.originMode === "DOOR_CORNER") {
    // getAssetLocalBounds already includes object.scale (the source unit).
    object.position.set(-bounds.min.x, -bounds.min.y, -bounds.max.z);
  } else if (alignment.autoCentered) {
    object.position.x -= center.x;
    object.position.z -= center.z;
    object.position.y -= alignment.floorAligned ? bounds.min.y : center.y;
  }
  const proxyDimensions = { ...(slot?.dimensions ?? equipment?.dimensions ?? { width: 1, height: 2, depth: 0.8 }), ...alignment.targetDimensions };
  const measuredSize = size;
  const rotatedSize = new THREE.Box3(new THREE.Vector3(), measuredSize.clone()).applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(alignment.rotation.x, alignment.rotation.y, alignment.rotation.z))).getSize(new THREE.Vector3());
  const axis = { WIDTH: "x", HEIGHT: "y", DEPTH: "z" }[alignment.fitDimension];
  const targetSize = { x: proxyDimensions.width, y: proxyDimensions.height, z: proxyDimensions.depth };
  const fitScale = alignment.fitToProxy && axis ? targetSize[axis] / Math.max(rotatedSize[axis], 0.000001) : alignment.fitToProxy
    ? Math.min(
      proxyDimensions.width / Math.max(measuredSize.x, 0.001),
      proxyDimensions.height / Math.max(measuredSize.y, 0.001),
      proxyDimensions.depth / Math.max(measuredSize.z, 0.001),
    )
    : 1;
  const offset = new THREE.Vector3(alignment.position.x, alignment.position.y, alignment.position.z);
  const slotRotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), slot?.rotationY ?? 0);
  if (slot) offset.applyQuaternion(slotRotation).add(new THREE.Vector3(slot.origin.x, slot.origin.y, slot.origin.z));
  runtime.aligned.position.copy(offset);
  runtime.aligned.quaternion.copy(slotRotation).multiply(new THREE.Quaternion().setFromEuler(
    new THREE.Euler(alignment.rotation.x, alignment.rotation.y, alignment.rotation.z)));
  runtime.aligned.scale.set(alignment.scale.x * fitScale, alignment.scale.y * fitScale, alignment.scale.z * fitScale);
  if (alignment.fitToProxy && alignment.fitDimension === "EXACT") {
    // Mesh-local dimensions: rotation changes orientation, never the requested size.
    runtime.aligned.scale.set(
      alignment.scale.x * proxyDimensions.width / Math.max(measuredSize.x, 0.000001),
      alignment.scale.y * proxyDimensions.height / Math.max(measuredSize.y, 0.000001),
      alignment.scale.z * proxyDimensions.depth / Math.max(measuredSize.z, 0.000001),
    );
  }
  runtime.aligned.updateMatrixWorld(true);
  return true;
}

function updateDisplayMode(runtime, mode, transformTools) {
  if (!runtime || runtime.disposed) return;
  const showActual = Boolean(runtime.aligned && mode !== EQUIPMENT_DISPLAY_MODES.PROXY);
  applyModelLayerAppearance(runtime.proxy, runtime.modelLayers?.PROXY, mode === EQUIPMENT_DISPLAY_MODES.PROXY || mode === EQUIPMENT_DISPLAY_MODES.COMPARE);
  applyModelLayerAppearance(runtime.aligned, runtime.modelLayers?.ACTUAL, showActual);
  const target = runtime.aligned?.visible ? runtime.aligned : runtime.proxy?.visible ? runtime.proxy : null;
  runtime.transformTarget = target;
  if (target) attachDualTransformControls(runtime.transformControls, target, transformTools, { camera: runtime.camera });
  else configureDualTransformControls(runtime.transformControls, transformTools, { camera: runtime.camera });
}

export default function EquipmentAssetViewer({ environment, cameraController, initialView, equipment, binding, lighting, forcedDisplayMode, focusDetail = false, groundViewMode = GROUND_VIEW_MODES.VISIBLE, transformTools, theme = "dark", onAlignmentChange, cameraMemory: sharedCameraMemory, cameraResetVersion = 0 }) {
  const [doorOverride, setDoorOverride] = useState(null);
  const [modelLayers, setModelLayers] = useState({});
  const layerSettings = modelLayers[equipment?.id];
  const displayedEquipment = withDoorOverrides(equipment, doorOverride);
  const mountRef = useRef(null);
  const localCameraMemoryRef = useRef(new Map());
  const cameraKey = JSON.stringify(["ASSET", equipment?.id, cameraResetVersion]);
  const callbackRef = useRef(onAlignmentChange);
  const lightingRef = useRef(normalizeScanLighting(lighting));
  useEffect(() => { lightingRef.current = normalizeScanLighting(lighting); }, [lighting]);
  const initialViewRef = useRef(initialView);
  useEffect(() => { initialViewRef.current = initialView; }, [initialView]);
  const runtimeRef = useRef(null);
  const equipmentRef = useRef(equipment);
  const bindingRef = useRef(binding);
  const transformToolsRef = useRef(transformTools);
  const themeRef = useRef(theme);
  const focusSnapshotRef = useRef(null);
  const [loadState, setLoadState] = useState("PROXY");
  const [loadMessage, setLoadMessage] = useState("");
  equipmentRef.current = displayedEquipment;
  bindingRef.current = binding;
  transformToolsRef.current = transformTools;
  themeRef.current = theme;
  useEffect(() => { callbackRef.current = onAlignmentChange; }, [onAlignmentChange]);

  const assetLoadKey = binding ? [
    binding.assetId,
    binding.assetType,
    binding.sourceType,
    binding.sourceKey,
    binding.relatedSourceKey,
    binding.textureSourceKey,
    binding.objectUrl,
  ].join("|") : "";
  const equipmentDimensionsKey = JSON.stringify(equipment?.dimensions ?? {});
  const equipmentRenderKey = equipment ? [
    equipment.shapeTemplateId,
    equipment.name,
    equipment.showNameLabel === true,
    equipmentDimensionsKey,
    JSON.stringify(equipment.parameters),
    JSON.stringify(displayedEquipment.enclosure),
    JSON.stringify(equipment.appearance),
    JSON.stringify(equipment.appearanceSlots),
    JSON.stringify(equipment.userTexture),
    JSON.stringify(equipment.metadata?.faceTextures),
  ].join("|") : "";
  const alignmentKey = binding?.alignmentTransform ? JSON.stringify(binding.alignmentTransform) : "";
  const scanAppearanceKey = JSON.stringify(binding?.scanAppearance ?? {});
  const requestedDisplayMode = forcedDisplayMode ?? (binding && [ASSET_TYPES.OBJ, ASSET_TYPES.PLY, ASSET_TYPES.GLTF, ASSET_TYPES.GLB].includes(binding.assetType)
    ? binding.displayMode ?? EQUIPMENT_DISPLAY_MODES.ACTUAL
    : EQUIPMENT_DISPLAY_MODES.PROXY);
  const displayMode = requestedDisplayMode === EQUIPMENT_DISPLAY_MODES.ACTUAL && binding?.includeProxy ? EQUIPMENT_DISPLAY_MODES.COMPARE : requestedDisplayMode;
  const displayModeRef = useRef(displayMode);
  displayModeRef.current = displayMode;
  const shouldLoadDetailed = displayMode !== EQUIPMENT_DISPLAY_MODES.PROXY || layerSettings?.ACTUAL?.visible === true;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || !equipmentRef.current) return undefined;
    const cameraMemory = sharedCameraMemory ?? localCameraMemoryRef.current;
    let frameId;
    const scene = new THREE.Scene(); scene.background = new THREE.Color(themeRef.current === "light" ? 0xe8eef1 : 0x0b1217);
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.outputColorSpace = THREE.SRGBColorSpace;
    } catch (error) {
      console.error("[설비 상세 3D 뷰어] WebGL 렌더러 초기화에 실패했습니다.", error);
      queueMicrotask(() => {
        setLoadState("WEBGL_ERROR");
        setLoadMessage(error.message || "WebGL을 초기화할 수 없습니다.");
      });
      return undefined;
    }
    renderer.domElement.setAttribute("aria-label", "설비 실제 자산 정합 3D 뷰어"); mount.appendChild(renderer.domElement);
    const camera = new THREE.PerspectiveCamera(45, 1, 0.001, 1000); camera.position.set(3, 2.4, 3.4);
    const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true;
    const ambientLight = new THREE.HemisphereLight(0xdaf5ff, 0x17232b, 2.1);
    const fillLight = new THREE.AmbientLight(0xffffff, 0.7);
    scene.add(ambientLight, fillLight);
    const light = new THREE.DirectionalLight(0xffffff, 2.4); light.position.set(4, 7, 5); scene.add(light);
    const planeSize = Math.max(equipmentRef.current.dimensions?.width ?? 1, equipmentRef.current.dimensions?.depth ?? 1, 1) * 8;
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(planeSize, planeSize),
      new THREE.MeshStandardMaterial({ color: themeRef.current === "light" ? 0xcbd5da : 0x17242b, roughness: 0.94 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.015;
    ground.receiveShadow = true;
    scene.add(ground);
    const grid = new THREE.GridHelper(planeSize, 24, 0x456577, 0x243843); scene.add(grid);
    const content = new THREE.Group(); scene.add(content);
    const transformControls = createDualTransformControls(camera, renderer.domElement, scene, { translationSnap: 0.01 });
    const runtime = { scene, renderer, camera, controls, content, ground, grid, transformControls, proxy: null, aligned: null, actualObject: null, transformTarget: null, disposed: false, cameraMemory };
    runtimeRef.current = runtime;
    const stopAutomaticFit = () => { runtime.autoFrameDetailed = false; runtime.focusPending = false; };
    controls.addEventListener("start", stopAutomaticFit);
    renderer.domElement.addEventListener("pointerdown", stopAutomaticFit, true);
    renderer.domElement.addEventListener("wheel", stopAutomaticFit, { passive: true });
    const commitTransform = (control) => {
      if (!control.object || control.object !== runtime.aligned) return;
      const transform = {
        position: { x: control.object.position.x, y: control.object.position.y, z: control.object.position.z },
        rotation: { x: control.object.rotation.x, y: control.object.rotation.y, z: control.object.rotation.z },
      };
      if (bindingRef.current?.alignmentTransform) {
        bindingRef.current = {
          ...bindingRef.current,
          alignmentTransform: { ...bindingRef.current.alignmentTransform, ...transform },
        };
      }
      callbackRef.current?.(transform, bindingRef.current?.id);
    };
    const handleTranslateCommit = () => commitTransform(transformControls.translate);
    const handleRotateCommit = () => commitTransform(transformControls.rotate);
    const handleTranslateDragging = (event) => {
      controls.enabled = !event.value;
      setDualTransformDragging(transformControls, transformControls.translate, event.value, transformToolsRef.current);
    };
    const handleRotateDragging = (event) => {
      controls.enabled = !event.value;
      setDualTransformDragging(transformControls, transformControls.rotate, event.value, transformToolsRef.current);
    };
    transformControls.translate.addEventListener("mouseUp", handleTranslateCommit);
    transformControls.rotate.addEventListener("mouseUp", handleRotateCommit);
    transformControls.translate.addEventListener("dragging-changed", handleTranslateDragging);
    transformControls.rotate.addEventListener("dragging-changed", handleRotateDragging);

    function resize() { const rect = mount.getBoundingClientRect(); if (!rect.width || !rect.height) return; renderer.setSize(rect.width, rect.height, false); camera.aspect = rect.width / rect.height; camera.updateProjectionMatrix(); }
    const observer = new ResizeObserver(resize); observer.observe(mount); resize();

    function render() { ambientLight.intensity = lightingRef.current.ambient; light.intensity = lightingRef.current.key; fillLight.intensity = lightingRef.current.fill; controls.update(); renderer.render(scene, camera); frameId = requestAnimationFrame(render); }
    render();
    return () => {
      if (runtime.cameraKey) rememberViewerCamera(cameraMemory, runtime.cameraKey, camera, controls, {
        detailFocusActive: runtime.detailFocusActive, focusSnapshot: focusSnapshotRef.current,
      });
      runtime.disposed = true;
      cancelAnimationFrame(frameId);
      observer.disconnect();
      transformControls.translate.removeEventListener("mouseUp", handleTranslateCommit);
      transformControls.rotate.removeEventListener("mouseUp", handleRotateCommit);
      transformControls.translate.removeEventListener("dragging-changed", handleTranslateDragging);
      transformControls.rotate.removeEventListener("dragging-changed", handleRotateDragging);
      disposeDualTransformControls(transformControls);
      controls.removeEventListener("start", stopAutomaticFit);
      renderer.domElement.removeEventListener("pointerdown", stopAutomaticFit, true);
      renderer.domElement.removeEventListener("wheel", stopAutomaticFit);
      controls.dispose();
      disposeObject3D(content);
      runtime.proxy = null;
      runtime.aligned = null;
      runtime.actualObject = null;
      ground.geometry.dispose();
      ground.material.dispose();
      grid.geometry.dispose();
      grid.material.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      if (runtimeRef.current === runtime) runtimeRef.current = null;
    };
  }, [sharedCameraMemory]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (runtime) applyEquipmentEnvironment(runtime, environment, groundViewMode, theme);
  }, [environment, groundViewMode, theme, sharedCameraMemory]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime || !equipmentRef.current) return;
    const previousProxy = runtime.proxy;
    const proxy = createProxy(equipmentRef.current, displayMode === EQUIPMENT_DISPLAY_MODES.COMPARE && !equipmentRef.current.enclosure?.enabled, theme);
    runtime.proxy = proxy;
    runtime.content.add(proxy);
    if (previousProxy) {
      runtime.content.remove(previousProxy);
      disposeObject3D(previousProxy);
    }
    updateDisplayMode(runtime, displayMode, transformToolsRef.current);
    if (runtime.cameraKey !== cameraKey) {
      if (runtime.cameraKey) rememberViewerCamera(runtime.cameraMemory, runtime.cameraKey, runtime.camera, runtime.controls, {
        detailFocusActive: runtime.detailFocusActive, focusSnapshot: focusSnapshotRef.current,
      });
      const saved = runtime.cameraMemory.get(cameraKey);
      runtime.cameraKey = cameraKey;
      runtime.autoFrameDetailed = !(restoreViewerCamera(runtime.camera, runtime.controls, saved) || restoreEquipmentCamera(runtime.camera, runtime.controls, initialViewRef.current));
      runtime.detailFocusActive = saved?.detailFocusActive ?? false;
      focusSnapshotRef.current = saved?.focusSnapshot ?? null;
      if (runtime.autoFrameDetailed) fitCamera(runtime.camera, runtime.controls, proxy);
    }
  }, [displayMode, equipmentRenderKey, theme, cameraKey]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    const bindingSnapshot = bindingRef.current;
    const hasRenderableBinding = Boolean(shouldLoadDetailed && bindingSnapshot && [ASSET_TYPES.OBJ, ASSET_TYPES.PLY, ASSET_TYPES.GLTF, ASSET_TYPES.GLB].includes(bindingSnapshot.assetType));
    if (!runtime || !hasRenderableBinding) {
      setLoadState("PROXY");
      return undefined;
    }
    let cancelled = false;
    let loadedObject = null;
    const loadController = new AbortController();
    let revokeSources = () => {};
    setLoadState("LOADING");
    setLoadMessage("");
    (async () => {
      try {
        const loaded = await loadBindingObject(bindingSnapshot, { signal: loadController.signal });
        loadedObject = loaded.object;
        revokeSources = loaded.revoke;
        if (cancelled || runtime.disposed) { disposeObject3D(loadedObject); revokeSources(); return; }
        const aligned = new THREE.Group();
        aligned.add(loadedObject);
        runtime.actualObject = loadedObject;
        runtime.aligned = aligned;
        runtime.content.add(aligned);
        if (!applyAssetAlignment(runtime, bindingRef.current, equipmentRef.current)) throw new Error("EMPTY_MODEL");
        updateDisplayMode(runtime, displayModeRef.current, transformToolsRef.current);
        if (runtime.autoFrameDetailed) {
          if (!fitCamera(runtime.camera, runtime.controls, runtime.proxy?.visible ? runtime.content : aligned)) throw new Error("EMPTY_MODEL");
          runtime.autoFrameDetailed = false;
        }
        setLoadState(loaded.fallbackMaterial ? "READY_FALLBACK" : "READY");
      } catch (error) {
        if (cancelled) return;
        console.error(`[설비 상세 3D 뷰어] ${bindingSnapshot?.sourceKey || bindingSnapshot?.name || "3D 자산"} 로딩에 실패했습니다.`, error);
        if (runtime.aligned) {
          runtime.content.remove(runtime.aligned);
          disposeObject3D(runtime.aligned);
          runtime.aligned = null;
          runtime.actualObject = null;
        }
        updateDisplayMode(runtime, EQUIPMENT_DISPLAY_MODES.PROXY, transformToolsRef.current);
        const state = error.message === "MISSING_LOCAL_FILE" ? "MISSING" : error.message === "UNSUPPORTED" ? "UNSUPPORTED" : error.message === "EMPTY_MODEL" ? "EMPTY" : "ERROR";
        setLoadState(state);
        setLoadMessage(state === "ERROR" ? (error.message || "알 수 없는 로딩 오류") : "");
      }
    })();
    return () => {
      cancelled = true;
      loadController.abort();
      if (!runtime.disposed && runtime.aligned) {
        runtime.content.remove(runtime.aligned);
        disposeObject3D(runtime.aligned);
        runtime.aligned = null;
        runtime.actualObject = null;
      } else if (!runtime.disposed && loadedObject) {
        disposeObject3D(loadedObject);
      }
      revokeSources();
      updateDisplayMode(runtime, EQUIPMENT_DISPLAY_MODES.PROXY, transformToolsRef.current);
    };
  }, [assetLoadKey, shouldLoadDetailed]);

  useEffect(() => {
    if (!cameraController) return;
    const runtime = runtimeRef.current;
    if (!runtime) return;
    const { camera, controls } = runtime;
    const currentObject = () => runtime.proxy?.visible && runtime.aligned?.visible ? runtime.content : runtime.aligned?.visible ? runtime.aligned : runtime.proxy;
    const stopFit = () => { runtime.autoFrameDetailed = false; };
    const api = {
      equipmentId: equipment?.id,
      ready: () => Boolean(runtime.proxy?.visible || (runtime.actualObject && runtime.aligned?.visible)),
      capture: () => captureViewerCamera(camera, controls),
      preview: (view) => { stopFit(); restoreEquipmentCamera(camera, controls, view); },
      fit: () => { stopFit(); camera.zoom = 1; fitCamera(camera, controls, currentObject()); },
      zoom: (factor) => { stopFit(); camera.zoom = Math.max(0.1, Math.min(20, camera.zoom * factor)); camera.updateProjectionMatrix(); },
      zoomLevel: (value) => { stopFit(); camera.zoom = Math.max(0.1, Math.min(20, value)); camera.updateProjectionMatrix(); },
      fov: (value) => { stopFit(); camera.fov = value; camera.updateProjectionMatrix(); },
      direction: (direction) => {
        stopFit(); camera.zoom = 1; fitCamera(camera, controls, currentObject());
        const distance = camera.position.distanceTo(controls.target);
        const axes = { front: [0, 0, 1], back: [0, 0, -1], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 1, 0] };
        const snapshot = captureViewerCamera(camera, controls);
        snapshot.position = controls.target.clone().addScaledVector(new THREE.Vector3(...axes[direction]), distance).toArray();
        snapshot.up = direction === "top" ? [0, 0, -1] : [0, 1, 0];
        restoreViewerCamera(camera, controls, snapshot);
      },
      floor: () => {
        if (!runtime.aligned) return;
        const bounds = new THREE.Box3().setFromObject(runtime.aligned);
        if (!bounds.isEmpty()) callbackRef.current?.({ position: { ...bindingRef.current.alignmentTransform.position, y: runtime.aligned.position.y - bounds.min.y } }, bindingRef.current.id);
      },
    };
    cameraController.current = api;
    return () => { if (cameraController.current === api) cameraController.current = null; };
  }, [cameraController, equipment?.id]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime?.aligned) return;
    applyAssetAlignment(runtime, bindingRef.current, equipmentRef.current);
  }, [alignmentKey, equipmentDimensionsKey]);

  useEffect(() => {
    applyScanAppearance(runtimeRef.current?.actualObject, bindingRef.current?.scanAppearance);
  }, [scanAppearanceKey]);

  useEffect(() => {
    if (runtimeRef.current) runtimeRef.current.modelLayers = layerSettings;
    updateDisplayMode(runtimeRef.current, displayMode, transformTools);
  }, [displayMode, transformTools, layerSettings]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    if (focusDetail) {
      if (!runtime.detailFocusActive) {
        focusSnapshotRef.current = captureViewerCamera(runtime.camera, runtime.controls);
        fitCamera(runtime.camera, runtime.controls, runtime.aligned ?? runtime.proxy);
        runtime.detailFocusActive = true;
        runtime.focusPending = shouldLoadDetailed && !runtime.aligned;
      } else if (runtime.focusPending && runtime.aligned) {
        fitCamera(runtime.camera, runtime.controls, runtime.aligned);
        runtime.focusPending = false;
      }
      return;
    }
    if (!focusSnapshotRef.current) return;
    restoreViewerCamera(runtime.camera, runtime.controls, focusSnapshotRef.current);
    runtime.detailFocusActive = false;
    runtime.focusPending = false;
    focusSnapshotRef.current = null;
  }, [focusDetail, loadState, cameraKey, shouldLoadDetailed]);

  const messages = { PROXY: "외관 도형 표시 중", LOADING: "대용량 스캔 자산을 불러오는 중…", READY: "실제 자산 정합 모드", READY_FALLBACK: "모델 표시 중 · 텍스처 대신 기본 재질 적용", NO_3D: "이미지·텍스처는 하단 카메라 화면에서 확인합니다.", MISSING: "업로드 원본 파일을 다시 연결해 주세요.", UNSUPPORTED: "지원하지 않는 파일 형식입니다.", EMPTY: "파일에 표시할 3D 형상이 없습니다.", WEBGL_ERROR: "WebGL 뷰어를 초기화하지 못했습니다.", ERROR: "자산을 불러오지 못했습니다." };
  return <section className={styles.viewer} aria-label="설비 실제 자산 뷰어"><div ref={mountRef} className={styles.canvas} /><ModelLayerControls value={layerSettings} hasScan={Boolean(binding && [ASSET_TYPES.OBJ, ASSET_TYPES.PLY, ASSET_TYPES.GLTF, ASSET_TYPES.GLB].includes(binding.assetType))} scanDefault={displayMode !== EQUIPMENT_DISPLAY_MODES.PROXY} shapeDefault={displayMode === EQUIPMENT_DISPLAY_MODES.PROXY || displayMode === EQUIPMENT_DISPLAY_MODES.COMPARE} shapeOpacity={equipment.enclosure?.opacity ?? equipment.appearance?.opacity ?? 1} onChange={(value) => setModelLayers((current) => ({ ...current, [equipment.id]: value }))} />{displayMode !== EQUIPMENT_DISPLAY_MODES.ACTUAL && <EnclosureDoorControls equipment={displayedEquipment} onToggle={(index, open, side) => setDoorOverride(enclosureDoorOverride(equipment, displayedEquipment, index, open, side))} />}<div className={styles.status} data-state={loadState}>{loadMessage || messages[loadState]}</div></section>;
}

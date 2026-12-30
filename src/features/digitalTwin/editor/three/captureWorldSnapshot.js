import * as THREE from "three";
import { focusCameraOnObject } from "./cameraFocus.js";
import { copyScanAppearance } from "./scanAppearance.js";
import { DEFAULT_VIRTUAL_CAMERA_ASPECT, normalizeVirtualCameraAspect, virtualCameraImageSize } from "../model/virtualCameraImageSize.js";

const completed = new WeakMap();
const WIDTH = 640;
const HEIGHT = 400;

export function invalidateWorldSnapshot(request) {
  if (request) completed.delete(request);
}

function hasPendingTextures(roots, loading) {
  let pending = 0, total = 0;
  roots.forEach((root) => root?.traverse((object) => {
    if (object.userData.userTexturePending || object.userData.faceTexturePending) {
      pending++;
      total++;
    }
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.filter(Boolean).forEach((material) => Object.values(material).forEach((value) => {
      if (!value?.isTexture || value.isRenderTargetTexture) return;
      const image = value.source?.data;
      total++;
      if (!image || image.complete === false) pending++;
    }));
  }));
  loading?.textures(total ? (total - pending) / total : 1);
  return pending > 0;
}

// Clone only render objects. Geometry/textures are borrowed; mutable materials are owned.
// Never toggle visibility, selection or materials on the live scene.
export function createSnapshotScene({ scene, roots, selectionColors = [] }) {
  const captureScene = new THREE.Scene();
  captureScene.background = scene.background?.isColor ? scene.background.clone() : scene.background;
  captureScene.environment = scene.environment;
  captureScene.environmentIntensity = scene.environmentIntensity;
  captureScene.environmentRotation.copy(scene.environmentRotation);
  const content = new THREE.Group();
  const materials = new Set();
  const colors = selectionColors.map((color) => new THREE.Color(color));
  function cloneObject(source) {
    if (!source.visible || source.userData.domain === "PART" || source.userData.portMarker) return null;
    // Runtime userData can contain mixers, promises and disposal callbacks; none belong in a snapshot.
    const renderSource = Object.create(source);
    renderSource.userData = {};
    const copy = source.isLOD ? new THREE.Group() : renderSource.clone(false);
    if (source.userData.thermalProjection) {
      copy.userData.thermalProjection = true;
      copy.userData.thermalSensorId = source.userData.thermalSensorId;
    }
    copy.position.copy(source.position);
    copy.quaternion.copy(source.quaternion);
    copy.scale.copy(source.scale);
    if (source.material) {
      const clean = (material) => {
        // A render target sampler cannot be cloned. Borrow shader textures while
        // cloning the remaining uniforms without changing the live material.
        const textures = material.isShaderMaterial
          ? Object.entries(material.uniforms).filter(([, uniform]) => uniform.value?.isTexture) : [];
        const source = textures.length ? Object.create(material) : material;
        if (textures.length) {
          source.uniforms = { ...material.uniforms };
          for (const [name, uniform] of textures) source.uniforms[name] = { ...uniform, value: null };
        }
        const next = material.clone.call(source);
        copyScanAppearance(material, next);
        for (const [name, uniform] of textures) next.uniforms[name].value = uniform.value;
        materials.add(next);
        if (colors.some((color) => next.emissive?.equals(color))) next.emissive.set(0);
        if (source.userData.siteObjectId && next.emissiveIntensity === 0.14 && next.emissive?.equals(next.color)) next.emissive.set(0);
        if (source.isLine && colors.some((color) => next.color?.equals(color))) copy.visible = false;
        return next;
      };
      copy.material = Array.isArray(source.material) ? source.material.map(clean) : clean(source.material);
    }
    source.children.forEach((child) => {
      const cloned = cloneObject(child);
      if (cloned) copy.add(cloned);
    });
    return copy;
  }
  roots.filter(Boolean).forEach((source) => {
    const copy = cloneObject(source);
    if (!copy) return;
    source.updateWorldMatrix(true, false);
    source.matrixWorld.decompose(copy.position, copy.quaternion, copy.scale);
    content.add(copy);
  });
  captureScene.add(content);
  scene.children.filter((object) => object.isLight).forEach((light) => captureScene.add(light.clone()));
  return {
    scene: captureScene, content,
    dispose() {
      materials.forEach((material) => material.dispose());
      captureScene.children.forEach((object) => { object.shadow?.map?.dispose(); object.shadow?.mapPass?.dispose(); });
    },
  };
}

export function createSnapshotCamera(content, aspect = WIDTH / HEIGHT) {
  const camera = new THREE.PerspectiveCamera(42, aspect, 0.01, 10000);
  camera.position.set(1, 0.72, 1);
  const runtime = { camera, orbitControls: { target: new THREE.Vector3(), minDistance: 0.01, maxDistance: Infinity } };
  if (!focusCameraOnObject(runtime, content, { padding: 1.12 })) throw new Error("EMPTY_SNAPSHOT");
  camera.position.copy(runtime.cameraFocus.position);
  camera.lookAt(runtime.cameraFocus.target);
  const distance = camera.position.distanceTo(runtime.cameraFocus.target);
  camera.near = Math.max(distance / 1000, 0.01);
  camera.far = Math.max(distance * 10, 100);
  camera.updateProjectionMatrix();
  return camera;
}

function createSnapshotCameraFromView(sourceCamera, aspect = WIDTH / HEIGHT) {
  sourceCamera.updateWorldMatrix(true, false);
  const camera = sourceCamera.clone();
  sourceCamera.matrixWorld.decompose(camera.position, camera.quaternion, camera.scale);
  if (camera.isPerspectiveCamera) {
    camera.aspect = aspect;
  } else if (camera.isOrthographicCamera) {
    const centerX = (camera.left + camera.right) / 2;
    const halfHeight = (camera.top - camera.bottom) / 2;
    const halfWidth = halfHeight * aspect;
    camera.left = centerX - halfWidth;
    camera.right = centerX + halfWidth;
  }
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return camera;
}

export function captureWorldSnapshot({ renderer, camera: sourceCamera, includeThermalMap = false, thermalRegion = null, thermalImage = true, highResolution = false, imageAspect = DEFAULT_VIRTUAL_CAMERA_ASPECT, outputCanvas = null, ...options }) {
  const aspect = normalizeVirtualCameraAspect(imageAspect);
  const { width, height } = highResolution ? virtualCameraImageSize(aspect) : { width: WIDTH, height: HEIGHT };
  const { width: sampleWidth, height: sampleHeight } = virtualCameraImageSize(aspect, true);
  const snapshot = createSnapshotScene(options);
  // The 4K image is normally downscaled in the popup. Avoid a large MSAA buffer.
  const target = thermalRegion ? null : new THREE.WebGLRenderTarget(width, height, { samples: highResolution ? 0 : 4 });
  if (target) target.texture.colorSpace = THREE.SRGBColorSpace;
  const dataTarget = includeThermalMap ? new THREE.WebGLRenderTarget(sampleWidth, sampleHeight) : null;
  if (dataTarget) dataTarget.texture.colorSpace = THREE.NoColorSpace;
  const previous = {
    target: renderer.getRenderTarget(), face: renderer.getActiveCubeFace(), mip: renderer.getActiveMipmapLevel(),
    viewport: renderer.getViewport(new THREE.Vector4()), scissor: renderer.getScissor(new THREE.Vector4()),
    scissorTest: renderer.getScissorTest(), xr: renderer.xr.enabled, autoClear: renderer.autoClear,
    clearColor: renderer.getClearColor(new THREE.Color()), clearAlpha: renderer.getClearAlpha(),
    shadowNeedsUpdate: renderer.shadowMap.needsUpdate,
  };
  try {
    const camera = sourceCamera
      ? createSnapshotCameraFromView(sourceCamera, aspect)
      : createSnapshotCamera(snapshot.content, aspect);
    // On save, spend the entire data pass on the selected area. Only camera
    // projection changes here; RAW coordinates come from the shader below.
    if (thermalRegion) {
      const { x, y, width: w, height: h } = thermalRegion;
      camera.setViewOffset(aspect, 1, x * aspect, y, w * aspect, h);
    }
    renderer.xr.enabled = false;
    renderer.autoClear = true;
    // Snapshot lights are clones; refresh their shadow map even when the live
    // viewer caches shadows between camera movements.
    renderer.shadowMap.needsUpdate = true;
    renderer.setScissorTest(false);
    let thermalMap = null;
    const overlays = [];
    if (includeThermalMap) {
      snapshot.scene.traverse((object) => { if (object.userData.thermalProjection) overlays.push(object); });
      if (overlays.length) {
        const sensorIds = [...new Set(overlays.map((object) => object.userData.thermalSensorId).filter(Boolean))].slice(0, 255);
        const sensorCodes = new Map(sensorIds.map((id, index) => [id, index + 1]));
        const originalBackground = snapshot.scene.background;
        const materials = new Map();
        snapshot.scene.traverse((object) => {
          for (const material of (Array.isArray(object.material) ? object.material : [object.material]).filter(Boolean)) {
            if (!materials.has(material)) materials.set(material, { colorWrite: material.colorWrite, blending: material.blending,
              sampleMode: material.uniforms?.thermalSampleMode?.value, sensorIndex: material.uniforms?.thermalSensorIndex?.value });
            const code = object.userData.thermalProjection && sensorCodes.get(object.userData.thermalSensorId);
            if (code && material.uniforms?.thermalSampleMode) {
              material.uniforms.thermalSampleMode.value = true;
              material.uniforms.thermalSensorIndex.value = code;
              material.blending = THREE.NoBlending;
            } else material.colorWrite = false;
          }
        });
        try {
          snapshot.scene.background = null;
          renderer.setClearColor(0x000000, 0);
          renderer.setRenderTarget(dataTarget);
          renderer.render(snapshot.scene, camera);
          const data = new Uint8Array(sampleWidth * sampleHeight * 4);
          renderer.readRenderTargetPixels(dataTarget, 0, 0, sampleWidth, sampleHeight, data);
          thermalMap = { width: sampleWidth, height: sampleHeight, data, sensorIds };
        } finally {
          snapshot.scene.background = originalBackground;
          renderer.setClearColor(previous.clearColor, previous.clearAlpha);
          for (const [material, saved] of materials) {
            material.colorWrite = saved.colorWrite;
            material.blending = saved.blending;
            if (material.uniforms?.thermalSampleMode) material.uniforms.thermalSampleMode.value = saved.sampleMode;
            if (material.uniforms?.thermalSensorIndex) material.uniforms.thermalSensorIndex.value = saved.sensorIndex;
          }
        }
      }
    }
    if (thermalRegion) return thermalMap;
    if (!thermalImage) overlays.forEach((object) => { object.visible = false; });
    renderer.setRenderTarget(target);
    renderer.render(snapshot.scene, camera);
    const pixels = new Uint8Array(width * height * 4);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    const canvas = outputCanvas ?? document.createElement("canvas");
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("SNAPSHOT_CANVAS_UNAVAILABLE");
    const image = context.createImageData(width, height);
    for (let y = 0; y < height; y += 1) {
      image.data.set(pixels.subarray((height - y - 1) * width * 4, (height - y) * width * 4), y * width * 4);
    }
    context.putImageData(image, 0, 0);
    // Live observation frames are already on screen. Only saved snapshots need PNG encoding.
    if (outputCanvas) return { thermalMap };
    const url = canvas.toDataURL("image/png");
    return includeThermalMap ? { url, thermalMap } : url;
  } finally {
    renderer.setViewport(previous.viewport);
    renderer.setScissor(previous.scissor);
    renderer.setScissorTest(previous.scissorTest);
    renderer.setRenderTarget(previous.target, previous.face, previous.mip);
    renderer.xr.enabled = previous.xr;
    renderer.autoClear = previous.autoClear;
    renderer.shadowMap.needsUpdate = previous.shadowNeedsUpdate;
    renderer.setClearColor(previous.clearColor, previous.clearAlpha);
    target?.dispose();
    dataTarget?.dispose();
    snapshot.dispose();
  }
}

// The request is stable across selection/zoom changes and replaced for world/model changes.
export function scheduleWorldSnapshot({ request, getSource, isReady = () => true, isLoadingModel, onSnapshot, subscribeFrame }) {
  if (!request || !onSnapshot) return () => {};
  request.loading?.scene();
  let timer, frame, unsubscribe;
  let nextCheck = 0;
  function stop() {
    unsubscribe?.();
    unsubscribe = null;
    clearTimeout(timer);
    if (frame != null) cancelAnimationFrame(frame);
  }
  function fail(error) {
    stop();
    console.warn("[월드 스냅샷] 장면을 촬영하지 못했습니다.", error);
    onSnapshot({ request, url: null, failed: true });
  }
  function capture() {
    try {
      const source = getSource();
      if (!source) throw new Error("SNAPSHOT_SCENE_UNAVAILABLE");
      const url = captureWorldSnapshot(source);
      completed.set(request, url);
      onSnapshot({ request, url });
    } catch (error) { fail(error); }
  }
  function checkFrame() {
    try {
      if (performance.now() < nextCheck || !isReady()) return;
      const source = getSource();
      if (!source || hasPendingTextures(source.roots, request.loading)) {
        nextCheck = performance.now() + 100;
        return;
      }
      stop();
      request.loading?.complete();
      // The sidebar thumbnail is independent of the first usable frame.
      if (request.skipThumbnail) return;
      if (completed.has(request)) return onSnapshot({ request, url: completed.get(request) });
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(capture);
      });
    } catch (error) { fail(error); }
  }
  unsubscribe = subscribeFrame(checkFrame);
  function checkTimeout() {
    // A large scan may still be parsing, and background tabs suspend rendering.
    if (isLoadingModel?.() || globalThis.document?.hidden) timer = setTimeout(checkTimeout, 30000);
    else fail(new Error("SNAPSHOT_LOAD_TIMEOUT"));
  }
  timer = setTimeout(checkTimeout, 30000);
  return stop;
}

import * as THREE from "three";
import { reportCommunicationError } from "../../../portal/viewer/viewerCommunication.js";
import { applySensorView, fitSensorCameraNear } from "./sensorCamera.js";
import { getCombinedDoorPanelSurface, getEnclosureSurfaces, isCombinedDoorSurface } from "../model/equipmentEnclosure.js";
import { normalizeSensorProjection, sensorProjectionFrame, temperaturePixels } from "../model/sensorProjection.js";
import { temperatureRegionSummary, temperatureSummary } from "../model/thermalFrame.js";
import { editorSnapshot, snapshotUrl } from "../model/editorVisionSnapshots.js";
import { mediaUrl } from "../model/monitoringContract.js";
import { isFreshFrame } from "../model/sensorFrameClock.js";
import { activeVisionSample, sensorImageTransform } from "../model/sensorImageTransform.js";
import { connectionFor } from "../model/sensorConnections.js";
import { observationPlane } from "../model/observationGeometry.js";
import { projectPoint } from "../model/imageHomography.js";
import { imageSurfaceMatrix, resolveImageSurface, regionImageSurface } from "../model/textureSurfaceMapping.js";
import { isProjectionVisible, pickVisionProjection } from "./visionProjectionPicking.js";
import { usesVisionCamera } from "../model/visionSurfaceBinding.js";

export function projectionMeshes(root) {
  const result = [];
  function visit(object, path) {
    if (object.userData.monitoringOverlay || object.userData.sensorId) return;
    if ((object.isMesh || object.isPoints) && !object.isInstancedMesh) result.push({ object, path });
    object.children.forEach((child, index) => visit(child, path ? `${path}/${index}` : String(index)));
  }
  if (root) visit(root, "");
  return result;
}

const visible = (object) => {
  for (let current = object; current; current = current.parent) if (!current.visible) return false;
  return true;
};
function scanSlotOf(object, root) {
  for (let current = object; current && current !== root; current = current.parent) {
    if (current.userData.scanSlot) return current.userData.scanSlot;
  }
  return null;
}
const vertexShader = `
  uniform mat4 projectorMatrix;
  uniform mat3 worldNormalMatrix;
  varying vec4 projected;
  varying vec3 worldNormal;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    worldNormal = normalize(worldNormalMatrix * normal);
    projected = projectorMatrix * world;
    // World coordinates are for sampling only. Match the receiver's depth.
    #include <begin_vertex>
    #include <project_vertex>
    gl_PointSize = 2.0;
  }`;
const DEPTH_SIZE = 1024;
// Store linear camera distance; a fixed tolerance in perspective depth changes
// by orders of magnitude between a close-up scan and a distant one.
const depthVertexShader = `
  varying float cameraDistance;
  void main() {
    vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
    cameraDistance = -viewPosition.z;
    gl_Position = projectionMatrix * viewPosition;
    gl_PointSize = 2.0;
  }`;
const depthFragmentShader = `
  #include <packing>
  uniform float cameraFar;
  varying float cameraDistance;
  void main() { gl_FragColor = packDepthToRGBA(clamp(cameraDistance / cameraFar, 0.0, 1.0)); }
`;
const fragmentShader = `
  #include <packing>
  uniform sampler2D imageMap;
  uniform sampler2D projectorDepth;
  uniform float projectorFar;
  uniform vec2 depthTexelSize;
  uniform vec3 faceNormal;
  uniform bool restrictFace;
  uniform bool pointCloud;
  uniform bool surfaceMapped;
  uniform mat3 imageTransform;
  uniform bool perspectiveEnabled;
  uniform vec2 sourceQuad[4];
  uniform vec4 crop;
  uniform float opacity;
  uniform bool thermalSampleMode;
  uniform float thermalSensorIndex;
  uniform vec2 thermalGridSize;
  varying vec4 projected;
  varying vec3 worldNormal;
  void main() {
    if (projected.w <= 0.0) discard;
    vec3 projectedUV = surfaceMapped ? vec3(projected.xy, 0.0) : projected.xyz / projected.w * 0.5 + 0.5;
    if (any(lessThan(projectedUV, vec3(0.0))) || any(greaterThan(projectedUV, vec3(1.0)))) discard;
    if (!surfaceMapped) {
      // Scans can have inverted/smoothed vertex normals. The first visible
      // surface in the depth pass decides occlusion, including double-sided scans.
      vec2 dx = dFdx(projectedUV.xy), dy = dFdy(projectedUV.xy);
      float inverseDistance = 1.0 / projected.w;
      float dzdx = dFdx(inverseDistance), dzdy = dFdy(inverseDistance);
      float determinant = dx.x * dy.y - dx.y * dy.x;
      vec2 slope = abs(determinant) > 1e-12
        ? vec2(dy.y * dzdx - dx.y * dzdy, dx.x * dzdy - dy.x * dzdx) / determinant : vec2(0.0);
      // Compare at the depth texel's centre on the receiver plane. This avoids
      // treating a slanted surface as its own occluder at short distances.
      vec2 base = (floor(projectedUV.xy / depthTexelSize) + 0.5) * depthTexelSize;
      vec2 sampleUV = clamp(base, depthTexelSize * 0.5, 1.0 - depthTexelSize * 0.5);
      float nearestDistance = unpackRGBAToDepth(texture2D(projectorDepth, sampleUV)) * projectorFar;
      float receiverInverse = inverseDistance + dot(slope, sampleUV - projectedUV.xy);
      float receiverDistance = 1.0 / max(receiverInverse, 1e-12);
      // Only the nearest surface at this pixel receives the thermal image.
      if (receiverDistance > nearestDistance + max(0.0005, projectorFar / 16777216.0)) discard;
    }
    if (!pointCloud && restrictFace && dot(normalize(worldNormal), faceNormal) < 0.9) discard;
    vec3 homogeneous = imageTransform * vec3(projectedUV.xy, 1.0);
    if (abs(homogeneous.z) < 0.00000001) discard;
    vec2 uv = homogeneous.xy / homogeneous.z;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) discard;
    if (perspectiveEnabled) {
      for (int i = 0; i < 4; i++) {
        vec2 edge = sourceQuad[(i + 1) % 4] - sourceQuad[i];
        vec2 delta = uv - sourceQuad[i];
        if (edge.x * delta.y - edge.y * delta.x > 0.0000001) discard;
      }
    }
    uv = crop.xy + uv * crop.zw;
    if (any(greaterThan(uv, vec2(1.0)))) discard;
    vec4 thermalPixel = texture2D(imageMap, uv);
    thermalPixel.a *= opacity;
    if (thermalPixel.a < 0.001) discard;
    if (thermalSampleMode) {
      float x = min(floor(uv.x * thermalGridSize.x), thermalGridSize.x - 1.0);
      float y = min(floor((1.0 - uv.y) * thermalGridSize.y), thermalGridSize.y - 1.0);
      float index = y * thermalGridSize.x + x;
      gl_FragColor = vec4(mod(index, 256.0), mod(floor(index / 256.0), 256.0),
        floor(index / 65536.0), thermalSensorIndex) / 255.0;
      return;
    }
    gl_FragColor = thermalPixel;
    #include <colorspace_fragment>
  }`;

// Project raw sensor frames; UV-mapped server textures remain in monitoringLayers.
// Overlays share geometry, never modify/dispose scan geometry or its base material.
export function bindSensorProjectionLayer({ renderer, renderedEquipment, markers, getOptions, getSensors, onError = () => {}, previewLayer, onTextureReady }) {
  const states = new Map();
  let disposed = false, lastError = "";
  function clearTargets(state) {
    for (const { overlay } of state.targets) {
      overlay.removeFromParent(); overlay.material.dispose();
    }
    state.targets = [];
  }
  function clearState(state) {
    state.generation++;
    clearTargets(state);
    state.texture?.dispose(); state.depthLayers.forEach((layer) => layer.target.dispose()); state.depthMaterial?.dispose();
  }
  function createState(sensor, surfaceMapped, cameraId) {
    const kind = normalizeSensorProjection(sensor.textureProjection).kind;
    const state = { id: sensor.id, kind, surfaceMapped, cameraId, depthLayers: new Map(), depthMaterial: !surfaceMapped ? new THREE.ShaderMaterial({
      vertexShader: depthVertexShader, fragmentShader: depthFragmentShader, uniforms: { cameraFar: { value: 10 } }, side: THREE.DoubleSide,
    }) : null, camera: new THREE.PerspectiveCamera(), targets: [], generation: 0, texture: null };
    return state;
  }
  function depthPass(state, layer) {
    const depthCamera = state.camera.clone();
    fitSensorCameraNear(depthCamera, [layer.scene]);
    const target = renderer.getRenderTarget(), viewport = renderer.getViewport(new THREE.Vector4()), scissor = renderer.getScissor(new THREE.Vector4());
    const scissorTest = renderer.getScissorTest(), color = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
    try {
      renderer.setRenderTarget(layer.target); renderer.setViewport(0, 0, DEPTH_SIZE, DEPTH_SIZE); renderer.setScissorTest(false);
      renderer.setClearColor(0xffffff, 1); renderer.clear(); renderer.render(layer.scene, depthCamera);
    } finally {
      renderer.setRenderTarget(target); renderer.setViewport(viewport); renderer.setScissor(scissor); renderer.setScissorTest(scissorTest); renderer.setClearColor(color, alpha);
    }
  }
  return {
    withoutSensor(sensorId, draw) {
      const targets = states.get(sensorId)?.targets ?? [];
      const visible = targets.filter(({ overlay }) => overlay.visible);
      try {
        for (const { overlay } of visible) overlay.visible = false;
        draw();
      } finally {
        for (const { overlay } of visible) overlay.visible = true;
      }
    },
    update({ forceThermal = false, sourceOffset = 0 } = {}) {
      const options = getOptions() ?? {}, sensors = getSensors() ?? [];
      const projectionMode = forceThermal ? "THERMAL" : options.mode;
      const active = sensors.filter((sensor) => sensor.textureProjection?.enabled);
      const activeIds = new Set(active.map((sensor) => sensor.id));
      const errors = [];
      // Cameras on the same equipment share meshes and occluder transforms.
      // Rebuild on each update so moving doors and replaced scans take effect immediately.
      const meshesByRoot = new Map(), occlusionByEntry = new Map();
      function meshesFor(root) {
        if (!meshesByRoot.has(root)) meshesByRoot.set(root, projectionMeshes(root));
        return meshesByRoot.get(root);
      }
      for (const [id, state] of states) if (!activeIds.has(id)) { clearState(state); states.delete(id); }
      for (const [index, sensor] of active.entries()) {
        const sourceIndex = sourceOffset + index;
        const p = normalizeSensorProjection(sensor.textureProjection), marker = markers.get(sensor.id);
        const vision = p.kind === "VISION", surfaceMapped = vision && !usesVisionCamera(sensor);
        const entry = renderedEquipment.get(p.equipmentId ?? sensor.equipmentIds?.[0]);
        if (!entry || (!surfaceMapped && !marker)) { const previous = states.get(sensor.id); if (previous) { clearState(previous); states.delete(sensor.id); } continue; }
        const connection = vision && options.continuousVision && !options.demo && !activeVisionSample(sensor)
          ? connectionFor(sensor, "VISION") : null;
        const cameraId = connection?.dataSource === "DEMO" ? null : connection?.serverSensorId ?? null;
        let state = states.get(sensor.id);
        if (state && (state.kind !== p.kind || state.surfaceMapped !== surfaceMapped || state.cameraId !== cameraId)) {
          clearState(state); states.delete(sensor.id); state = null;
        }
        if (!state) { state = createState(sensor, surfaceMapped, cameraId); states.set(sensor.id, state); }
        const combinedDoorSurface = p.surfaceId === "front-doors-outside" || p.surfaceId === "rear-doors-outside";
        const roots = [["ACTUAL", entry.actual], ["PROXY", entry.proxy]].filter(([kind, root]) => root
          && (p.target === "BOTH" || p.target === kind) && (!combinedDoorSurface || kind === "PROXY"));
        const occluderRoots = [["ACTUAL", entry.actual], ["PROXY", entry.proxy]].filter(([, root]) => root);
        let occlusionState = surfaceMapped ? "" : occlusionByEntry.get(entry);
        if (occlusionState === undefined) {
          occlusionState = occluderRoots.flatMap(([, root]) => meshesFor(root).map(({ object }) => {
            object.updateWorldMatrix(true, false);
            return JSON.stringify([object.uuid, object.geometry.uuid, object.geometry.attributes.position?.version,
              visible(object), object.matrixWorld.elements.join(","),
              (Array.isArray(object.material) ? object.material : [object.material]).map((m) => [m?.visible, m?.opacity])]);
          })).join("|");
          occlusionByEntry.set(entry, occlusionState);
        }
        const frame = sensorProjectionFrame(sensor, options.textures, options.now, options.demo);
        // A missing candidate must not clear the last decoded frame or cancel a pending image.
        const liveVision = Boolean(cameraId && !frame?.[snapshotUrl] && !frame?.sample && frame?.dataSource !== "SIMULATION");
        const previous = state.displayedFrame;
        const retainVision = liveVision && previous?.sensorId === cameraId && !previous[snapshotUrl]
          && !previous.sample && previous.dataSource !== "SIMULATION" && isFreshFrame(previous, options.now);
        const frameKey = frame ? JSON.stringify([frame[snapshotUrl] ?? frame.url, frame.measuredAt, frame.loadedAt, p.palette]) : "";
        // Edits and refresh status changes can wrap the same pinned grid in a new record.
        // Keep ROI sampling tied to the displayed texture without uploading its pixels again.
        if (frame?.[editorSnapshot] && frame.temperatureGrid && frameKey === state.frameKey
          && state.displayedFrame?.temperatureGrid === frame.temperatureGrid) state.displayedFrame = frame;
        entry.object.updateWorldMatrix(true, false);
        marker?.updateWorldMatrix(true, false);
        // Orbiting the viewer does not alter a sensor's projection. Dense scan
        // meshes only need new depth/overlay work when their inputs change.
        const input = [sensor, sourceIndex, occlusionState, entry.item, entry.object, entry.object.matrixWorld.elements.join(","),
          ...roots.flatMap(([kind, root]) => [kind, root, root.visible, root.children.length]), marker?.matrixWorld.elements.join(","),
          ...occluderRoots.flatMap(([kind, root]) => [kind, root, root.visible, root.children.length]),
          entry.layerSource, projectionMode, options.continuousVision, options.opacity, options.demo,
          p.kind === "THERMAL" && options.hiddenThermalSensorIds?.includes(sensor.id),
          // The retained image can expire while the candidate stays unchanged.
          frameKey, frame?.temperatureGrid, state.ready, state.texture, retainVision];
        if (state.input?.length === input.length && input.every((value, index) => value === state.input[index])) continue;
        state.input = input;
        const geometryKey = JSON.stringify([roots.map(([kind, root]) => [kind, root.uuid, root.children.length]),
          occluderRoots.map(([kind, root]) => [kind, root.uuid, root.children.length]), p.surfaceId, p.meshPath, sensor.scanSlotMount]);
        if (geometryKey !== state.geometryKey) {
          clearTargets(state);
          state.depthLayers.forEach((layer) => layer.target.dispose()); state.depthLayers.clear(); state.depthKey = ""; state.uniformKey = "";
          // A scan and its cabinet are one physical scene for thermal rays.
          // Walls and shelves must stop a projection even when only the scan is selected as a receiver.
          const depthLayer = surfaceMapped ? null : { target: new THREE.WebGLRenderTarget(DEPTH_SIZE, DEPTH_SIZE, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), scene: new THREE.Scene(), occluders: [] };
          if (depthLayer) {
            state.depthLayers.set("SCENE", depthLayer);
            for (const [, root] of occluderRoots) for (const { object } of meshesFor(root)) {
              const depthObject = object.isPoints ? new THREE.Points(object.geometry, state.depthMaterial) : new THREE.Mesh(object.geometry, state.depthMaterial);
              depthObject.matrixAutoUpdate = false; depthLayer.scene.add(depthObject); depthLayer.occluders.push({ object, depthObject });
            }
          }
          for (const [kind, root] of roots) {
            for (const { object, path } of meshesFor(root)) {
              const panel = object.userData.enclosurePanel;
              if (kind === "ACTUAL" && p.meshPath !== null && p.meshPath !== path) continue;
              if (!surfaceMapped && kind === "ACTUAL" && sensor.scanSlotMount) {
                const slot = scanSlotOf(object, root);
                if (slot && (slot.kind ?? "DOOR") === (sensor.scanSlotMount.kind ?? "DOOR")
                  && (slot.side !== sensor.scanSlotMount.side || slot.index !== sensor.scanSlotMount.index)) continue;
              }
              if (kind === "PROXY" && p.surfaceId && !(p.surfaceId === panel || (panel && p.surfaceId.startsWith(`${panel}-`)) || isCombinedDoorSurface(p.surfaceId, panel))) continue;
              const uniforms = {
                imageMap: { value: state.texture }, projectorDepth: { value: depthLayer?.target.texture ?? null }, surfaceMapped: { value: surfaceMapped },
                projectorFar: { value: 10 }, depthTexelSize: { value: new THREE.Vector2(1 / DEPTH_SIZE, 1 / DEPTH_SIZE) },
                projectorMatrix: { value: new THREE.Matrix4() }, worldNormalMatrix: { value: new THREE.Matrix3() },
                faceNormal: { value: new THREE.Vector3() }, restrictFace: { value: false }, pointCloud: { value: Boolean(object.isPoints) },
                imageTransform: { value: new THREE.Matrix3() }, crop: { value: new THREE.Vector4() }, opacity: { value: 1 },
                thermalSampleMode: { value: false }, thermalSensorIndex: { value: 0 }, thermalGridSize: { value: new THREE.Vector2(1, 1) },
                perspectiveEnabled: { value: false }, sourceQuad: { value: Array.from({ length: 4 }, () => new THREE.Vector2()) },
              };
              // Three.js otherwise draws each transparent thermal scan overlay twice.
              const material = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false,
                lights: false, toneMapped: false, fog: false,
                side: THREE.DoubleSide, forceSinglePass: !surfaceMapped, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
              // Keep dense meshes continuous; sprites test only their centres and leave gaps.
              const overlay = object.isPoints ? new THREE.Points(object.geometry, material) : new THREE.Mesh(object.geometry, material);
              overlay.userData.monitoringOverlay = true; overlay.userData.thermalProjection = !vision;
              if (previewLayer !== undefined) overlay.layers.set(previewLayer);
              if (!vision) overlay.userData.thermalSensorId = sensor.id;
              overlay.raycast = () => {}; overlay.visible = false;
              object.add(overlay); state.targets.push({ overlay, object, kind });
            }
          }
          state.geometryKey = geometryKey;
        }
        if ((frame || !liveVision) && (frameKey !== state.frameKey || frame?.temperatureGrid !== state.temperatureGrid)) {
          state.frameKey = frameKey; state.temperatureGrid = frame?.temperatureGrid; const generation = ++state.generation;
          const accept = (texture) => {
            if (disposed || generation !== state.generation) { texture.dispose(); return; }
            state.texture?.dispose(); state.texture = texture; state.ready = true; state.error = ""; state.displayedFrame = frame;
            texture.colorSpace = THREE.SRGBColorSpace;
            state.targets.forEach(({ overlay }) => { overlay.material.uniforms.imageMap.value = texture; });
            onTextureReady?.();
          };
          if (!frame || state.displayedFrame?.kind !== frame.kind || Boolean(state.displayedFrame?.sample) !== Boolean(frame.sample)) state.ready = false;
          if (frame?.temperatureGrid) {
            const summary = temperatureSummary(frame.temperatureGrid);
            const pixels = summary && temperaturePixels(frame.temperatureGrid, summary.min, summary.max, p.palette);
            if (pixels) { const texture = new THREE.DataTexture(pixels, frame.temperatureGrid.width, frame.temperatureGrid.height); texture.needsUpdate = true; accept(texture); }
            else { state.ready = false; state.error = "수신한 온도 분포의 유효한 픽셀을 확인하세요."; }
          } else if (frame) {
            const url = frame[snapshotUrl] ?? (frame.dataSource === "UPLOAD" && frame.sample ? frame.url : mediaUrl(frame.url, options.demo || sensor.dataSource === "DEMO"));
            new THREE.TextureLoader().load(url, accept, undefined, () => { if (!disposed && generation === state.generation) { state.error = "영상을 불러오지 못했습니다. 이미지 주소와 접근 권한을 확인하세요."; reportCommunicationError({}, { media: true }); } });
          }
        }
        const enabled = (vision && options.continuousVision) || !projectionMode || projectionMode === p.kind;
        const showFrame = retainVision || (frame && ((frame.sample && state.displayedFrame?.sample)
          || (frame[editorSnapshot] && state.displayedFrame?.[editorSnapshot])
          || (frame[snapshotUrl] && state.displayedFrame?.[snapshotUrl]) || isFreshFrame(state.displayedFrame, options.now)));
        const show = Boolean(enabled && state.ready && showFrame
          && !(p.kind === "THERMAL" && options.hiddenThermalSensorIds?.includes(sensor.id)));
        if (enabled && state.error) errors.push(`${sensor.name}: ${state.error}`);
        else if (enabled && !frame) errors.push(`${sensor.name}: 최신 ${p.kind === "THERMAL" ? "온도 분포·열화상" : "영상"} 수신 대기`);
        else if (enabled && !state.targets.length) errors.push(`${sensor.name}: 적용할 모델이나 면을 다시 선택하세요.`);
        if (p.kind === "THERMAL" && options.hiddenThermalSensorIds?.includes(sensor.id)) {
          state.targets.forEach(({ overlay }) => { overlay.visible = false; });
          state.uniformKey = "";
          continue;
        }
        entry.object.updateWorldMatrix(true, false);
        const imageSurface = surfaceMapped ? resolveImageSurface(entry.item, p) : null;
        if (!surfaceMapped) { applySensorView(state.camera, marker, sensor); state.depthMaterial.uniforms.cameraFar.value = state.camera.far; }
        const projection = surfaceMapped ? imageSurfaceMatrix(imageSurface, entry.object.matrixWorld)
          : new THREE.Matrix4().multiplyMatrices(state.camera.projectionMatrix, state.camera.matrixWorldInverse);
        const surface = p.surfaceId ? getEnclosureSurfaces(entry.item).find((s) => s.id === p.surfaceId) : null;
        const surfaceNormal = (surfaceMapped ? new THREE.Vector3(...imageSurface.normal) : surface?.normal.clone())
          ?.applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(entry.object.matrixWorld));
        const depthParts = [occlusionState, projection.elements.join(","), JSON.stringify(entry.item.enclosure), JSON.stringify(entry.layerSource)];
        for (const [, root] of occluderRoots) { root.updateWorldMatrix(true, false); depthParts.push(`${root.visible}:${root.matrixWorld.elements.join(",")}`); }
        for (const [kind, layer] of state.depthLayers) for (const { object, depthObject } of layer.occluders) {
          object.updateWorldMatrix(true, false); depthObject.matrix.copy(object.matrixWorld);
          depthObject.matrixWorldNeedsUpdate = true;
          depthObject.visible = visible(object) && (Array.isArray(object.material) ? object.material : [object.material]).some((material) => material?.visible && material.opacity > 0);
          depthParts.push(`${kind}:${object.uuid}:${depthObject.visible}:${object.matrixWorld.elements.join(",")}`);
        }
        const depthKey = depthParts.join("|");
        if (show && !surfaceMapped && depthKey !== state.depthKey) {
          state.depthLayers.forEach((layer) => depthPass(state, layer)); state.depthKey = depthKey;
        }
        const uniformKey = `${sourceIndex}:${depthKey}:${JSON.stringify(p)}:${JSON.stringify(entry.layerSource)}:${show}:${state.texture?.uuid}:${options.opacity}`;
        if (uniformKey === state.uniformKey) continue;
        state.uniformKey = uniformKey;
        const imageTransform = sensorImageTransform(sensor).targetUvToCropUv;
        const sensorFrustum = surfaceMapped ? null : new THREE.Frustum().setFromProjectionMatrix(projection);
        for (const { overlay, object, kind } of state.targets) {
          overlay.renderOrder = vision ? 3 + p.layerOrder / 1000 + sourceIndex / 10000000 : 4;
          object.updateWorldMatrix(true, false);
          overlay.visible = show && visible(object) && (!sensorFrustum || sensorFrustum.intersectsObject(object))
            && !(kind === "PROXY" && p.surfaceId && !surface);
          const u = overlay.material.uniforms;
          const doorSurface = surfaceMapped && kind === "PROXY"
            ? getCombinedDoorPanelSurface(entry.item, p.surfaceId, object.userData.enclosurePanel) : null;
          u.projectorMatrix.value.copy(doorSurface
            ? imageSurfaceMatrix(regionImageSurface({ ...doorSurface, origin: doorSurface.origin.toArray(), right: doorSurface.right.toArray(), up: doorSurface.up.toArray() }, p.targetRegion), entry.object.matrixWorld)
            : projection);
          u.projectorFar.value = state.camera.far;
          u.worldNormalMatrix.value.getNormalMatrix(object.matrixWorld);
          u.restrictFace.value = Boolean(surfaceMapped || (kind === "PROXY" && surfaceNormal));
          if (doorSurface) u.faceNormal.value.copy(doorSurface.normal).applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(entry.object.matrixWorld));
          else if (surfaceNormal) u.faceNormal.value.copy(surfaceNormal);
          u.imageTransform.value.set(...imageTransform);
          u.perspectiveEnabled.value = p.perspective.enabled;
          p.perspective.source.forEach((point, index) => u.sourceQuad.value[index].set(...point));
          u.crop.value.set(p.cropX, p.cropY, Math.min(p.cropWidth, 1 - p.cropX), Math.min(p.cropHeight, 1 - p.cropY));
          u.thermalGridSize.value.set(frame?.temperatureGrid?.width ?? 1, frame?.temperatureGrid?.height ?? 1);
          u.opacity.value = p.opacity * (vision && options.continuousVision ? 1 : options.opacity ?? 1) * (entry.layerSource?.[kind]?.opacity ?? (kind === "PROXY" ? entry.item.enclosure?.opacity ?? entry.item.appearance?.opacity ?? 1 : 1));
        }
      }
      const error = [...new Set(errors)].join(" · ");
      if (!forceThermal && error !== lastError) { lastError = error; onError(error); }
    },
    isReady({ waitForLive = true } = {}) {
      const options = getOptions();
      return (getSensors() ?? []).every((sensor) => {
        if (!sensor.textureProjection?.enabled) return true;
        if (!renderedEquipment.has(sensor.textureProjection.equipmentId ?? sensor.equipmentIds?.[0])) return true;
        const frame = sensorProjectionFrame(sensor, options?.textures, options?.now, options?.demo);
        if (!frame) return true; // A live sensor may not have sent its first frame yet.
        // Streaming frames are independent of the initial world. Keep pinned
        // images and samples in the readiness check, including for snapshots.
        if (!waitForLive && !frame.sample && !frame[editorSnapshot] && !frame[snapshotUrl]
          && frame.dataSource !== "SIMULATION") return true;
        const state = states.get(sensor.id);
        return !state || Boolean(state.ready || state.error);
      });
    },
    isVisible(sensorId) { return states.get(sensorId)?.targets.some(({overlay})=>isProjectionVisible(overlay)) ?? false; },
    displayedThermalFrame(sensorId) {
      const state = states.get(sensorId);
      return state?.ready && state.displayedFrame?.kind === "THERMAL" ? state.displayedFrame : null;
    },
    pickVisionSurface(sensorId, raycaster) { return pickVisionProjection(states.get(sensorId)?.targets ?? [],raycaster); },
    pickObservationSurface(kind, equipmentId, raycaster, sensorId = null) {
      const hits = [], entry = renderedEquipment.get(equipmentId);
      if (!entry) return null;
      for (const sensor of getSensors() ?? []) {
        const p = normalizeSensorProjection(sensor.textureProjection), state = states.get(sensor.id);
        if (!state?.ready || p.kind !== kind || (sensorId && sensor.id !== sensorId)
          || (p.equipmentId ?? sensor.equipmentIds?.[0]) !== equipmentId) continue;
        const hit = pickVisionProjection(state.targets, raycaster, (candidate) => {
          if (state.surfaceMapped) return true;
          const grid = state.displayedFrame?.temperatureGrid;
          if (grid) {
            const [u, v] = candidate.sourceUv;
            const index = Math.min(grid.height - 1, Math.floor(v * grid.height)) * grid.width + Math.min(grid.width - 1, Math.floor(u * grid.width));
            if (!Number.isFinite(grid.values[index])) return false;
          }
          // Match the thermal depth pass across both the scan and cabinet.
          const origin = state.camera.getWorldPosition(new THREE.Vector3());
          const direction = candidate.point.clone().sub(origin), distance = direction.length();
          const probe = new THREE.Raycaster(origin, direction.normalize(), 0, Math.max(0, distance - .0005));
          const layer = state.depthLayers.get("SCENE");
          layer?.scene.updateMatrixWorld(true);
          return !probe.intersectObjects(layer?.scene.children.filter((o) => o.visible) ?? [], false).length;
        });
        if (hit) {
          entry.object.updateWorldMatrix(true, false);
          hits.push({ ...hit, sensor, frame: state.displayedFrame,
            projectorMatrix: new THREE.Matrix4().multiplyMatrices(hit.target.overlay.material.uniforms.projectorMatrix.value, entry.object.matrixWorld).toArray() });
        }
      }
      hits.sort((a,b) => Math.abs(a.distance-b.distance) < 1e-5 ? b.target.overlay.renderOrder-a.target.overlay.renderOrder || b.target.overlay.id-a.target.overlay.id : a.distance-b.distance);
      const hit = hits[0];
      if (!hit) return null;
      const foreground = raycaster.intersectObjects([entry.actual, entry.proxy].filter((o) => o?.visible), true)
        .find((h) => !h.object.userData.monitoringOverlay && visible(h.object) && (h.object.isMesh || h.object.isPoints));
      return foreground && foreground.distance < hit.distance - .001 ? null : hit;
    },
    sampleObservationTemperature(point) {
      const entry = renderedEquipment.get(point?.equipmentId);
      if (!entry || entry.loading || point?.geometryType !== "PLANE") return null;
      const corners = observationPlane(point).vertices;
      if (corners?.length !== 4) return null;
      entry.object.updateWorldMatrix(true, false);
      const worldCorners = corners.map((corner) => entry.object.localToWorld(new THREE.Vector3(...corner)));
      const center = worldCorners.reduce((sum, corner) => sum.add(corner), new THREE.Vector3()).multiplyScalar(.25);
      const sources = [];
      let pending = false, min = Infinity, max = -Infinity, sum = 0, count = 0, measuredAt = null;
      for (const sensor of getSensors() ?? []) {
        if (point.thermalBinding?.sensorId && point.thermalBinding.sensorId !== sensor.id) continue;
        const p = normalizeSensorProjection(sensor.textureProjection);
        if (!p.enabled || p.kind !== "THERMAL" || p.opacity <= 0
          || (p.equipmentId ?? sensor.equipmentIds?.[0]) !== point.equipmentId) continue;
        const frame = sensorProjectionFrame(sensor, getOptions()?.textures, getOptions()?.now, getOptions()?.demo);
        if (!frame?.temperatureGrid) continue;
        const state = states.get(sensor.id);
        if (!state?.ready || state.displayedFrame !== frame) { pending = true; continue; }
        const layer = state.depthLayers.get("SCENE");
        if (!layer?.occluders.length) continue;
        const origin = state.camera.getWorldPosition(new THREE.Vector3());
        const direction = center.clone().sub(origin), distance = direction.length();
        if (distance < .001) continue;
        const raycaster = new THREE.Raycaster(origin, direction.normalize(), 0, distance + .08);
        raycaster.params.Points.threshold = .025;
        layer.scene.updateMatrixWorld(true);
        const occluders = layer.occluders.filter(({ depthObject }) => depthObject.visible);
        const first = raycaster.intersectObjects(occluders.map(({ depthObject }) => depthObject), false)[0];
        const receiver = occluders.find(({ depthObject }) => depthObject === first?.object)?.object;
        if (!first || Math.abs(first.distance - distance) > .08
          || !state.targets.some((target) => target.object === receiver && visible(target.object))) continue;
        const transform = sensorImageTransform(sensor);
        const sourceCorners = worldCorners.map((corner) => {
          const clip = corner.clone().project(state.camera);
          if (clip.z < -1 || clip.z > 1) return null;
          const mapped = projectPoint(transform.targetUvToCropUv, [clip.x * .5 + .5, clip.y * .5 + .5]);
          return mapped ? [p.cropX + mapped[0] * p.cropWidth, 1 - p.cropY - mapped[1] * p.cropHeight] : null;
        });
        if (sourceCorners.some((corner) => !corner)) continue;
        const summary = temperatureRegionSummary(frame.temperatureGrid, sourceCorners);
        if (!summary) continue;
        min = Math.min(min, summary.min); max = Math.max(max, summary.max);
        sum += summary.average * summary.count; count += summary.count;
        const frameSummary = temperatureSummary(frame.temperatureGrid);
        sources.push({ sensorId: sensor.id, name: sensor.name, count: summary.count,
          temperatureScale: frameSummary && { min: frameSummary.min, max: frameSummary.max, palette: p.palette } });
        const time = frame.measuredAt ?? frame.loadedAt;
        if (Number.isFinite(Date.parse(time)) && (!measuredAt || Date.parse(time) > Date.parse(measuredAt))) measuredAt = time;
      }
      const temperatureScale = sources.length === 1 ? sources[0].temperatureScale : null;
      return count ? { summary: { min, max, average: sum / count, count }, sources, temperatureScale, measuredAt,
        sample: sources.every(({ sensorId }) => states.get(sensorId)?.displayedFrame?.sample) } : pending ? undefined : null;
    },
    sampleCameraTemperature(equipmentId, thermalMap) {
      const { width, height, data, sensorIds } = thermalMap ?? {};
      if (!renderedEquipment.get(equipmentId) || !Number.isInteger(width) || !Number.isInteger(height)
        || data?.length !== width * height * 4 || !Array.isArray(sensorIds)) return null;
      const sensors = new Map((getSensors() ?? []).map((sensor) => [sensor.id, sensor]));
      const sources = sensorIds.map((id) => {
        const sensor = sensors.get(id), state = states.get(id), frame = state?.displayedFrame;
        const projection = normalizeSensorProjection(sensor?.textureProjection);
        const current = sensor && sensorProjectionFrame(sensor, getOptions()?.textures, getOptions()?.now, getOptions()?.demo);
        const grid = frame?.temperatureGrid, summary = temperatureSummary(grid);
        if (!sensor || !state?.ready || !summary || frame !== current || projection.kind !== "THERMAL"
          || (projection.equipmentId ?? sensor.equipmentIds?.[0]) !== equipmentId) return null;
        const time = frame.measuredAt ?? frame.loadedAt;
        return { sensorId: id, name: sensor.name, grid, count: 0,
          temperatureScale: { min: summary.min, max: summary.max, palette: projection.palette },
          measuredAt: Number.isFinite(Date.parse(time)) ? time : null, sample: Boolean(frame.sample) };
      });
      const values = new Float32Array(width * height);
      values.fill(NaN);
      const sourceIndices = new Uint8Array(values.length);
      let min = Infinity, max = -Infinity, sum = 0, count = 0;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const outputIndex = y * width + x;
        const encoded = ((height - 1 - y) * width + x) * 4;
        const sourceIndex = data[encoded + 3];
        const source = sources[sourceIndex - 1];
        if (!source) continue;
        const pixelIndex = data[encoded] + data[encoded + 1] * 256 + data[encoded + 2] * 65536;
        const value = source.grid.values[pixelIndex];
        if (!Number.isFinite(value)) continue;
        values[outputIndex] = value;
        sourceIndices[outputIndex] = sourceIndex;
        source.count++;
        min = Math.min(min, value); max = Math.max(max, value); sum += value; count++;
      }
      if (!count) return null;
      const publicSources = sources.map((source) => source && ({ sensorId: source.sensorId, name: source.name,
        count: source.count, temperatureScale: source.temperatureScale, measuredAt: source.measuredAt, sample: source.sample }));
      const activeSources = publicSources.filter((source) => source?.count);
      const measuredAt = activeSources.map((source) => source.measuredAt).filter(Boolean)
        .sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
      return { summary: { min, max, average: sum / count, count }, sources: activeSources,
        temperatureScale: activeSources.length === 1 ? activeSources[0].temperatureScale : null,
        measuredAt, sample: activeSources.every((source) => source.sample),
        pixels: { width, height, values, sourceIndices, sources: publicSources },
        scope: "VISIBLE_CAMERA_FRAME_PIXELS" };
    },
    dispose() { disposed = true; states.forEach(clearState); states.clear(); },
  };
}

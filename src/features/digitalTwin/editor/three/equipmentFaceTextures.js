import * as THREE from "three";
import { getCombinedDoorPanelSurface, isCombinedDoorSurface } from "../model/equipmentEnclosure.js";
import { equipmentTextureFaces } from "../model/equipmentFaceTextures.js";
import { imageSurfaceMatrix, resolveImageSurface } from "../model/textureSurfaceMapping.js";
import { acquireUserTexture, releaseUserTexture } from "./userTextureRuntime.js";

// Compute the UV frame once in panel-local space. Hinges and equipment transforms
// then move the image with the same mesh, without a per-frame projection pass.
function createOverlay(mesh, rootInverse, surface, combined, texture) {
  const localToEquipment = new THREE.Matrix4().multiplyMatrices(rootInverse, mesh.matrixWorld);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      imageMap: { value: texture },
      uvMatrix: { value: imageSurfaceMatrix(surface).multiply(localToEquipment) },
      normalToEquipment: { value: new THREE.Matrix3().getNormalMatrix(localToEquipment) },
      faceNormal: { value: new THREE.Vector3(...surface.normal) },
      opacity: { value: mesh.material?.opacity ?? 1 },
    },
    vertexShader: `
      uniform mat4 uvMatrix;
      uniform mat3 normalToEquipment;
      varying vec2 faceUv;
      varying vec3 faceDirection;
      void main() {
        faceUv = (uvMatrix * vec4(position, 1.0)).xy;
        faceDirection = normalToEquipment * normal;
        // Match the underlying panel's vertex math, including float rounding.
        #include <begin_vertex>
        #include <project_vertex>
      }`,
    fragmentShader: `
      uniform sampler2D imageMap;
      uniform vec3 faceNormal;
      uniform float opacity;
      varying vec2 faceUv;
      varying vec3 faceDirection;
      void main() {
        if (dot(normalize(faceDirection), faceNormal) < 0.9 ||
            any(lessThan(faceUv, vec2(0.0))) || any(greaterThan(faceUv, vec2(1.0)))) discard;
        gl_FragColor = texture2D(imageMap, faceUv);
        gl_FragColor.a *= opacity;
        #include <colorspace_fragment>
      }`,
    lights: false, toneMapped: false, fog: false,
    transparent: true, depthTest: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
  });
  const overlay = new THREE.Mesh(mesh.geometry, material);
  // UV feeds use order 2 and projected camera images use 3+. Never pick this as a sensor.
  overlay.renderOrder = combined ? 1 : 1.1;
  overlay.userData = { monitoringOverlay: true, faceTexture: true, textureSurface: "EXCLUDE" };
  overlay.raycast = () => {};
  mesh.add(overlay);
  return overlay;
}

export function applyEquipmentFaceTextures(root, equipment) {
  const bindings = equipment.metadata?.faceTextures;
  if (!bindings || equipment.metadata.modelComposition === "SCAN") return;
  const faces = equipmentTextureFaces(equipment).filter(({ id }) => bindings[id]?.textureAssetId);
  if (!faces.length) return;
  const meshes = [];
  root.updateWorldMatrix(true, true);
  const inverse = root.matrixWorld.clone().invert();
  root.traverse((mesh) => {
    if (mesh.isMesh && !mesh.isInstancedMesh && !mesh.userData.monitoringOverlay && mesh.geometry.attributes.normal) meshes.push(mesh);
  });

  const tasks = [];
  for (const { id } of faces) {
    const assetId = bindings[id].textureAssetId;
    const panelFace = equipment.enclosure?.enabled;
    const surface = resolveImageSurface(equipment, panelFace ? { surfaceId: id, target: "PROXY" } : { imagePlane: id });
    const overlays = [];
    for (const mesh of meshes) {
      const panel = mesh.userData.enclosurePanel;
      const combined = isCombinedDoorSurface(id, panel);
      if (panelFace && !combined && !(panel && [panel, panel + "-inside", panel + "-outside"].includes(id))) continue;
      const door = combined && getCombinedDoorPanelSurface(equipment, id, panel);
      const frame = door ? { ...door, origin: door.origin.toArray(), right: door.right.toArray(), up: door.up.toArray(), normal: door.normal.toArray() } : surface;
      const overlay = createOverlay(mesh, inverse, frame, combined, null);
      overlay.visible = false;
      overlays.push(overlay);
    }
    if (!overlays.length) continue;
    let released = false;
    let acquired = false;
    overlays[0].material.addEventListener("dispose", () => {
      if (!released && acquired) releaseUserTexture(assetId);
      released = true;
    });
    tasks.push(acquireUserTexture(assetId).then((texture) => {
      if (released) { releaseUserTexture(assetId); return; }
      acquired = true;
      for (const overlay of overlays) {
        overlay.material.uniforms.imageMap.value = texture;
        overlay.visible = true;
      }
    }).catch(() => {
      if (!released) console.warn("[설비 기본 이미지] 이미지를 불러오지 못했습니다.", equipment.id, id);
    }));
  }
  root.userData.faceTexturePending = true;
  return Promise.all(tasks).finally(() => { root.userData.faceTexturePending = false; });
}

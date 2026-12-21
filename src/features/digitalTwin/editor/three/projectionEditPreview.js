import * as THREE from "three";
import { snapshotUrl } from "../model/editorVisionSnapshots.js";
import { sensorProjectionFrame } from "../model/sensorProjection.js";
import { bindSensorProjectionLayer } from "./sensorProjectionLayer.js";

// Only the popup camera sees the draft overlay. The original scene, camera,
// canvas and sensor bindings keep their last committed values.
const PREVIEW_LAYER = 31;
const directions = { front: [0, 0, 1], back: [0, 0, -1], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 1, 0] };

export function createProjectionEditPreview({ renderer, scene, camera, projectionLayer, renderedEquipment, markers, getOptions, getSensors }) {
  const view = camera.clone();
  let target, image, pixels, sensor, previous, last = -Infinity;
  const draftLayer = bindSensorProjectionLayer({
    renderer, renderedEquipment, markers, getOptions, getSensors: () => [sensor],
    previewLayer: PREVIEW_LAYER, onTextureReady: () => { previous = null; },
  });

  function draw(request, now) {
    if (now - last < 100) return;
    last = now;
    const { canvas, sensorId, projection, direction, equipmentId } = request;
    const sources = (getSensors() ?? []).filter((item) => item.textureProjection?.enabled);
    const sourceOffset = sources.findIndex((item) => item.id === sensorId);
    const source = sources[sourceOffset];
    const entry = renderedEquipment.get(equipmentId);
    if (!entry || !source) return;
    const options = getOptions() ?? {};
    const frame = sensorProjectionFrame(source, options.textures, options.now, options.demo);
    const aspect = camera.aspect;
    if (!canvas.parentElement?.clientWidth || !Number.isFinite(aspect) || aspect <= 0) return;
    const width = Math.max(1, Math.round(Math.min(1024, 768 * aspect, canvas.parentElement.clientWidth * 1.25)));
    const height = Math.max(1, Math.round(width / aspect));
    const inputs = [canvas, projection, direction, width, height, sourceOffset, frame?.[snapshotUrl] ?? frame?.url, frame?.measuredAt, frame?.temperatureGrid,
      entry.actual, entry.proxy, entry.loading, entry.actualScans?.size, entry.layerSource, markers.get(sensorId)];
    if (previous && inputs.every((input, i) => previous[i] === input)) return;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("PREVIEW_CONTEXT_UNAVAILABLE");
    if (!target || target.width !== width || target.height !== height) {
      target?.dispose();
      target = new THREE.WebGLRenderTarget(width, height);
      target.texture.colorSpace = THREE.SRGBColorSpace;
      image = context.createImageData(width, height);
      pixels = new Uint8Array(image.data.buffer);
    }
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    if (!previous || previous[2] !== direction || previous[3] !== width || previous[4] !== height) {
      view.copy(camera);
      view.layers.enable(PREVIEW_LAYER);
      if (directions[direction]) {
        const bounds = new THREE.Box3().setFromObject(entry.object).getBoundingSphere(new THREE.Sphere());
        const distance = Math.max(.5, bounds.radius) * 1.2 / (Math.sin(THREE.MathUtils.degToRad(view.fov / 2)) * Math.min(1, aspect));
        view.zoom = 1;
        view.near = Math.max(.001, distance / 200);
        view.far = Math.max(100, distance * 30);
        view.position.fromArray(directions[direction]).multiplyScalar(distance).add(bounds.center);
        view.up.set(0, direction === "top" ? 0 : 1, direction === "top" ? -1 : 0);
        view.lookAt(bounds.center);
        view.updateProjectionMatrix();
      }
      view.updateMatrixWorld();
    }
    sensor = { ...source, textureProjection: projection };
    draftLayer.update({ sourceOffset });
    const original = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(target);
      projectionLayer.withoutSensor(sensorId, () => renderer.render(scene, view));
      renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    } finally {
      renderer.setRenderTarget(original);
    }
    // WebGL rows start at the bottom. CSS flips the canvas without a CPU copy.
    context.putImageData(image, 0, 0);
    previous = inputs;
    request.ready();
  }
  return { camera: view, draw, dispose() { draftLayer.dispose(); target?.dispose(); } };
}

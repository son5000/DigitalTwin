import { connectionFor } from "../model/sensorConnections.js";
import * as THREE from "three";
import { reportCommunicationError } from "../../../portal/viewer/viewerCommunication.js";
import { resultPositionToModel, resultSlot } from "../model/equipmentCoordinateFrame.js";
import { isFreshMeasurement, mediaUrl } from "../model/monitoringContract.js";
import { isFreshFrame } from "../model/sensorFrameClock.js";
import { createSensorHeatmap } from "./sensorHeatmap.js";
import { createUltrasonicLocationLayer } from "./ultrasonicLocationLayer.js";

// Server-generated UV textures only. Do not infer UVs or sensor measurements.
export function bindMonitoringLayers({ renderedEquipment, getOptions, getSensors = () => [] }) {
  let identity = "", generation = 0, disposed = false, previousOptions, previousModel, previousSecond, previousSensors;
  const overlays = [], textures = [];
  const locations = createUltrasonicLocationLayer();
  function clear() {
    generation++;
    overlays.splice(0).forEach((object) => { object.removeFromParent(); object.material.dispose(); if (object.userData.ownsGeometry) object.geometry.dispose(); });
    textures.splice(0).forEach((texture) => texture.dispose());
  }
  return {
    update() {
      const options = getOptions(), entry = renderedEquipment.get(options.equipmentId);
      const sensors = getSensors();
      const model = entry?.actual?.visible ? entry.actual : entry?.proxy;
      const second = Math.floor((options.now ?? Date.now()) / 1000);
      if (options === previousOptions && model === previousModel && second === previousSecond && sensors === previousSensors) return;
      const representation = entry?.actual?.visible ? "ACTUAL" : "PROXY";
      if (model !== previousModel || previousOptions?.onRepresentation !== options.onRepresentation) {
        options.onRepresentation?.(model ? representation : null);
      }
      previousSensors = sensors;
      previousOptions = options; previousModel = model; previousSecond = second;
      locations.update(model?.visible ? entry.object : null, options.localizationGroups, representation, options.now ?? Date.now());
      const records = (options.textures ?? []).filter((record) => (record.kind === options.mode || (options.continuousVision && record.kind === "VISION")) && record.mapping === "UV");
      const valid = (records ?? []).filter((record) => record.equipmentId === options.equipmentId && isFreshFrame(record, options.now)
        && record.modelVersion === options.model?.version && record.representation === representation);
      const mismatched = !valid.length && (records ?? []).some((record) => record.equipmentId === options.equipmentId && isFreshFrame(record, options.now) && (record.modelVersion !== options.model?.version || record.representation !== representation));
      const hotspots = options.localizationGroups ? [] : (options.hotspots ?? []).filter((record) => record.equipmentId === options.equipmentId && isFreshMeasurement(record, options.now) && record.modelVersion === options.model?.version && record.representation === representation);
      // Expiry is checked above. A newer time for the same bearing need not reload UV textures.
      const visibleHotspots = hotspots.map((item) => item.directionEstimate ? { ...item, measuredAt: undefined } : item);
      const next = JSON.stringify([model?.uuid, options.mode, options.continuousVision, options.opacity, valid, visibleHotspots, sensors.map((sensor) => [sensor.id, connectionFor(sensor, "ULTRASONIC").serverSensorId, sensor.heatmap]), options.equipment?.metadata?.coordinateFrame, options.point, mismatched]);
      if (next === identity) return;
      identity = next; clear();
      if (!entry || !model) return;
      options.onLayerError?.("");
      if (mismatched && (options.continuousVision || options.mode !== "MODEL")) options.onLayerError?.("현재 모델·표현과 관측 매핑이 다릅니다. 모델을 확인하고 센서 매핑을 다시 보정하세요.");
      const sphere = (position, color, radius) => {
        if (!Array.isArray(position) || position.length !== 3 || !position.every(Number.isFinite)) return;
        const object = new THREE.Mesh(new THREE.SphereGeometry(radius, 12, 8), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: .85, depthTest: false }));
        object.position.fromArray(position); object.userData.ownsGeometry = true; object.userData.monitoringOverlay = true;
        object.renderOrder = 5; entry.object.add(object); overlays.push(object);
      };
      if (options.point?.representation === representation) sphere(options.point.position, 0x4da8ff, .045);
      for (const hotspot of hotspots) {
        try {
          const position = options.demo && !hotspot.scanSlot && !hotspot.coordinateFrame
            ? hotspot.position : resultPositionToModel(hotspot, options.equipment ?? entry.item);
          const sensor = sensors.find((item) => item.equipmentIds?.includes(options.equipmentId)
            && (hotspot.bindingId === item.id || (hotspot.sensorId && hotspot.sensorId === connectionFor(item, "ULTRASONIC").serverSensorId)));
          let normal;
          if (Array.isArray(hotspot.normal) && hotspot.normal.length === 3 && hotspot.normal.every(Number.isFinite) && Math.hypot(...hotspot.normal) > 1e-6) {
            normal = new THREE.Vector3(...hotspot.normal);
            if (hotspot.coordinateSpace === "SCAN_SLOT") {
              const slot = resultSlot(options.equipment ?? entry.item, hotspot.scanSlot);
              if (slot) normal.applyAxisAngle(new THREE.Vector3(0, 1, 0), slot.rotationY);
            } else if (hotspot.coordinateFrame) normal.applyEuler(new THREE.Euler(...hotspot.coordinateFrame.rotation));
          }
          const settings = sensor?.heatmap ?? (hotspot.dataSource === "SIMULATION" ? {} : { radius: hotspot.radius });
          const object = createSensorHeatmap(settings, position, normal, hotspot.directionEstimate ? hotspot.clipBounds : null);
          if (hotspot.directionEstimate) {
            // Keep the estimate visible through dense scans, but only from its own side.
            object.material.depthTest = false;
            if (hotspot.oneSided) object.material.side = THREE.FrontSide;
            object.userData.directionEstimate = true;
          }
          entry.object.add(object); overlays.push(object);
        } catch (error) { options.onLayerError?.(error.message); }
      }
      if (!options.continuousVision && !["VISION", "THERMAL"].includes(options.mode)) return;
      const version = generation;
      valid.slice(0, 8).forEach((record) => {
        const url = mediaUrl(record.url, options.demo);
        if (!url || record.mapping !== "UV") { options.onLayerError?.("표시 가능한 UV 텍스처가 없습니다. 서버의 매핑 형식을 확인하세요."); return; }
        new THREE.TextureLoader().load(url, (texture) => {
          if (disposed || version !== generation) { texture.dispose(); return; }
          texture.colorSpace = THREE.SRGBColorSpace;
          textures.push(texture);
          let applied = 0;
          const walk = (object, path) => {
            if (object.userData.monitoringOverlay) return;
            if (object.isMesh && !object.isInstancedMesh && object.geometry?.attributes.uv && (!record.meshPath || record.meshPath === path)) {
              const material = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false, fog: false, transparent: true, opacity: record.kind === "VISION" && options.continuousVision ? 1 : options.opacity ?? .7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
              const overlay = new THREE.Mesh(object.geometry, material);
              overlay.userData.monitoringOverlay = true; overlay.raycast = () => {}; overlay.renderOrder = record.kind === "THERMAL" ? 4 : 2;
              object.add(overlay); overlays.push(overlay); applied++;
            }
            [...object.children].forEach((child, index) => walk(child, path ? `${path}/${index}` : String(index)));
          };
          walk(model, "");
          if (!applied) options.onLayerError?.("대상 메쉬의 UV 또는 경로를 찾을 수 없습니다. 서버 매핑을 확인하세요.");
        }, undefined, () => { if (!disposed && generation === version) { options.onLayerError?.("관측 텍스처를 불러오지 못했습니다."); reportCommunicationError({}, { media: true }); } });
      });
    },
    dispose() { disposed = true; locations.dispose(); clear(); },
  };
}

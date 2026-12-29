import { createObservationBadge, updateObservationBadge } from "./observationBadge.js";
import { observationReadings, observationStatus } from "../model/observationReadings.js";
import { getSensorMountPose } from "../model/equipmentEnclosure.js";
import * as THREE from "three";
import { normalizeObservationPoint, getSensorCapabilities } from "../model/equipmentDetailModel.js";
import { createSensorHighlight, createSensorMarker } from "./sensorPresentation.js";
import { disposeObject3D } from "./disposeObject3D.js";
import { createRoiOverlay } from "./roiOverlay.js";
import { planeOrientation } from "../model/observationGeometry.js";
import { createSensorHeatmap } from "./sensorHeatmap.js";
import { heatmapPreviewPosition } from "../model/sensorHeatmap.js";
import { resolveImageObservation } from "../model/imageObservation.js";
import { sceneOverlayVisible, sensorOverlayKind } from "../model/sceneOverlayVisibility.js";
import { isImageOnlyBinding, usesVisionCamera } from "../model/visionSurfaceBinding.js";
import { resolveImageSurface } from "../model/textureSurfaceMapping.js";

// Own only sensor markers, point markers and links. Never dispose equipment/scans.
export function createSensorSceneLayer({ root, renderedEquipment, origin, theme = "dark", defaultOverlayVisible = true, addCameraFrustum = () => {} }) {
  const markers = new Map();
  const objects = [];
  const pointMarkers = new Map();
  const pointBadges = new Map();
  let highlight = null;
  function positionImageHighlight(anchor, equipment, projection) {
    const surface = resolveImageSurface(equipment, projection);
    anchor.position.fromArray(surface.origin)
      .addScaledVector(new THREE.Vector3(...surface.right), surface.width / 2)
      .addScaledVector(new THREE.Vector3(...surface.up), surface.height / 2);
  }
  function imageGeometry(point) {
    const center = new THREE.Vector3(point.localPosition.x,point.localPosition.y,point.localPosition.z);
    const geometry = new THREE.BufferGeometry().setFromPoints((point.imageAnalysis?.world.vertices ?? []).map((v)=>new THREE.Vector3(...v).sub(center)));
    if (point.imageAnalysis) { geometry.setIndex([0,1,2,0,2,3]); geometry.computeVertexNormals(); }
    return geometry;
  }
  function roiColor(level) {
    const palette = theme === "light"
      ? { EMPTY: 0x687b86, NORMAL: 0x197f70, WARNING: 0xa96709, DANGER: 0xbd414c }
      : { EMPTY: 0x91a1aa, NORMAL: 0x5ec5b0, WARNING: 0xe8b45c, DANGER: 0xf17a73 };
    return palette[level] ?? palette.EMPTY;
  }
  function addSphereGuides(marker, radius, color, opacity) {
    const points = Array.from({ length: 64 }, (_, index) => {
      const angle = index / 64 * Math.PI * 2;
      return [Math.cos(angle) * radius, Math.sin(angle) * radius];
    });
    for (const plane of ["XY", "XZ", "YZ"]) {
      const vertices = points.map(([a, b]) => plane === "XY" ? new THREE.Vector3(a, b, 0)
        : plane === "XZ" ? new THREE.Vector3(a, 0, b) : new THREE.Vector3(0, a, b));
      const guide = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(vertices), new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
      guide.userData.roiOutline = true;
      marker.add(guide);
    }
  }
  function clear() {
    if (highlight) disposeObject3D(highlight.scene);
    highlight = null;
    for (const object of objects) { object.removeFromParent(); disposeObject3D(object); }
    objects.length = 0; markers.clear(); pointMarkers.clear(); pointBadges.clear();
  }
  function update({ sensors = [], observationPoints = [], bindings = [], selectedSensorId, highlightSelected = false, selectedPointId, previewReadings, readings, now, editorStage, displayLayers = {}, viewSensorId = null, highlightedPointId = null }) {
    clear();
    const sensorPositions = new Map();
    // Image-only bindings have no physical camera pose. Highlight the mapped face.
    const selected = highlightSelected && sensors.find((item) => item.id === selectedSensorId);
    if (selected && isImageOnlyBinding(selected) && selected.textureProjection?.enabled) {
      const projection = selected.textureProjection;
      const equipmentId = projection.equipmentId ?? selected.equipmentIds?.[0];
      const entry = renderedEquipment.get(equipmentId);
      if (entry?.item) {
        const anchor = new THREE.Object3D();
        anchor.userData.sensorEquipmentId = equipmentId;
        anchor.userData.imageProjection = projection;
        positionImageHighlight(anchor, entry.item, projection);
        entry.object.add(anchor);
        objects.push(anchor);
        highlight = createSensorHighlight(null, anchor);
      }
    }
    sensors.filter((sensor) => !isImageOnlyBinding(sensor) && sensor.equipmentIds?.some((id) => renderedEquipment.has(id))).forEach((sensor) => {
      const equipmentId = sensor.equipmentIds.find((id) => renderedEquipment.has(id));
      const overlayKind = sensorOverlayKind(sensor);
      const showMarker = sceneOverlayVisible(displayLayers[equipmentId], overlayKind, defaultOverlayVisible);
      const focused = sensor === selected;
      // A surface preview can switch to camera projection without committing the binding.
      const editingProjection = editorStage === "SENSOR" && sensor.id === selectedSensorId;
      const needsPose = sensor.id === viewSensorId || (sensor.textureProjection?.enabled && (editingProjection || sensor.textureProjection.kind === "THERMAL" || usesVisionCamera(sensor)));
      if (!showMarker && !focused && !needsPose) return;
      const host = sensor.mountMode === "EQUIPMENT" ? renderedEquipment.get(sensor.surfaceMount?.equipmentId ?? sensor.equipmentIds?.[0]) : null;
      const mountPose = host ? getSensorMountPose(sensor, host.item) : null;
      if ((sensor.surfaceMount || sensor.scanSlotMount) && !mountPose) return;
      const base = host ? new THREE.Vector3() : new THREE.Vector3(-(Number(origin.x) || 0), -(Number(origin.y) || 0), -(Number(origin.z) || 0));
      const position = base.clone().add(new THREE.Vector3(Number(sensor.position?.x) || 0, Number(sensor.position?.y) || 0, Number(sensor.position?.z) || 0));
      // Thermal projection and camera views need a pose, not a rendered model.
      const marker = showMarker && !focused ? createSensorMarker(sensor, sensor.id === selectedSensorId) : new THREE.Object3D();
      if (focused) highlight = createSensorHighlight(sensor, marker);
      marker.visible = showMarker || focused;
      marker.userData.overlayPoseOnly = !marker.visible;
      marker.position.copy(mountPose?.position ?? position);
      if (mountPose) marker.rotation.copy(mountPose.rotation);
      else marker.rotation.set(Number(sensor.rotation?.x) || 0, Number(sensor.rotation?.y) || 0, Number(sensor.rotation?.z) || 0);
      marker.userData.surfaceMount = sensor.surfaceMount ?? null;
      marker.userData.sensorId = sensor.id;
      marker.userData.overlayKind = overlayKind;
      marker.userData.sensorEquipmentId = sensor.equipmentIds.find((id) => renderedEquipment.has(id));
      marker.userData.sensorBase = base.toArray();
      if (showMarker && (getSensorCapabilities(sensor).includes("THERMAL") || (editorStage === "SENSOR" && sensor.id === selectedSensorId && usesVisionCamera(sensor)))) addCameraFrustum(marker, sensor);

      (host?.object ?? root).add(marker);
      if (showMarker) sensorPositions.set(sensor.id, marker.getWorldPosition(new THREE.Vector3()));
      markers.set(sensor.id, marker);
      objects.push(marker);
      if (showMarker && editorStage === "SENSOR" && sensor.id === selectedSensorId && sensor.heatmap?.preview && getSensorCapabilities(sensor).includes("ULTRASONIC")) {
        const previewEquipmentId = sensor.heatmap.equipmentId ?? sensor.equipmentIds[0];
        const previewHost = sensor.equipmentIds.includes(previewEquipmentId) ? renderedEquipment.get(previewEquipmentId) : null;
        if (previewHost) {
          const p = heatmapPreviewPosition(sensor.heatmap, previewHost.item, sensor);
          const heatmap = createSensorHeatmap(sensor.heatmap, [p.x, p.y, p.z]);
          heatmap.userData.sensorEquipmentId = previewEquipmentId;
          heatmap.userData.overlayKind = overlayKind;
          heatmap.userData.samplePreview = true;
          previewHost.object.add(heatmap); objects.push(heatmap);
        }
      }
    });

    const pointPositions = new Map();
    const pointIndices = new Map();
    observationPoints.filter((point) => renderedEquipment.has(point.equipmentId)).map(normalizeObservationPoint)
      .map((point)=>resolveImageObservation(point,renderedEquipment.get(point.equipmentId).item,sensors)).forEach((point) => {
      const host = renderedEquipment.get(point.equipmentId);
      const position = new THREE.Vector3(Number(point.localPosition?.x) || 0, Number(point.localPosition?.y) || 0, Number(point.localPosition?.z) || 0);
      const planar = point.geometryType === "PLANE";
      const selected = point.id === selectedPointId;
      const status = observationStatus(observationReadings(point, sensors, readings, now, previewReadings));
      const alerting = ["WARNING", "DANGER"].includes(status.level);
      const stateColor = roiColor(status.level), outlineColor = selected ? (theme === "light" ? 0x056bc8 : 0x89ecff) : stateColor;
      // Keep the mesh for picking and transform controls without drawing a fill.
      const marker = new THREE.Mesh(point.imageBinding ? imageGeometry(point) : planar ? new THREE.PlaneGeometry(point.planeWidth, point.planeHeight) : new THREE.SphereGeometry(point.radius ?? .15, 24, 16), new THREE.MeshBasicMaterial({ color: stateColor, transparent: true, opacity: 0, colorWrite: false, depthWrite: false, side: THREE.DoubleSide }));
      if (planar) {
        if (!point.imageBinding) marker.quaternion.copy(planeOrientation(point.targetNormal, point.planeRotation));
        const border = new THREE.LineSegments(new THREE.EdgesGeometry(marker.geometry), new THREE.LineBasicMaterial({ color: outlineColor, transparent: true, opacity: selected || alerting ? .98 : .68 }));
        border.userData.roiOutline = true;
        marker.add(border);
      } else addSphereGuides(marker, point.radius ?? .15, outlineColor, selected || alerting ? .92 : .48);
      marker.position.copy(position);
      marker.userData.sensorEquipmentId = point.equipmentId;
      marker.userData.observationPointId = point.id;
      marker.userData.equipmentId = point.equipmentId;
      marker.userData.representation = point.representation ?? "BOTH";
      marker.userData.imagePoint = point.imageBinding ? point : null;
      marker.userData.observationPoint = point;
      marker.userData.statusLevel = status.level;
      marker.userData.selected = selected;
      marker.userData.imageBindingIssue = point.imageBindingIssue;
      const overlay = createRoiOverlay(marker);
      const index = pointIndices.get(point.equipmentId) ?? 0; pointIndices.set(point.equipmentId, index + 1);
      const badge = createObservationBadge(marker, point, index, status, theme);
      if (badge) pointBadges.set(point.id, badge);
      pointMarkers.set(point.id, marker);
      host.object.add(overlay);
      objects.push(overlay);
      pointPositions.set(point.id, marker.getWorldPosition(new THREE.Vector3()));
    });

    bindings.filter((binding) => renderedEquipment.has(binding.equipmentId)).forEach((binding) => {
      const start = sensorPositions.get(binding.sourceDeviceId);
      const end = pointPositions.get(binding.observationPointId);
      if (!start || !end) return;
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([start, end]),
        new THREE.LineDashedMaterial({ color: 0x68d4ff, dashSize: 0.16, gapSize: 0.1 }),
      );
      line.computeLineDistances();
      line.userData.sensorEquipmentId = binding.equipmentId;
      line.userData.sourceDeviceId = binding.sourceDeviceId;
      line.userData.overlayKind = markers.get(binding.sourceDeviceId)?.userData.overlayKind;
      line.userData.observationPointId = binding.observationPointId;
      root.add(line);
      objects.push(line);
    });
  }
  function updateReadings(readings, now, previewReadings, selectedPointId, sensors) {
    for (const [id, marker] of pointMarkers) {
      const point = marker.userData.observationPoint;
      const status = observationStatus(observationReadings(point, sensors, readings, now, previewReadings));
      if (status.level === marker.userData.statusLevel) continue;
      marker.userData.statusLevel = status.level;
      marker.material.color.setHex(roiColor(status.level));
      const outline = id === selectedPointId ? (theme === "light" ? 0x056bc8 : 0x89ecff) : roiColor(status.level);
      const opacity = marker.userData.selected || ["WARNING", "DANGER"].includes(status.level) ? .98 : .68;
      marker.traverse((child) => { if (child.userData.roiOutline) { child.material.color.setHex(outline); child.material.opacity = opacity; } });
      pointBadges.get(id)?.userData.setStatus(status);
    }
  }
  function updateVisibility(hiddenSensorId = null, imageVisible = () => true, displayLayers = {}, highlightedPointId = null) {
    for (const object of objects) {
      const entry = renderedEquipment.get(object.userData.sensorEquipmentId);
      const layers = displayLayers[object.userData.sensorEquipmentId];
      const pointMarker = pointMarkers.get(object.userData.observationPointId);
      const alerting = ["WARNING", "DANGER"].includes(pointMarker?.userData.statusLevel);
      object.visible = Boolean(entry && !entry.loading)
        && !object.userData.overlayPoseOnly
        && !(highlightedPointId && object.userData.sourceDeviceId)
        && !(object !== highlight?.anchor && object.userData.overlayKind && !sceneOverlayVisible(layers, object.userData.overlayKind, defaultOverlayVisible))
        && !(object.userData.observationPointId && !alerting && (highlightedPointId
          ? object.userData.observationPointId !== highlightedPointId
          : !(layers?.OBSERVATIONS?.visible ?? defaultOverlayVisible)))
        && !pointMarker?.userData.imageBindingIssue
        && (!object.userData.imagePoint || imageVisible(object.userData.imagePoint.imageBinding.sensorId))
        && (!object.userData.observationPointId || !object.userData.representation || object.userData.representation === "BOTH"
          || (object.userData.imagePoint
            ? Boolean((object.userData.representation === "ACTUAL" ? entry.actual : entry.proxy)?.visible)
            : object.userData.representation === (entry.actual?.visible ? "ACTUAL" : "PROXY")))
        && !(hiddenSensorId && object.userData.sensorId === hiddenSensorId);
      // Picking reads the mesh's own visibility; keep it aligned with its
      // priority wrapper when loading or switching model representations.
      if (object.isGroup && object.userData.observationPointId) pointMarker.visible = object.visible;
    }
  }
  function updateObservationLabels(camera, renderer, selectedId, hoveredId, hidden, displayLayers = {}, highlightedPointId = null) {
    for (const [id, badge] of pointBadges) {
      if (hidden || highlightedPointId || !(displayLayers[pointMarkers.get(id)?.userData.sensorEquipmentId]?.OBSERVATIONS?.visible ?? defaultOverlayVisible)) { badge.visible = false; continue; }
      updateObservationBadge(badge, camera, renderer, id === selectedId || id === hoveredId);
    }
  }
  function updateMountedPoses(sensors) {
    const anchor = highlight?.anchor;
    if (anchor?.userData.imageProjection) {
      const host = renderedEquipment.get(anchor.userData.sensorEquipmentId);
      if (host?.item) positionImageHighlight(anchor, host.item, anchor.userData.imageProjection);
    }
    for (const marker of pointMarkers.values()) {
      if (!marker.userData.imagePoint) continue;
      const point = resolveImageObservation(marker.userData.imagePoint, renderedEquipment.get(marker.userData.equipmentId)?.item,sensors);
      marker.userData.imageBindingIssue = point.imageBindingIssue;
      marker.geometry.dispose(); marker.geometry = imageGeometry(point);
      const border = marker.children.find((child)=>child.isLineSegments);
      if (border) { border.geometry.dispose(); border.geometry = new THREE.EdgesGeometry(marker.geometry); }
      marker.position.set(point.localPosition.x,point.localPosition.y,point.localPosition.z);
    }
    for (const sensor of sensors) {
      const marker = markers.get(sensor.id), entry = renderedEquipment.get(sensor.surfaceMount?.equipmentId ?? (sensor.scanSlotMount ? sensor.equipmentIds?.[0] : undefined));
      if (!marker || !entry) continue;
      const pose = getSensorMountPose(sensor, entry.item);
      if (pose) { marker.position.copy(pose.position); marker.rotation.copy(pose.rotation); marker.updateWorldMatrix(true, false); }
    }
    for (const line of objects.filter((item) => item.userData.sourceDeviceId)) {
      const marker = markers.get(line.userData.sourceDeviceId);
      const point = pointMarkers.get(line.userData.observationPointId);
      if (!marker || !point) continue;
      const a = root.worldToLocal(marker.getWorldPosition(new THREE.Vector3())), b = root.worldToLocal(point.getWorldPosition(new THREE.Vector3()));
      const positions = line.geometry.attributes.position;
      positions.setXYZ(0, a.x, a.y, a.z); positions.setXYZ(1, b.x, b.y, b.z); positions.needsUpdate = true;
      line.geometry.computeBoundingSphere(); line.computeLineDistances();
    }
  }
  return { markers, pointMarkers, update, updateReadings, updateObservationLabels, updateMountedPoses, updateVisibility,
    renderHighlight: (renderer, camera) => highlight?.render(renderer, camera), dispose: clear };
}

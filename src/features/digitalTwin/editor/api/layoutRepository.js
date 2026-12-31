import { serializeTerrain } from "@/features/digitalTwin/editor/terrain/TerrainPersistence";
import { placementEquipmentById, serializeSensorPlacements } from "../model/ultrasonicPlacement.js";
import { observationPointWithSlot } from "../model/roiMonitoring.js";
import { LAYOUT_STORAGE_KEY } from "@/features/digitalTwin/editor/model/layoutInitialization";
import { readProjects, roiStorageKey } from "../../../portal/projects/projectRepository.js";
import { retainedRois } from "../../../portal/projects/projectRawRois.js";
import { activeSessionProject, getSessionStorage } from "../../../portal/projects/projectSession.js";

const STORAGE_KEY = LAYOUT_STORAGE_KEY;

export function serializeLayout(layout) {
  const observationConfig = layout.observationConfig ?? {
    equipmentAssetBindings: layout.equipmentAssetBindings ?? [],
    sensorBindings: layout.sensorBindings ?? [],
    observationPoints: layout.observationPoints ?? [],
    serverBindings: layout.serverBindings ?? [],
  };
  const equipment = placementEquipmentById(layout);
  const sensorBindings = serializeSensorPlacements(layout, observationConfig.sensorBindings ?? [], equipment);
  const observationPoints = (observationConfig.observationPoints ?? []).map((point) =>
    observationPointWithSlot(point, equipment.get(point.equipmentId), sensorBindings));
  const equipmentAssetBindings = (observationConfig.equipmentAssetBindings ?? []).map((binding) => {
    const sanitized = { ...binding };
    delete sanitized.objectUrl;
    return sanitized;
  });
  const roomScenes = Object.fromEntries(
    Object.entries(layout.roomScenes ?? {}).map(([roomId, scene]) => [
      roomId,
      {
        ...scene,
        detailAssets: (scene.detailAssets ?? []).map((asset) => {
          const sanitizedAsset = { ...asset };
          delete sanitizedAsset.objectUrl;
          return sanitizedAsset;
        }),
      },
    ]),
  );
  const gridSettings = { ...(layout.gridSettings ?? {}) };
  delete gridSettings.gridSize;
  delete gridSettings.siteSize;
  delete gridSettings.worldGridSize;
  const payload = {
    ...layout,
    version: 18,
    savedAt: new Date().toISOString(),
    name: typeof layout.name === "string" ? layout.name.trim() : "",
    projectStatus: layout.projectStatus ?? "DRAFT",
    hierarchy: layout.hierarchy,
    observationWorkflow: layout.observationWorkflow,
    viewerPreset: layout.viewerPreset,
    representativeImage: typeof layout.representativeImage === "string" ? layout.representativeImage : null,
    siteEnvironment: {
      ...layout.siteEnvironment,
      width: layout.siteEnvironment.width,
      depth: layout.siteEnvironment.depth,
      sizeMode: layout.siteEnvironment.sizeMode,
      autoFitBuildingId: layout.siteEnvironment.autoFitBuildingId,
      groundMaterial: layout.siteEnvironment.groundMaterial,
      backgroundTheme: layout.siteEnvironment.backgroundTheme,
      terrain: serializeTerrain(
        layout.siteEnvironment.terrain,
        layout.siteEnvironment.width,
        layout.siteEnvironment.depth,
        layout.siteEnvironment.groundMaterial,
      ),
    },
    sitePaths: layout.sitePaths ?? [],
    siteObjects: layout.siteObjects ?? [],
    gridSettings,
    roomScenes,
    floorPlansById: Object.fromEntries(Object.entries(layout.floorPlansById ?? {}).map(([floorId, plan]) => {
      const floorPlan = { ...plan };
      delete floorPlan.selectedSpatialEntity;
      return [floorId, floorPlan];
    })),
    verticalStructuresByBuildingId: layout.verticalStructuresByBuildingId ?? {},
    equipmentByFloorId: layout.equipmentByFloorId ?? {},
    observationConfig: {
      ...observationConfig,
      equipmentAssetBindings,
      sensorBindings,
      observationPoints,
      serverBindings: observationConfig.serverBindings ?? [],
    },
    equipmentAssetBindings,
    sensorBindings,
    observationPoints,
    serverBindings: observationConfig.serverBindings ?? [],
  };

  delete payload.objectUrl;
  delete payload.selectedSpatialEntity;
  delete payload.storageMode;
  return payload;
}

export function saveLayout(layout) {
  const storage = getSessionStorage();
  const payload = serializeLayout(layout);
  const projectId = readProjects().activeId;
  const rawRois = storage.getItem(roiStorageKey(projectId));
  if (rawRois !== null || Array.isArray(payload.importedRois)) {
    payload.importedRois = retainedRois(rawRois === null ? payload.importedRois : JSON.parse(rawRois), payload, { allowDraft: Boolean(activeSessionProject()) });
  }
  storage.setItem(STORAGE_KEY, JSON.stringify(payload));
  window.dispatchEvent(new Event("digital-twin-layout-saved"));

  return payload;
}

export function loadLayout() {
  const savedLayout = getSessionStorage().getItem(STORAGE_KEY);

  if (!savedLayout) {
    return null;
  }

  return JSON.parse(savedLayout);
}

import * as THREE from "three";
import { generateEnclosure } from "../generators/EnclosureGenerator";
import { applyEquipmentFaceTextures } from "../three/equipmentFaceTextures.js";
import { addEquipmentLabel } from "../generators/generatorHelpers";

import { createCustomEquipmentGroup } from "@/features/customAssets/equipment/customEquipmentRenderer";
import { getRuntimeCustomAsset } from "@/features/customAssets/core/customAssetRegistry";
import { UNIFIED_EQUIPMENT_TEMPLATE_MAP } from "@/features/digitalTwin/editor/constants/unifiedEquipmentCatalog";
import { SCENE_THEMES } from "@/features/digitalTwin/editor/constants/sceneThemes";
import { generateBasicShape } from "@/features/digitalTwin/editor/generators/BasicShapeGenerator";
import { generateCabinet } from "@/features/digitalTwin/editor/generators/CabinetGenerator";
import { generateDuct } from "@/features/digitalTwin/editor/generators/DuctGenerator";
import { generateMechanical } from "@/features/digitalTwin/editor/generators/MechanicalGenerator";
import { generatePipe } from "@/features/digitalTwin/editor/generators/PipeGenerator";
import { generateTank } from "@/features/digitalTwin/editor/generators/TankGenerator";
import { generateSemanticEquipment } from "@/features/digitalTwin/editor/generators/SemanticEquipmentGenerator";
import { applyUserTextureToObject } from "@/features/digitalTwin/editor/three/userTextureRuntime";
import { generateOutdoorEquipment } from "@/features/digitalTwin/editor/world/SiteEnvironmentFactory";

const CATEGORY_GENERATORS = {
  BASIC: generateBasicShape,
  CABINET: generateCabinet,
  MECHANICAL: generateMechanical,
  PIPE: generatePipe,
  DUCT: generateDuct,
  TANK: generateTank,
  SAFETY: generateSemanticEquipment,
  SENSOR: generateSemanticEquipment,
  UTILITY: generateSemanticEquipment,
  CUSTOM: generateBasicShape,
  UNIFIED_OUTDOOR: generateOutdoorEquipment,
};

export function getEquipmentGeometrySignature(
  equipment,
  { selected = false, colliding = false, dimmed = false, theme = "dark", viewerTranslucent = true } = {},
) {
  return [
    equipment.shapeTemplateId,
    equipment.customAssetRevision,
    equipment.name,
    equipment.showNameLabel === true,
    JSON.stringify(equipment.dimensions),
    JSON.stringify(equipment.parameters),
    JSON.stringify(equipment.enclosure),
    JSON.stringify(equipment.appearance),
    JSON.stringify(equipment.appearanceSlots),
    JSON.stringify(equipment.userTexture),
    equipment.metadata?.modelComposition === "SCAN" ? "" : JSON.stringify(equipment.metadata?.faceTextures),
    selected,
    colliding,
    dimmed,
    viewerTranslucent,
    theme,
  ].join("|");
}

export function getEquipmentBatchKey(equipment, { theme = "dark", viewerTranslucent = true } = {}) {
  return [
    equipment.shapeTemplateId,
    equipment.customAssetRevision,
    equipment.showNameLabel === true,
    JSON.stringify(equipment.dimensions),
    JSON.stringify(equipment.parameters),
    JSON.stringify(equipment.enclosure),
    JSON.stringify(equipment.appearance),
    JSON.stringify(equipment.appearanceSlots),
    JSON.stringify(equipment.userTexture),
    equipment.metadata?.modelComposition === "SCAN" ? "" : JSON.stringify(equipment.metadata?.faceTextures),
    viewerTranslucent,
    theme,
  ].join("|");
}

export function createEquipmentObject(
  equipment,
  { selected = false, colliding = false, dimmed = false, theme = "dark", viewerTranslucent = true, enableLod = true, exposeParts = false, selectedPartId = null } = {},
) {
  const sceneTheme = SCENE_THEMES[theme];
  const template = UNIFIED_EQUIPMENT_TEMPLATE_MAP[equipment.shapeTemplateId];
  const edgeColor = selected
    ? sceneTheme.selection
    : colliding
      ? sceneTheme.collision
      : sceneTheme.equipmentEdge;
  const generator = CATEGORY_GENERATORS[template?.generatorKey ?? template?.floorCategory ?? template?.category] ?? generateBasicShape;
  const sourceAppearance = viewerTranslucent
    ? equipment.appearance
    : { ...equipment.appearance, opacity: 1 };
  const appearance = dimmed
    ? { ...sourceAppearance, opacity: Math.max(0.08, (sourceAppearance.opacity ?? 1) * 0.5) }
    : sourceAppearance;
  const customAsset = equipment.customAssetId ? getRuntimeCustomAsset(equipment.customAssetId) ?? equipment.customAssetSnapshot ?? template?.customAsset : null;
  const visual = equipment.enclosure?.enabled ? generateEnclosure({ ...equipment, showNameLabel: false }, { edgeColor, sceneTheme }) : customAsset ? createCustomEquipmentGroup(customAsset, {
    exposeParts,
    selectedPartId,
    equipmentId: equipment.id,
    edgeColor,
    selectionColor: sceneTheme.selection,
    scale: {
      x: equipment.dimensions.width / Math.max(0.01, customAsset.bounds.width),
      y: equipment.dimensions.height / Math.max(0.01, customAsset.bounds.height),
      z: equipment.dimensions.depth / Math.max(0.01, customAsset.bounds.depth),
    },
  }) : generator({
    type: equipment.shapeTemplateId,
    profile: template?.profile,
    dimensions: equipment.dimensions,
    parameters: equipment.parameters,
    appearance,
    appearanceSlots: equipment.appearanceSlots,
    label: null,
    edgeColor,
    sceneTheme,
    showEdges: appearance.showEdges || selected || colliding,
  });

  const equipmentGroup = new THREE.Group();
  equipmentGroup.name = equipment.name;
  equipmentGroup.visible = equipment.visible;
  equipmentGroup.userData.equipmentId = equipment.id;
  equipmentGroup.userData.domain = "EQUIPMENT";
  equipmentGroup.userData.geometrySignature = getEquipmentGeometrySignature(
    equipment,
    { selected, colliding, dimmed, theme, viewerTranslucent },
  );
  if (template?.lod && !equipment.enclosure?.enabled && !selected && enableLod) {
    const lod = new THREE.LOD();
    const lowMaterial = new THREE.MeshStandardMaterial({
      color: appearance.color,
      roughness: appearance.roughness ?? 0.6,
      metalness: appearance.metalness ?? 0.1,
      transparent: (appearance.opacity ?? 1) < 1,
      opacity: appearance.opacity ?? 1,
      depthWrite: (appearance.opacity ?? 1) === 1,
    });
    const lowProxy = new THREE.Mesh(
      new THREE.BoxGeometry(equipment.dimensions.width, equipment.dimensions.height, equipment.dimensions.depth),
      lowMaterial,
    );
    lowProxy.position.y = equipment.dimensions.height / 2;
    lowProxy.castShadow = true;
    lowProxy.receiveShadow = true;
    lod.addLevel(visual, 0);
    lod.addLevel(lowProxy, template.lod.mediumDistance);
    equipmentGroup.add(lod);
  } else {
    equipmentGroup.add(visual);
  }
  equipmentGroup.position.set(equipment.position.x, equipment.position.y, equipment.position.z);
  addEquipmentLabel(equipmentGroup, equipment.showNameLabel === true ? equipment.name : null, equipment.enclosure?.height ?? equipment.dimensions.height, edgeColor, sceneTheme);
  equipmentGroup.rotation.set(equipment.rotation.x, equipment.rotation.y, equipment.rotation.z);
  applyUserTextureToObject(equipmentGroup, equipment.userTexture);
  applyEquipmentFaceTextures(equipmentGroup, equipment);
  return equipmentGroup;
}

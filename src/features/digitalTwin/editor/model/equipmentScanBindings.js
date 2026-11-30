import { getEnclosureScanSlot } from "./equipmentEnclosure.js";

const isScan = (binding) => ["OBJ", "PLY", "GLTF", "GLB"].includes(binding.assetType);

export const scanSlotKey = (slot) => slot ? `${slot.kind === "INTERIOR" ? "INTERIOR:" : ""}${slot.side}:${slot.index}` : "WHOLE";

export function equipmentScanBindings(equipment, assets = []) {
  const scans = assets.filter((binding) => binding.equipmentId === equipment?.id && isScan(binding));
  const interiorScans = scans.filter((binding) => binding.scanSlot?.kind === "INTERIOR");
  const bySlot = new Map();
  (interiorScans.length ? interiorScans : scans).forEach((binding) => {
    if (binding.scanSlot && getEnclosureScanSlot(equipment, binding.scanSlot.index, binding.scanSlot.side, binding.scanSlot.kind))
      bySlot.set(scanSlotKey(binding.scanSlot), binding);
  });
  const assigned = [...bySlot.values()];
  return interiorScans.length || assigned.length ? assigned : scans.filter((binding) => !binding.scanSlot).slice(-1);
}

export function scanBindingForDoor(assets, equipmentId, side, index) {
  return scanBindingForSlot(assets, equipmentId, { side, index });
}

export function scanBindingForSlot(assets, equipmentId, slot) {
  return assets.findLast((binding) => binding.equipmentId === equipmentId && isScan(binding)
    && scanSlotKey(binding.scanSlot) === scanSlotKey(slot));
}

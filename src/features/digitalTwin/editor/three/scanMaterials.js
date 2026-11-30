import * as THREE from "three";
import { MTLLoader } from "three/addons/loaders/MTLLoader.js";
import { isMtlTextureKey, parseMtlTexture, scanFilePath } from "../model/scanAssetResources.js";

// Missing local maps are removed before MTLLoader starts any image requests.
// The remaining Kd/Ks/etc. still render, without fetching arbitrary server paths.
export function localMtlText(text, owner, resolveUrl) {
  return text.split(/\r?\n/).map((line) => {
    const match = /^\s*(\S+)\s+(.*)$/.exec(line);
    if (!match || !isMtlTextureKey(match[1])) return line;
    const { reference, options } = parseMtlTexture(match[2]);
    const url = resolveUrl(reference, owner);
    return url ? `${match[1]} ${options ? `${options} ` : ""}${url}` : "";
  }).join("\n");
}

export async function loadScanMaterialCreators(sources) {
  if (sources.materialSources) {
    return sources.materialSources.map(({ file, text }) => new MTLLoader(sources.manager)
      .parse(localMtlText(text, scanFilePath(file), sources.hasUv === false ? () => null : sources.resolveLocalUrl), ""));
  }
  return sources.relatedSource ? [await new MTLLoader(sources.manager).loadAsync(sources.relatedSource)] : [];
}

export function findScanMaterial(creators, name) {
  const exact = creators.findLast((creator) => Object.hasOwn(creator.materialsInfo, name));
  if (exact) return exact.create(name);
  const names = creators.flatMap((creator) => Object.keys(creator.materialsInfo).map((key) => ({ creator, key })));
  return !name && names.length === 1 ? names[0].creator.create(names[0].key) : null;
}

export async function loadScanTexture(source, manager) {
  if (!source) return null;
  const texture = await new THREE.TextureLoader(manager).loadAsync(source);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function trackScanTextureLoading(manager) {
  let loading = false;
  const waiters = new Set();
  manager.onStart = () => { loading = true; };
  manager.onLoad = () => { loading = false; for (const finish of [...waiters]) finish(); };
  return (signal) => new Promise((resolve) => {
    if (!loading || signal?.aborted) { resolve(); return; }
    const finish = () => { waiters.delete(finish); signal?.removeEventListener("abort", finish); resolve(); };
    waiters.add(finish); signal?.addEventListener("abort", finish, { once: true });
  });
}

export async function settleScanTextures(object, signal) {
  const textures = new Set();
  object.traverse((child) => {
    for (const material of (Array.isArray(child.material) ? child.material : [child.material]).filter(Boolean)) {
      Object.values(material).forEach((value) => { if (value?.isTexture) textures.add(value); });
    }
  });
  const failed = new Set();
  await Promise.all([...textures].map((texture) => new Promise((resolve) => {
    const image = texture.image;
    if (!image?.addEventListener || image.complete) { if (!image || image.complete && !image.naturalWidth) failed.add(texture); resolve(); return; }
    const finish = (event) => {
      image.removeEventListener("load", finish); image.removeEventListener("error", finish); signal?.removeEventListener("abort", finish);
      if (event?.type !== "load") failed.add(texture);
      resolve();
    };
    image.addEventListener("load", finish, { once: true }); image.addEventListener("error", finish, { once: true });
    if (signal?.aborted) finish(); else signal?.addEventListener("abort", finish, { once: true });
  })));
  object.traverse((child) => {
    for (const material of (Array.isArray(child.material) ? child.material : [child.material]).filter(Boolean)) {
      for (const [key, value] of Object.entries(material)) if (failed.has(value)) { material[key] = null; material.needsUpdate = true; }
    }
  });
  failed.forEach((texture) => texture.dispose());
  return failed.size;
}

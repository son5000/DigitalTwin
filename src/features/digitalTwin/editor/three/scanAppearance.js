import { normalizeScanAppearance } from "../model/scanAppearance.js";

const states = new WeakMap();
const uniformNames = { brightness: "scanBrightness", shadowLift: "scanShadowLift", contrast: "scanContrast", saturation: "scanSaturation" };
const correction = `
  vec3 scanColor = max(gl_FragColor.rgb, vec3(0.0));
  float scanDarkness = 1.0 - clamp(dot(scanColor, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
  scanColor += vec3(scanShadowLift * scanDarkness * scanDarkness);
  scanColor *= scanBrightness;
  scanColor = (scanColor - 0.5) * scanContrast + 0.5;
  float scanLuminance = dot(scanColor, vec3(0.2126, 0.7152, 0.0722));
  gl_FragColor.rgb = clamp(mix(vec3(scanLuminance), scanColor, scanSaturation), 0.0, 1.0);
`;

function applyMaterial(material, settings) {
  if (!material || material.isShaderMaterial || material.isRawShaderMaterial) return;
  let state = states.get(material);
  if (!state) {
    const uniforms = Object.fromEntries(Object.values(uniformNames).map((name) => [name, { value: 0 }]));
    const beforeCompile = material.onBeforeCompile;
    const programKey = material.customProgramCacheKey();
    material.onBeforeCompile = function (shader, renderer) {
      beforeCompile.call(this, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.fragmentShader = Object.keys(uniforms).map((name) => `uniform float ${name};`).join("\n") + "\n"
        + shader.fragmentShader.replace("#include <colorspace_fragment>", `#include <colorspace_fragment>\n${correction}`);
    };
    material.customProgramCacheKey = () => `${programKey}|scan-appearance-v1`;
    material.needsUpdate = true;
    state = { uniforms, settings };
    states.set(material, state);
  }
  state.settings = settings;
  for (const [key, name] of Object.entries(uniformNames)) state.uniforms[name].value = settings[key];
}

// Keep source colors, textures, geometry, opacity and lighting untouched. Only
// the scan's rendered RGB changes; updates reuse its existing GPU resources.
export function applyScanAppearance(root, source) {
  const settings = normalizeScanAppearance(source);
  root?.traverse((object) => {
    if (object.userData.monitoringOverlay || !object.material) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) applyMaterial(material, settings);
  });
}

// Three.js material.clone() does not copy shader callbacks. Snapshots and floor
// visibility copies must explicitly retain the scan's display correction.
export function copyScanAppearance(source, target) {
  const state = states.get(source);
  if (state) applyMaterial(target, state.settings);
  return target;
}

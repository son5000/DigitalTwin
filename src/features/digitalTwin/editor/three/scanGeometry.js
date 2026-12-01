import { Float32BufferAttribute } from "three";

// PLYLoader preserves double/float64 properties, but WebGL vertex attributes
// cannot use Float64Array. Convert only those attributes; retain integer colors
// (including normalization) and indices without changing the stored source file.
export function prepareScanGeometry(geometry) {
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    if (!(attribute.array instanceof Float64Array)) continue;
    const converted = new Float32BufferAttribute(attribute.array, attribute.itemSize, attribute.normalized);
    converted.name = attribute.name;
    converted.setUsage(attribute.usage);
    geometry.setAttribute(name, converted);
  }
  return geometry;
}

import { readdir } from "node:fs/promises";
import path from "node:path";
import { CAMERA_SAMPLES, SAMPLE_DIRECTORIES, TEXTURE_SAMPLES, isVisionSampleFile, visionCatalogPath } from "../src/features/digitalTwin/editor/model/visionSamples.js";

export async function readVisionSampleCatalog(publicDir, base = "/", directory = CAMERA_SAMPLES) {
  if (!publicDir || !SAMPLE_DIRECTORIES.includes(directory)) return [];
  let entries;
  try { entries = await readdir(path.join(publicDir, directory), { withFileTypes: true }); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
  return entries.filter((entry) => entry.isFile() && isVisionSampleFile(entry.name))
    .map(({ name }) => ({ name, url: `${base}${directory}/${encodeURIComponent(name)}` }))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }) || a.name.localeCompare(b.name, "en"));
}

export default function visionSampleCatalog() {
  let config;
  const read = (directory) => readVisionSampleCatalog(config.publicDir, config.base, directory);
  return {
    name: "vision-sample-catalog",
    async config(options) {
      if (options.publicDir === false) return;
      const root = path.resolve(options.root ?? ".", options.publicDir ?? "public");
      const [cameras, textures] = await Promise.all([CAMERA_SAMPLES, TEXTURE_SAMPLES]
        .map((directory) => readVisionSampleCatalog(root, "/", directory)));
      const names = new Set(cameras.map((item) => item.name));
      const textureOnly = textures.map((item) => item.name).filter((name) => !names.has(name));
      return { define: { "import.meta.env.LEGACY_VISION_TEXTURE_NAMES": JSON.stringify(textureOnly) } };
    },
    configResolved(resolved) { config = resolved; },
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const path = request.url?.split("?")[0];
        const directory = SAMPLE_DIRECTORIES.find((dir) => path === config.base + visionCatalogPath(dir));
        if (!directory) return next();
        response.setHeader("Content-Type", "application/json; charset=utf-8");
        response.setHeader("Cache-Control", "no-store");
        try { response.end(JSON.stringify(await read(directory))); }
        catch { response.statusCode = 500; response.end(JSON.stringify({ error: "샘플 이미지 목록을 읽지 못했습니다." })); }
      });
    },
    async generateBundle() {
      for (const directory of SAMPLE_DIRECTORIES) {
        this.emitFile({ type: "asset", fileName: visionCatalogPath(directory), source: JSON.stringify(await read(directory), null, 2) });
      }
    },
  };
}

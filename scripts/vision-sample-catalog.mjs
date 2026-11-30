import { readdir } from "node:fs/promises";
import path from "node:path";
import { VISION_SAMPLE_CATALOG_PATH, VISION_SAMPLE_FILE_PATTERN } from "../src/features/digitalTwin/editor/model/visionSamples.js";

export async function readVisionSampleCatalog(publicDir, base = "/") {
  if (!publicDir) return [];
  let entries;
  try { entries = await readdir(path.join(publicDir, "samples"), { withFileTypes: true }); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
  return entries.filter((entry) => entry.isFile() && VISION_SAMPLE_FILE_PATTERN.test(entry.name))
    .map(({ name }) => ({ name, url: `${base}samples/${encodeURIComponent(name)}` }))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }) || a.name.localeCompare(b.name, "en"));
}

export default function visionSampleCatalog() {
  let config;
  const read = () => readVisionSampleCatalog(config.publicDir, config.base);
  return {
    name: "vision-sample-catalog",
    configResolved(resolved) { config = resolved; },
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        if (request.url?.split("?")[0] !== `${config.base}${VISION_SAMPLE_CATALOG_PATH}`) return next();
        response.setHeader("Content-Type", "application/json; charset=utf-8");
        response.setHeader("Cache-Control", "no-store");
        try { response.end(JSON.stringify(await read())); }
        catch { response.statusCode = 500; response.end(JSON.stringify({ error: "샘플 이미지 목록을 읽지 못했습니다." })); }
      });
    },
    async generateBundle() {
      this.emitFile({ type: "asset", fileName: VISION_SAMPLE_CATALOG_PATH, source: JSON.stringify(await read(), null, 2) });
    },
  };
}

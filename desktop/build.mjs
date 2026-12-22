import { copyFile, mkdir, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { build } from "vite";

const desktop = import.meta.dirname;
const root = path.dirname(desktop);
const outDir = path.join(desktop, "dist/web");
const font = path.join(desktop, "node_modules/pretendard/dist");

// Keep the website's production settings and output independent of this installer.
await build({
  root,
  mode: "desktop",
  envFile: false,
  build: { outDir, emptyOutDir: true },
  define: {
    "import.meta.env.VITE_PROJECT_API_BASE": "globalThis.checkDConfig.VITE_PROJECT_API_BASE",
    "import.meta.env.VITE_MONITORING_API_BASE": "globalThis.checkDConfig.VITE_MONITORING_API_BASE",
  },
  plugins: [{
    name: "checkd-offline",
    enforce: "pre",
    transform(code, id) {
      if (!id.endsWith("/src/index.css")) return;
      return code.replace(/@import url\("https:\/\/cdn\.jsdelivr\.net\/[^"]+pretendard\.min\.css"\);/,
        '@font-face{font-family:"Pretendard";font-weight:100 900;font-display:swap;src:url("/desktop/node_modules/pretendard/dist/web/variable/woff2/PretendardVariable.woff2") format("woff2")}');
    },
    transformIndexHtml() {
      return [{ tag: "script", attrs: { src: "/checkd-config.js" }, injectTo: "head-prepend" }];
    },
  }],
});
await mkdir(path.join(outDir, "fonts"), { recursive: true });
await copyFile(path.join(font, "LICENSE.txt"), path.join(outDir, "fonts/LICENSE.txt"));

const assets = path.join(outDir, "assets");
const files = (await readdir(assets)).filter((name) => /\.(css|js)$/.test(name));
const output = (await Promise.all(files.map((name) => readFile(path.join(assets, name), "utf8")))).join("\n");
if (/cdn\.jsdelivr\.net|https:\/\/checklab\.co\.kr\/api|\/desktop\/node_modules\//.test(output)
    || !output.includes("PretendardVariable-")
    || !output.includes("checkDConfig.VITE_PROJECT_API_BASE") || !output.includes("checkDConfig.VITE_MONITORING_API_BASE")) {
  throw new Error("오프라인 글꼴과 현장 서버 주소 설정을 확인하세요.");
}

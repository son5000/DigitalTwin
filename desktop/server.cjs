const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { pipeline } = require("node:stream");

const types = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".svg": "image/svg+xml",
  ".webp": "image/webp", ".csv": "text/csv", ".obj": "model/obj", ".mtl": "model/mtl",
  ".wasm": "application/wasm", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json",
};
const defaults = {
  VITE_PROJECT_API_BASE: "http://127.0.0.1:18446/api/v1",
  VITE_MONITORING_API_BASE: "http://127.0.0.1:18446/api/fe/v1",
};

function normalizeConfig(data) {
  const config = { ...defaults };
  for (const key of Object.keys(config)) {
    const value = data[key]?.trim();
    if (!value) continue;
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error(key + "에 계정 정보와 쿼리가 없는 HTTP 또는 HTTPS 주소를 입력하세요.");
    }
    config[key] = url.href.replace(/\/+$/, "");
  }
  return config;
}

function loadConfig(file) {
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(defaults, null, 2), { flag: "wx" });
  return normalizeConfig(JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")));
}

function saveConfig(file, data) {
  const config = normalizeConfig(data);
  fs.writeFileSync(file + ".tmp", JSON.stringify(config, null, 2));
  fs.renameSync(file + ".tmp", file);
  return config;
}

function startServer(root, config, port = 43180) {
  // Only serve files indexed at startup. No user-supplied path is passed to the filesystem.
  const files = new Map();
  for (const entry of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    files.set("/" + path.relative(root, file).split(path.sep).join("/"), file);
  }
  if (!files.has("/index.html")) throw new Error("앱 파일이 없습니다. checkD를 다시 설치하세요.");
  const server = http.createServer((req, res) => {
    const fail = (status) => res.writeHead(status).end();
    if (req.headers.host !== "127.0.0.1:" + server.address().port) return fail(403);
    if (req.method !== "GET" && req.method !== "HEAD") return fail(405);
    let pathname;
    try { pathname = decodeURIComponent(req.url.split("?")[0]); }
    catch { return fail(400); }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    if (pathname === "/checkd-config.js") {
      res.setHeader("Content-Type", types[".js"]);
      return res.end("globalThis.checkDConfig = Object.freeze(" + JSON.stringify(config) + ");");
    }
    const route = /^\/(?:$|(?:projects|viewer|editor|custom)(?:\/|$))/.test(pathname);
    const file = files.get(pathname) ?? (route && files.get("/index.html"));
    if (!file) return fail(404);
    fs.stat(file, (error, info) => {
      if (error) return fail(404);
      res.setHeader("Content-Type", types[path.extname(file).toLowerCase()] ?? "application/octet-stream");
      res.setHeader("Content-Length", info.size);
      if (req.method === "HEAD") return res.end();
      pipeline(fs.createReadStream(file), res, () => {});
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      resolve({ server, origin: "http://127.0.0.1:" + server.address().port });
    });
  });
}

module.exports = { loadConfig, normalizeConfig, saveConfig, startServer };

import test from "node:test";
import assert from "node:assert/strict";
import { createDesktopServerConfig, readDesktopServerAddress } from "../src/features/portal/projects/desktopServerAddress.js";

test("desktop address builds both API bases from one IP and port", () => {
  const config = createDesktopServerConfig({ ip: "192.168.0.10", port: "5000" });
  assert.deepEqual(config, {
    VITE_PROJECT_API_BASE: "http://192.168.0.10:5000/api/v1",
    VITE_MONITORING_API_BASE: "http://192.168.0.10:5000/api/fe/v1",
  });
  assert.deepEqual(readDesktopServerAddress(config), { ip: "192.168.0.10", port: "5000", protocol: "http:" });
});

test("desktop address validates ranges and supports offline mode", () => {
  assert.throws(() => createDesktopServerConfig({ ip: "256.0.0.1", port: "5000" }));
  assert.throws(() => createDesktopServerConfig({ ip: "127.0.0.1", port: "65536" }));
  assert.throws(() => createDesktopServerConfig({ ip: "127.0.0.1", port: "" }));
  assert.equal(createDesktopServerConfig({ ip: "", port: "" }).VITE_PROJECT_API_BASE, "");
  assert.equal(createDesktopServerConfig({ ip: "000.000.0.00", port: "5000" }).VITE_PROJECT_API_BASE, "http://0.0.0.0:5000/api/v1");
});

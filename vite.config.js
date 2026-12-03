import { fileURLToPath, URL } from "node:url";
import process from "node:process";

import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import visionSampleCatalog from "./scripts/vision-sample-catalog.mjs";

export default defineConfig(({ command, mode }) => {
  if (command === "build" && process.env.VERCEL_ENV === "production") {
    const env = loadEnv(mode, process.cwd(), "VITE_");
    for (const key of ["VITE_PROJECT_API_BASE", "VITE_MONITORING_API_BASE"]) {
      if (!env[key]?.trim()) throw new Error(`[build] ${key} is empty. Check Vercel Production environment variables.`);
    }
  }
  return {
    plugins: [react(), visionSampleCatalog()],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    server: {
      port: 3000,
      },
  };
});

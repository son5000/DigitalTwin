import { fileURLToPath, URL } from "node:url";

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import visionSampleCatalog from "./scripts/vision-sample-catalog.mjs";

export default defineConfig({
  plugins: [react(), visionSampleCatalog()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    port: 3000,
  },
});

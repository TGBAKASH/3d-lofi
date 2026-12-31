import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { optimizeModels } from "../../tools/optimize-models.mjs";

const port = Number(process.env.CITADEL_API_PORT ?? 8788);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid CITADEL_API_PORT");

export default defineConfig({
  plugins: [react(), optimizeModels()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": `http://127.0.0.1:${port}`,
    },
  },
  build: { target: "es2022", chunkSizeWarningLimit: 1800 },
});

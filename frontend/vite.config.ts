import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const FASTAPI_TARGET = process.env.VITE_FASTAPI_TARGET || "http://localhost:8000";

export default defineConfig({
  plugins: [react()],
  root: ".",
  server: {
    port: 5173,
    proxy: {
      // Local CAMEO Node/TS demo engine
      "/api": {
        target: "http://localhost:3001",
        changeOrigin: true,
      },
      // Direct OAuth routes at root (/auth/instagram/start, /auth/instagram/callback, /auth/logout)
      // so the backend's `path="/auth/instagram"` state cookie matches the documented callback URI.
      "/auth": {
        target: FASTAPI_TARGET,
        changeOrigin: true,
      },
      // Real `chantalzhang/cameo` Python FastAPI backend proxied under /fastapi/* for JSON APIs
      "/fastapi": {
        target: FASTAPI_TARGET,
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/fastapi/, ""),
      },
    },
  },
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
  },
});

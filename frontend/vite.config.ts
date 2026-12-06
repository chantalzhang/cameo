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
      // Direct OAuth routes so Instagram state cookie path (/auth/instagram) matches natively
      "/auth/instagram": {
        target: FASTAPI_TARGET,
        changeOrigin: true,
      },
      // Real `chantalzhang/cameo` Python FastAPI backend proxied under /fastapi/*
      // Rewrites Set-Cookie path so /auth/instagram state cookie is sent on /fastapi/auth/instagram/callback
      "/fastapi": {
        target: FASTAPI_TARGET,
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/fastapi/, ""),
        cookiePathRewrite: {
          "/auth/instagram": "/fastapi/auth/instagram",
        },
      },
    },
  },
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
  },
});

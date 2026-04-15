import { defineConfig } from "vite";
import solid from "vite-plugin-solid";

// The dev server proxies to the Go backend so the frontend can call /api
// and /ws without worrying about CORS in development.
export default defineConfig({
  plugins: [solid()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://localhost:8787",
        changeOrigin: true,
        ws: true,
      },
    },
  },
  build: {
    target: "es2020",
    // Single-binary deployment: the Go server can serve dist/ directly.
    outDir: "dist",
    assetsInlineLimit: 2048,
  },
});

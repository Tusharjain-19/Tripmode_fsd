import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [tailwindcss(), react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    dedupe: ["react", "react-dom", "react-router-dom"],
  },
  optimizeDeps: {
    include: [
      "react",
      "react-dom",
      "react/jsx-runtime",
      "react-router-dom",
      "zustand",
      "socket.io-client",
      "qrcode",
      "qrcode.react",
      "jsqr",
      "three",
      "three/examples/jsm/loaders/GLTFLoader.js",
      "three/examples/jsm/utils/SkeletonUtils.js",
      "maplibre-gl",
      "osrm-text-instructions",
      "@turf/along",
      "@turf/bbox",
      "@turf/helpers",
      "@turf/length",
      "@turf/nearest-point-on-line",
    ],
  },
  server: {
    host: "::",
    port: 5173,
    strictPort: true,
    allowedHosts: [".trycloudflare.com"],
    watch: {
      ignored: ["**/server/**", "**/.vapid-keys.local.json", "**/dist/**"],
    },
    proxy: {
      "/api": {
        target: "http://localhost:5000",
        changeOrigin: true,
      },
      "/socket.io": {
        target: "http://localhost:5000",
        changeOrigin: true,
        ws: true,
      },
    },
  },
  build: {
    target: "es2022",
    cssMinify: true,
    reportCompressedSize: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("maplibre-gl")) return "maplibre";
          if (id.includes("/three/") || id.includes("\\three\\")) return "three";
          if (id.includes("@turf/")) return "geo-turf";
          if (
            id.includes("/react/") ||
            id.includes("\\react\\") ||
            id.includes("react-dom") ||
            id.includes("react-router") ||
            id.includes("zustand")
          ) {
            return "react-vendor";
          }
          return undefined;
        },
      },
    },
  },
});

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
      "qrcode.react",
      "three",
      "three/examples/jsm/loaders/GLTFLoader.js",
      "three/examples/jsm/utils/SkeletonUtils.js",
      "maplibre-gl",
      "osrm-text-instructions",
    ],
  },
  server: {
    host: "::",
    port: 5173,
    strictPort: true,
    allowedHosts: [".trycloudflare.com"],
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
    chunkSizeWarningLimit: 1200,
  },
});

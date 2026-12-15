import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/** Strip 31 unused non-English OSRM translation packs (~850 KB) during production builds. */
function osrmEnglishOnlyPlugin(): Plugin {
  return {
    name: "osrm-english-only",
    enforce: "pre",
    apply: "build",
    load(id) {
      if (!id.replace(/\\/g, "/").endsWith("/node_modules/osrm-text-instructions/languages.js")) {
        return null;
      }
      const enPath = path
        .resolve(__dirname, "node_modules/osrm-text-instructions/languages/translations/en.json")
        .replace(/\\/g, "/");
      const abbrPath = path
        .resolve(__dirname, "node_modules/osrm-text-instructions/languages/abbreviations/en.json")
        .replace(/\\/g, "/");
      return [
        `const en = require(${JSON.stringify(enPath)});`,
        `const enAbbr = require(${JSON.stringify(abbrPath)});`,
        `module.exports = { supportedCodes: ["en"], instructions: { en }, grammars: {}, abbreviations: { en: enAbbr } };`,
      ].join("\n");
    },
  };
}

export default defineConfig({
  plugins: [tailwindcss(), react(), osrmEnglishOnlyPlugin()],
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
      "lucide-react",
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
          if (id.includes("lucide-react")) return "icons";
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

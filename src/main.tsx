import "@fontsource/roboto/400.css";
import "@fontsource/roboto/500.css";
import "@fontsource/roboto/700.css";
import "@fontsource/roboto-mono/400.css";
import "@fontsource/roboto-mono/500.css";
import "@fontsource/roboto-mono/600.css";
import "material-symbols/rounded.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router-dom";
import "./styles.css";
import { pruneCacheStorage } from "./lib/cache";
import { initNativeApp } from "./lib/native";
import { registerNotificationWorker } from "./lib/notifications";
import { createAppRouter } from "./router";

pruneCacheStorage();
const router = createAppRouter();
initNativeApp((route) => {
  void router.navigate(route);
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);

// Warm up Service Worker cache & active OpenFreeMap style JSON during idle time (both web & Android WebView)
if (typeof window !== "undefined") {
  const warmup = () => {
    void registerNotificationWorker();
    const conn = (navigator as unknown as { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData || document.hidden) return;
    const isDark = document.documentElement.classList.contains("dark");
    const styleUrl = isDark
      ? "https://tiles.openfreemap.org/styles/dark"
      : "https://tiles.openfreemap.org/styles/liberty";
    void fetch(styleUrl, { mode: "cors", credentials: "omit" }).catch(() => undefined);
  };
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void) => number })
    .requestIdleCallback;
  if (typeof ric === "function") {
    ric(warmup);
  } else {
    window.setTimeout(warmup, 1500);
  }
}

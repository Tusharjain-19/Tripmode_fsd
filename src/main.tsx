import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router-dom";
import "./styles.css";
import { pruneCacheStorage } from "./lib/cache";
import { initNativeApp } from "./lib/native";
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

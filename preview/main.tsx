import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ToastHost } from "./host.js";
import { SCENES } from "./showcase.js";

const hash = window.location.hash.replace("#", "") || "popover";
const Scene = SCENES[hash] ?? SCENES.popover;

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Scene />
      <ToastHost />
    </StrictMode>,
  );
}

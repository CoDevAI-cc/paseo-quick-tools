import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ToastHost } from "./host.js";
import { SCENES } from "./showcase.js";

const SCENE_TABS: readonly { id: string; label: string }[] = [
  { id: "popover", label: "Popover" },
  { id: "skills", label: "Skills" },
  { id: "agents", label: "Agents Hub" },
  { id: "manager", label: "Manager" },
  { id: "settings", label: "Settings" },
];

function getSceneId() {
  const hash = window.location.hash.replace(/^#/, "");
  return hash in SCENES ? hash : "popover";
}

function PreviewShell() {
  const [sceneId, setSceneId] = useState(getSceneId);
  const showChrome = new URLSearchParams(window.location.search).get("chrome") !== "0";

  useEffect(() => {
    const onHashChange = () => setSceneId(getSceneId());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const Scene = SCENES[sceneId] ?? SCENES.popover;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100vh",
        background: "#0f1115",
      }}
    >
      {showChrome ? (
        <nav
          aria-label="Preview scenes"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            padding: "8px 16px",
            background: "#0b0d11",
            borderBottom: "1px solid #22252d",
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: "#e6e9ef" }}>Quick Tools</span>
            <span
              style={{
                fontSize: 10,
                fontWeight: 600,
                padding: "2px 6px",
                borderRadius: 999,
                background: "rgba(108,158,248,.14)",
                border: "1px solid rgba(108,158,248,.35)",
                color: "#8fb0fa",
              }}
            >
              Interactive Preview
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            {SCENE_TABS.map((tab) => {
              const active = sceneId === tab.id;
              return (
                <a
                  key={tab.id}
                  href={`#${tab.id}`}
                  onClick={() => setSceneId(tab.id)}
                  style={{
                    fontSize: 12,
                    fontWeight: active ? 600 : 500,
                    textDecoration: "none",
                    padding: "4px 10px",
                    borderRadius: 6,
                    color: active ? "#e6e9ef" : "#8a91a0",
                    background: active ? "#1e2128" : "transparent",
                    border: active ? "1px solid #3b5dd8" : "1px solid transparent",
                  }}
                >
                  {tab.label}
                </a>
              );
            })}
          </div>
        </nav>
      ) : null}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <Scene />
      </div>
      <ToastHost />
    </div>
  );
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <PreviewShell />
    </StrictMode>,
  );
}

#!/usr/bin/env node
/**
 * Regenerate assets/screenshots/*.png from the fictional preview harness:
 * builds the preview bundle with rolldown, serves `preview/` over a local
 * static server, and captures each hash-routed scene with headless Chrome.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const previewDir = path.join(rootDir, "preview");
const outDir = path.join(rootDir, "assets", "screenshots");
const port = 5189;
const baseUrl = `http://127.0.0.1:${port}`;
const WIDTH = 1200;
const HEIGHT = 760;

const SHOTS = [
  { view: "popover", file: "composer-popover.png", width: WIDTH, height: HEIGHT },
  { view: "agents", file: "agents-hub.png", width: WIDTH, height: HEIGHT },
  { view: "manager", file: "quick-prompts-manager.png", width: WIDTH, height: HEIGHT },
  { view: "settings", file: "plugin-settings.png", width: WIDTH, height: 900 },
];

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
};

function resolveChromeBin() {
  const candidates = [
    process.env.CHROME_BIN,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    "Headless Chrome not found. Set CHROME_BIN to the Chrome/Chromium executable path.",
  );
}

function buildPreviewBundle() {
  execFileSync(process.execPath, [path.join(previewDir, "build.mjs")], {
    cwd: rootDir,
    stdio: "inherit",
  });
}

function startStaticServer() {
  const server = createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url ?? "/", baseUrl).pathname);
    const relative = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
    const filePath = path.resolve(previewDir, relative);
    if (!filePath.startsWith(previewDir) || !existsSync(filePath) || !statSync(filePath).isFile()) {
      console.warn(`[preview-server] 404 ${req.url}`);
      res.writeHead(404).end("not found");
      return;
    }
    res.writeHead(200, {
      "content-type": MIME_TYPES[path.extname(filePath)] ?? "application/octet-stream",
    });
    res.end(readFileSync(filePath));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

function waitForServer(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  return (async function poll() {
    while (Date.now() < deadline) {
      try {
        const res = await fetch(url);
        if (res.ok) return;
      } catch {
        // keep polling until ready
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`Preview server did not start at ${url} within ${timeoutMs}ms`);
  })();
}

// Async spawn: keeps the Node event loop free so the in-process static server
// can serve requests while Chrome renders (execFileSync would block it).
function captureShot(chromeBin, shot, index) {
  const outPath = path.join(outDir, shot.file);
  // A dedicated profile per shot avoids Chrome's singleton/profile-lock
  // interference across rapid sequential launches.
  const profileDir = path.join(rootDir, "dist", `chrome-profile-${index}`);
  return new Promise((resolve, reject) => {
    const child = spawn(
      chromeBin,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        `--user-data-dir=${profileDir}`,
        "--hide-scrollbars",
        "--force-device-scale-factor=2",
        `--window-size=${shot.width},${shot.height}`,
        "--timeout=12000",
        `--screenshot=${outPath}`,
        `${baseUrl}/index.html?chrome=0#${shot.view}`,
      ],
      { cwd: rootDir, stdio: ["ignore", "ignore", "inherit"] },
    );
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code !== 0) {
        reject(new Error(`Chrome exited with code=${code} signal=${signal} for ${shot.file}`));
        return;
      }
      if (!existsSync(outPath)) {
        reject(new Error(`Chrome did not write ${shot.file}`));
        return;
      }
      const bytes = statSync(outPath).size;
      if (bytes < 10240) {
        reject(
          new Error(`Captured ${shot.file} looks too small (${bytes} bytes); render likely failed`),
        );
        return;
      }
      console.log(`Captured ${shot.file} (${shot.width}x${shot.height}@2x, ${bytes} bytes)`);
      resolve();
    });
  });
}

async function main() {
  const chromeBin = resolveChromeBin();
  buildPreviewBundle();
  mkdirSync(outDir, { recursive: true });

  const server = await startStaticServer();
  try {
    await waitForServer(`${baseUrl}/index.html`);
    for (const [index, shot] of SHOTS.entries()) {
      await captureShot(chromeBin, shot, index);
    }
  } finally {
    server.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});

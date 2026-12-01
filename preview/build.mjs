import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

const require = createRequire(import.meta.url);
const previewDir = path.dirname(fileURLToPath(import.meta.url));
const hostMock = path.join(previewDir, "host.tsx");
const reactNativeWebEntry = require.resolve("react-native-web");

const bundle = await rolldown({
  input: path.join(previewDir, "main.tsx"),
  jsx: "react-jsx",
  define: {
    "process.env.NODE_ENV": '"production"',
  },
  plugins: [
    {
      name: "preview-host-mock",
      resolveId(source) {
        if (/^@getpaseo\/plugin\/client(\/.*)?$/.test(source)) return hostMock;
        if (source === "react-native") return reactNativeWebEntry;
        return null;
      },
    },
  ],
});

const { output } = await bundle.generate({ format: "iife", entryFileNames: "bundle.js" });
fs.mkdirSync(path.join(previewDir, "dist"), { recursive: true });
fs.writeFileSync(path.join(previewDir, "dist", "bundle.js"), output[0].code);
console.log(`Bundled preview/dist/bundle.js (${output[0].code.length} bytes)`);

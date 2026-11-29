import { defineConfig, type Plugin } from "vite";
import preact from "@preact/preset-vite";
import { readFileSync } from "node:fs";
import { generateIcons } from "./scripts/icons.ts";

/** Keeps src/icons.gen.ts up to date with the icons the code names (see scripts/icons.ts). */
function icons(): Plugin {
  const root = import.meta.dirname;
  return {
    name: "material-symbols",
    buildStart: () => generateIcons(root),
    handleHotUpdate: ({ file }) => {
      if (/\/src\/.*\.tsx?$/.test(file) && !file.endsWith("icons.gen.ts")) generateIcons(root);
    },
  };
}

export default defineConfig({
  // Relative, so the build works from any folder it's served from (GitHub Pages, a subpath).
  base: "./",
  plugins: [icons(), preact()],
  define: { __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync("package.json", "utf8")).version) },
  build: { chunkSizeWarningLimit: 1500 },
});

import { defineConfig } from "vite";
import type { Plugin } from "vite";
import solid from "@solidjs/vite-plugin";

/**
 * Browser code lives in src/ui/ and src/features/<name>/ui/. It may `import type` from server files (types are
 * erased), but never code: that would ship server logic to the browser. This turns the mistake into an error.
 */
const noServerCode: Plugin = {
  name: "no-server-code",
  enforce: "pre",
  async resolveId(id, importer) {
    if (!importer || !id.startsWith(".")) return;
    const file = (await this.resolve(id, importer, { skipSelf: true }))?.id.split("?")[0] ?? "";
    if (/\/src\//.test(file) && !/\/src\/(ui|features\/[^/]+\/ui)\//.test(file)) {
      this.error(`Browser code cannot import server code: ${importer} imports ${file}. Use \`import type\`.`);
    }
  },
};

export default defineConfig({
  plugins: [noServerCode, solid()],
  build: { outDir: "dist", sourcemap: false, target: "es2023", cssCodeSplit: false },
});

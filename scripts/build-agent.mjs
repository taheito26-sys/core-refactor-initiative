import { build } from "vite";
import { resolve } from "node:path";
await build({
  configFile: false,
  resolve: { alias: { "@": resolve("src") } },
  build: {
    ssr: "server/raseed/handler.ts",
    target: "node22",
    outDir: "server/agent-build",
    rollupOptions: { output: { entryFileNames: "handler.mjs" } },
  },
});

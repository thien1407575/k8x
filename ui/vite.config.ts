import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

// Tauri expects a fixed dev port (devUrl in tauri.conf.json).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  resolve: {
    alias: {
      // CS-13 13-5: monaco-editor 0.57's exports map ("./*.js" -> "./esm/vs/*.js")
      // no longer resolves the legacy deep import used by monaco-worker-manager
      // (pulled in by monaco-yaml's yaml.worker). Point it at the real file;
      // no dependency change (Q1 pins stay exact).
      "monaco-editor/esm/vs/editor/editor.worker.js": fileURLToPath(
        new URL("./node_modules/monaco-editor/esm/vs/editor/editor.worker.js", import.meta.url),
      ),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    target: "es2022",
    outDir: "dist",
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./src/test-setup.ts"],
    // cs-ui-q1: index.css.test.ts imports `src/index.css?raw` (raw text, not
    // compiled by Tailwind); without this include Vitest stubs it to "".
    // Other CSS stays stubbed.
    css: { include: [/[\\/]src[\\/]index\.css(\?|$)/] },
  },
});

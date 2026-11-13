import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Tauri expects a fixed dev port (devUrl in tauri.conf.json).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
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

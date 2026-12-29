import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * Two kinds of page come out of one build:
 * the landing pages (plain HTML, no framework) and the app under /app (a React single-page app).
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": resolve(__dirname, "src") } },
  worker: { format: "es" },
  build: {
    target: "es2022",
    rollupOptions: {
      input: {
        home: resolve(__dirname, "index.html"),
        homeEn: resolve(__dirname, "en/index.html"),
        privacy: resolve(__dirname, "gizlilik/index.html"),
        privacyEn: resolve(__dirname, "en/privacy/index.html"),
        app: resolve(__dirname, "app/index.html"),
      },
    },
  },
});

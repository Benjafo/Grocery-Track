import basicSsl from "@vitejs/plugin-basic-ssl";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { serviceWorker } from "./pwa/plugin.ts";

// Browsers only allow camera access on HTTPS (or localhost), so the dev server
// serves a self-signed certificate. Set DEV_HTTPS=0 to turn that off.
const https = process.env.DEV_HTTPS !== "0";

export default defineConfig({
  // The service worker is written into a build only; see pwa/sw.js.
  plugins: [react(), ...(https ? [basicSsl()] : []), serviceWorker()],
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: process.env.API_PROXY_TARGET ?? "http://localhost:3000",
        // Keep the browser's Host header: the API compares it with the Origin header
        // to refuse cross-site requests, and uses it for links in development emails.
        changeOrigin: false,
      },
    },
    // File-change events do not always cross the Docker bind mount; Compose turns polling on.
    watch: process.env.VITE_USE_POLLING ? { usePolling: true, interval: 300 } : undefined,
  },
  test: {
    environment: "node",
  },
});

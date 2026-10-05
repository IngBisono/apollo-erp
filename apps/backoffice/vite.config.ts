import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { labPlugin } from "./lab/plugin.ts";

const backend = process.env.APOLLO_LAB_BACKEND_URL;
if (backend && !/^http:\/\/127\.0\.0\.1:\d+$/.test(backend)) {
  throw new Error("El backend del laboratorio debe estar en loopback.");
}
const proxy = backend ? { "/api/": { target: backend, changeOrigin: true } } : undefined;

export default defineConfig({
  plugins: [react(), ...(backend ? [] : [labPlugin()])],
  build: { license: { fileName: "licenses/dependencies.md" } },
  server: { host: "127.0.0.1", port: 4173, strictPort: true, cors: false, proxy },
  preview: { host: "127.0.0.1", port: 4173, strictPort: true, cors: false, proxy },
});

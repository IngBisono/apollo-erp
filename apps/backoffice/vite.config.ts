import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { labPlugin } from "./lab/plugin.ts";

export default defineConfig({
  plugins: [react(), labPlugin()],
  build: { license: { fileName: "licenses/dependencies.md" } },
  server: { host: "127.0.0.1", port: 4173, strictPort: true, cors: false },
  preview: { host: "127.0.0.1", port: 4173, strictPort: true, cors: false },
});

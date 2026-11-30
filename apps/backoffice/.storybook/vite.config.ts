import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The component catalog has no API proxy or synthetic business backend.
export default defineConfig({
  plugins: [react()],
  server: { host: "127.0.0.1", cors: false },
  build: { license: { fileName: "licenses/dependencies.md" } },
});

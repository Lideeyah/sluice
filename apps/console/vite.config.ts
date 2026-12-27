import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  build: { target: "es2023", chunkSizeWarningLimit: 1_500 },
  server: {
    port: 4781,
    fs: { allow: ["../.."] },
    proxy: { "/api": "http://127.0.0.1:4780", "/downloads": "http://127.0.0.1:4780" },
  },
});

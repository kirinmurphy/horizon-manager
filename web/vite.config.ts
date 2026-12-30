import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const service = `http://127.0.0.1:${process.env.HORIZON_V1_PORT ?? "8790"}`;

export default defineConfig({
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true },
  server: {
    host: "127.0.0.1",
    proxy: {
      "/api": {
        target: service,
        changeOrigin: true,
        // The service accepts writes only from its own origin, so the dev
        // server presents itself as that origin.
        headers: { origin: service },
      },
    },
  },
  test: { include: ["src/**/*.test.ts"] },
});

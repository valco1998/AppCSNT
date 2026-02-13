import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // ✅ רק REST API (אם אתה משתמש ב-/api מהלקוח)
      "/api": {
        target: "http://127.0.0.1:5055",
        changeOrigin: true,
        secure: false,
      },
    },
  },
});

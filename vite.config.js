import { defineConfig } from "vite";

export default defineConfig({
  base: process.env.VITE_BASE_PATH || "/",
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("/node_modules/@firebase/firestore/")) return "firebase-firestore";
          if (id.includes("/node_modules/@firebase/auth/")) return "firebase-auth";
          if (
            id.includes("/node_modules/@firebase/app/") ||
            id.includes("/node_modules/@firebase/util/")
          ) return "firebase-core";
        }
      }
    }
  }
});

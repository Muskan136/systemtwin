import { defineConfig } from "vite";
import { resolve } from "node:path";
export default defineConfig({
  root: "frontend",
  base: "/experience/",
  build: {
    outDir: "../systemtwin/static/experience",
    emptyOutDir: true,
    target: "es2022",
    rollupOptions: {
      input: {
        home: resolve(__dirname, "frontend/index.html"),
        workspaceScene: resolve(__dirname, "frontend/src/workspace-loader.ts")
      },
      output: {
        entryFileNames: chunk => chunk.name === "workspaceScene" ? "workspace-scene.js" : "assets/[name]-[hash].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
        manualChunks: {
          three: ["three"],
          react: ["react","react-dom","react-dom/client"],
          motion: ["framer-motion","gsap","gsap/ScrollTrigger","lenis"]
        }
      }
    }
  },
  server: { proxy: { "/api": "http://127.0.0.1:8000", "/fonts": "http://127.0.0.1:8000", "/workspace": "http://127.0.0.1:8000" } }
});

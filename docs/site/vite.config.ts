import path from "node:path"
import { fileURLToPath } from "node:url"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

const here = path.dirname(fileURLToPath(import.meta.url))

// The built site is served by the scoring service (scoring-service/app/site/router.py)
// at https://constellate-scoring.fly.dev/ , so it builds straight into that service's static folder.
export default defineConfig({
  base: "/",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": path.resolve(here, "src") },
  },
  build: {
    outDir: path.resolve(here, "../../scoring-service/app/static/site"),
    emptyOutDir: true,
    // Keep hashed bundles under /assets/; the service mounts exactly that path.
    assetsDir: "assets",
  },
})

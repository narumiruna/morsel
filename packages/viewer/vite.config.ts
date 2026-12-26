import react from "@vitejs/plugin-react"
import { defineConfig } from "vitest/config"

const contentSecurityPolicy =
  "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; frame-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' https: data:; connect-src 'self' https://api.github.com"

const apiProxy = {
  "/v1": "http://127.0.0.1:12647",
  "/mcp": { target: "http://127.0.0.1:12647", changeOrigin: false },
  "^/oauth/(authorize|token|register|revoke)(?:\\?.*)?$": {
    target: "http://127.0.0.1:12647",
    changeOrigin: false,
  },
  "^/\\.well-known/(oauth-authorization-server|oauth-protected-resource/mcp)(?:\\?.*)?$": {
    target: "http://127.0.0.1:12647",
    changeOrigin: false,
  },
}

export default defineConfig({
  build: {
    // The viewer's font-src 'self' policy excludes inline KaTeX fonts.
    assetsInlineLimit: (path) => (/\.(woff2?|ttf)$/.test(path) ? false : undefined),
  },
  plugins: [
    react(),
    {
      name: "preview-frame-policy",
      configurePreviewServer(server) {
        server.middlewares.use((req, res, next) => {
          const frame = req.url?.split("?")[0] === "/html-frame.html"
          res.setHeader(
            "Content-Security-Policy",
            frame ? "frame-ancestors 'self'" : contentSecurityPolicy,
          )
          if (frame) res.setHeader("X-Frame-Options", "SAMEORIGIN")
          next()
        })
      },
    },
  ],
  server: {
    proxy: apiProxy,
  },
  preview: {
    headers: {
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
    proxy: apiProxy,
  },
  test: {
    name: "viewer",
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    css: true,
    clearMocks: true,
    exclude: ["e2e/**", "e2e-auth/**", "node_modules/**", "dist/**"],
  },
})

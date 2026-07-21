import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Dev server proxies /v1 (including the SSE stream) to the local API so the
// browser always talks to a single origin, matching production.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    // Bind all interfaces only inside Docker Compose (API_PROXY_TARGET is
    // set only there — see below), where the host reaches this container
    // solely via its mapped port, never true loopback. Local `pnpm dev`
    // stays localhost-only: browser security (crypto.subtle, needed for the
    // Microsoft/PKCE login flow) is disabled on any non-localhost origin
    // without HTTPS, so exposing this on the LAN wouldn't be usable anyway.
    host: process.env.API_PROXY_TARGET ? true : undefined,
    proxy: {
      '/v1': {
        // API_PROXY_TARGET lets docker-compose point this at the separate
        // `api` container (its own localhost is unrelated to this one's);
        // local dev falls back to localhost:8787 (8080 is Windows-excluded
        // on some machines, hence the API defaulting to 8787 there too).
        target: process.env.API_PROXY_TARGET ?? `http://localhost:${process.env.API_PORT ?? 8787}`,
        changeOrigin: false,
        // SSE needs buffering disabled; http-proxy streams responses by
        // default, so no special flag beyond keeping the connection open.
        ws: false,
      },
    },
  },
});

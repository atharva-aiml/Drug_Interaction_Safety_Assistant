import react from "@vitejs/plugin-react";
import { loadEnv, type Plugin } from "vite";
import { defineConfig } from "vitest/config";

/**
 * Production Content-Security-Policy, injected as a <meta> tag at BUILD time
 * only (the dev server needs inline HMR scripts a strict CSP would block).
 * Built here rather than as a static header in vercel.json because
 * `connect-src` must name the API origin, which is only known from the
 * build-time VITE_API_BASE_URL. `frame-ancestors` can't be set from a <meta>
 * tag, so that one lives in vercel.json's headers instead.
 */
function contentSecurityPolicy(apiBaseUrl: string | undefined): Plugin {
  const apiOrigin = new URL(apiBaseUrl || "http://localhost:4000").origin;
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    `connect-src 'self' ${apiOrigin}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
  return {
    name: "disa-content-security-policy",
    apply: "build",
    transformIndexHtml: () => [
      { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: policy }, injectTo: "head-prepend" },
    ],
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  return {
    plugins: [react(), contentSecurityPolicy(env.VITE_API_BASE_URL)],
    server: {
      port: 5173,
    },
    build: {
      // Never ship source maps (they'd expose the full original source).
      sourcemap: false,
    },
    test: {
      environment: "node",
    },
  };
});

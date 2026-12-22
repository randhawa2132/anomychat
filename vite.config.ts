import { defineConfig } from "vite";

export default defineConfig({
  server: { proxy: { "/_push": "http://127.0.0.1:3001", "/_account": "http://127.0.0.1:5174" } },
  plugins: [{
    // The dev server adds styles inline and connects to a local Matrix server; the built app does neither.
    name: "dev-csp",
    apply: "serve",
    transformIndexHtml: (html) => html.replace("style-src 'self'", "style-src 'self' 'unsafe-inline'").replace("connect-src 'self' https:", "connect-src 'self' https: http://localhost:* http://127.0.0.1:* ws://localhost:*"),
  }],
});

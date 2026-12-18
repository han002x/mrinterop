import type { NextConfig } from "next";

// All conversion requests go through the API server and its format dispatcher.
const API = process.env.MRINTEROP_API_URL ?? "http://127.0.0.1:8787";
const DOCS = process.env.MRINTEROP_DOCS_URL ?? "http://127.0.0.1:4568";
// Proxied request bodies are buffered (10 MB by default): allow uploads up to
// the API's own cap (MRINTEROP_MAX_UPLOAD_MB, default 200).
const MAX_UPLOAD_MB = Number(process.env.MRINTEROP_MAX_UPLOAD_MB ?? 200);

const nextConfig: NextConfig = {
  distDir: process.env.MRINTEROP_DIST_DIR ?? ".next",
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    agentUpgrade: "security",
    // Decoding a large .rvt on upload can take well over the 30 s default.
    proxyTimeout: 660_000,
    proxyClientMaxBodySize: `${Math.max(MAX_UPLOAD_MB, 128) + 1}mb`,
  },
  async redirects() {
    return [
      {
        source: "/project/:path*",
        destination: "/projects/:path*",
        permanent: true,
      },
    ];
  },
  async rewrites() {
    return [
      { source: "/docs/:path*", destination: `${DOCS}/docs/:path*` },
      { source: "/docs-assets/_next/:path*", destination: `${DOCS}/_next/:path*` },
      { source: "/api/search", destination: `${DOCS}/api/search` },
      { source: "/llms.mdx/:path*", destination: `${DOCS}/llms.mdx/:path*` },
      { source: "/llms.txt", destination: `${DOCS}/llms.txt` },
      { source: "/llms-full.txt", destination: `${DOCS}/llms-full.txt` },
      { source: "/og/docs/:path*", destination: `${DOCS}/og/docs/:path*` },
      { source: "/api/:path*", destination: `${API}/api/:path*` },
    ];
  },
};

export default nextConfig;

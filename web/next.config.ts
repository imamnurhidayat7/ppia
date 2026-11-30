import type { NextConfig } from "next";
import withBundleAnalyzer from '@next/bundle-analyzer';

const bundleAnalyzer = withBundleAnalyzer({
  enabled: process.env.ANALYZE === 'true',
});

/**
 * Hosts the image optimiser is allowed to fetch uploads from.
 *
 * Everything is derived from environment, so pointing files at a new host
 * (Supabase → Hostinger VPS, a CDN, …) is config, not a code edit:
 *   NEXT_PUBLIC_API_URL         — the API origin (`/uploads/**` allowed)
 *   NEXT_PUBLIC_FILES_BASE_URL  — the public files base (any pathname allowed)
 *   NEXT_PUBLIC_IMAGE_HOSTS     — comma-separated extra origins (transition
 *                                 hosts, CDNs), any pathname allowed
 *
 * The dev origins stay in the list so a local build keeps working regardless
 * of how NEXT_PUBLIC_API_URL is set.
 */
function uploadImagePatterns() {
  const patterns: Array<{
    protocol: 'http' | 'https';
    hostname: string;
    port?: string;
    pathname: string;
  }> = [
    { protocol: 'http', hostname: 'localhost', port: '4000', pathname: '/uploads/**' },
    { protocol: 'http', hostname: 'localhost', port: '5000', pathname: '/uploads/**' },
  ];

  const seen = new Set(patterns.map((p) => `${p.hostname}:${p.port || ''}`));

  const addOrigin = (raw: string | undefined, pathname: string) => {
    if (!raw) return;
    try {
      const url = new URL(raw);
      const key = `${url.hostname}:${url.port || ''}`;
      if (seen.has(key)) return;
      seen.add(key);
      patterns.push({
        protocol: url.protocol.replace(':', '') as 'http' | 'https',
        hostname: url.hostname,
        // An empty string means "the default port for this protocol".
        port: url.port || undefined,
        pathname,
      });
    } catch {
      // A malformed URL should not stop the build; uploads from it simply
      // will not be optimised until it is corrected.
    }
  };

  addOrigin(process.env.NEXT_PUBLIC_API_URL, '/uploads/**');
  addOrigin(process.env.NEXT_PUBLIC_FILES_BASE_URL, '/**');
  for (const host of (process.env.NEXT_PUBLIC_IMAGE_HOSTS || '').split(',')) {
    const trimmed = host.trim();
    if (!trimmed) continue;
    // Bare hostnames (`cdn.example.com`) are treated as https origins.
    addOrigin(/:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`, '/**');
  }

  return patterns;
}

const nextConfig: NextConfig = {
  output: 'standalone',
  /**
   * Build output directory, overridable per invocation.
   *
   * A production build shares `.next` with a running dev server and leaves it
   * holding build-time artifacts, after which the dev server only serves
   * `/_not-found` — every route answers 404 until `.next` is deleted. Setting
   * `NEXT_DIST_DIR=.next-build` lets a verification build run alongside `next
   * dev` without touching the dev cache.
   */
  distDir: process.env.NEXT_DIST_DIR || '.next',
  /**
   * Pin the workspace root to this app.
   *
   * There are three lockfiles in play (the home directory, the repo root, and
   * `web/`), so Turbopack was inferring `~` as the root and warning about it on
   * every start. Naming the root removes the guess — and the warning.
   */
  turbopack: {
    root: __dirname,
  },
  poweredByHeader: false,
  reactStrictMode: true,
  reactCompiler: true,
  compiler: {
    removeConsole: process.env.NODE_ENV === 'production',
  },
  images: {
    formats: ['image/avif', 'image/webp'],
    deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
    remotePatterns: [
      ...uploadImagePatterns(),
      // Transition fallback for Supabase-hosted files predating
      // NEXT_PUBLIC_FILES_BASE_URL. New deployments should set the env
      // instead; this entry exists so existing rows keep optimising.
      { protocol: "https", hostname: "**.supabase.co", pathname: "/storage/v1/object/public/**" },
      { protocol: "https", hostname: "images.unsplash.com" },
      { protocol: "https", hostname: "*.ytimg.com" },
      { protocol: "https", hostname: "plus.unsplash.com" },
      { protocol: "https", hostname: "picsum.photos" },
    ],
    // The optimizer may fetch from private/loopback addresses only in
    // development, where uploads are served from http://localhost:5000. In
    // production this would let the image optimizer be pointed at internal
    // hosts (SSRF), so it stays off.
    dangerouslyAllowLocalIP: process.env.NODE_ENV !== 'production',
  },
  experimental: {
    optimizePackageImports: ['lucide-react', '@heroicons/react', 'framer-motion'],
    scrollRestoration: true,
  },
  async headers() {
    // Long-lived immutable caching is a production optimisation. In
    // development the `/_next/static` chunk URLs are STABLE across edits, so
    // caching them for a year pins a stale stylesheet in the browser: new DOM
    // with old CSS (unclamped text, stretched thumbnails) that survives server
    // restarts and normal reloads. Dev already sends no-store by default.
    if (process.env.NODE_ENV !== 'production') return [];
    return [
      {
        source: '/:all*(svg|jpg|jpeg|png|webp|avif|gif|ico|woff2|woff|ttf|eot)',
        locale: false,
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
      {
        source: '/_next/static/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
    ];
  },
};

export default bundleAnalyzer(nextConfig);

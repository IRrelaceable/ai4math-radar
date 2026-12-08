/** @type {import('next').NextConfig} */

/**
 * The site is exported statically and published in two builds that share one
 * codebase:
 *
 *   SITE_LANG=zh SITE_BASE=/repo  ->  deployed at /repo/
 *   SITE_LANG=en SITE_BASE=/repo  ->  deployed at /repo/en/  (build output is
 *                                     copied into the zh build's out/en)
 *
 * basePath only rewrites URLs and asset references; the export directory stays
 * flat, so the English build can be dropped into the Chinese one as-is.
 */
const lang = process.env.SITE_LANG === "en" ? "en" : "zh";
const siteBase = process.env.SITE_BASE ?? "";
const basePath = `${siteBase}${lang === "en" ? "/en" : ""}`;

const nextConfig = {
  output: "export",
  experimental: { serverComponentsExternalPackages: ['better-sqlite3'] },
  cleanDistDir: process.env.RADAR_BUILD_MANAGED !== '1',
  trailingSlash: true,
  // A custom distDir keeps the exported HTML out of the dev trees, but Next
  // still writes build intermediates to .next — stop dev before publishing.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  basePath: basePath || undefined,
  images: { unoptimized: true },
  reactStrictMode: true,
  eslint: {
    // Lint is intentionally not part of the build for the MVP; `npm run typecheck` covers types.
    ignoreDuringBuilds: true,
  },
  env: {
    NEXT_PUBLIC_SITE_LANG: lang,
    NEXT_PUBLIC_SITE_BASE: siteBase,
    NEXT_PUBLIC_BASE_PATH: basePath,
    // Published origin for OpenGraph / metadata URLs; empty locally so
    // app/layout.tsx falls back to the dev origin instead of a fake domain.
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL ?? "",
  },
};

export default nextConfig;

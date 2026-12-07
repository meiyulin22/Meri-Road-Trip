import { existsSync, readFileSync } from "node:fs";

import type { NextConfig } from "next";

import { hotelPhotoHost } from "./src/platform/hotel/hotel-photos";
import { placePhotoHosts } from "./src/platform/place-photos/place-photo-provider";

/**
 * Static files through a CDN (1.2245). `NEXT_PUBLIC_ASSET_ORIGIN` is read at build time: set, the
 * JS/CSS bundles (`assetPrefix`), the image optimizer (`images.path`) and the files that
 * `assetUrl()` names load from that origin, while pages, APIs, plan streams and PDFs stay on the
 * site itself. Unset, everything loads from the site, as before. To switch it off, rebuild without it.
 */
function assetOrigin(): string | undefined {
  const value = process.env.NEXT_PUBLIC_ASSET_ORIGIN?.trim();
  if (!value) return undefined;
  const url = new URL(value);
  // http only for a local test origin (`http://localhost:3200` while browsing 127.0.0.1).
  const local = url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  if ((url.protocol !== "https:" && !local) || url.pathname !== "/" || url.search || url.hash) {
    throw new Error(`NEXT_PUBLIC_ASSET_ORIGIN must be a bare https origin, got ${value}`);
  }
  return url.origin;
}

/** The deployed commit (the build writes it to REVISION), so `?v=` changes with every deploy. */
function assetVersion(): string {
  return existsSync("REVISION") ? readFileSync("REVISION", "utf8").trim().slice(0, 12) : "";
}

const origin = assetOrigin();

/**
 * Files the page reads across origins once they come from the CDN: CSS masks and the
 * workspace red panda's clips (read back on a canvas). The CDN keeps this header from the site,
 * so it needs no CORS rule of its own. Public, cookie-free files only.
 */
const crossOriginFiles = ["/_next/static/:path*", "/_next/image", "/brand/:path*", "/backgrounds/:path*", "/companion/:path*", "/photos/:path*"];

/** Public files that change only with a deploy: the red panda's art and the logo. */
const longLivedFiles = ["/companion/:path*", "/brand/:path*"];

const nextConfig: NextConfig = {
  assetPrefix: origin,
  env: { NEXT_PUBLIC_ASSET_ORIGIN: origin ?? "", NEXT_PUBLIC_ASSET_VERSION: assetVersion() },
  async headers() {
    if (!origin) return [];
    return [
      ...crossOriginFiles.map((source) => ({ source, headers: [{ key: "Access-Control-Allow-Origin", value: "*" }] })),
      // Next serves public/ with max-age=0, so the CDN fetched the panda and logo again on every miss
      // until its own rules ignored that (2026-12-06). These files change only with a deploy, whose
      // `?v=` makes new URLs: the CDN may keep them a year, a browser an hour (the favicon has no `?v=`).
      ...longLivedFiles.map((source) => ({ source, headers: [{ key: "Cache-Control", value: "public, max-age=3600, s-maxage=31536000" }] })),
    ];
  },
  images: {
    ...(origin ? { path: `${origin}/_next/image` } : {}),
    // Our photos are served from this origin; these hosts are only for cards saved before
    // 1.0702 that still link to Amap or Wikimedia, so the optimizer may fetch only from them.
    // RollingGo's hotel photos (1.2117 stays) come from its own image host.
    remotePatterns: [...placePhotoHosts, hotelPhotoHost].map((hostname) => ({ protocol: "https", hostname })),
    // A local proxy in TUN/fake-IP mode answers DNS with 198.18.x.x, so the optimizer
    // reads every photo host as a private address and answers 400 — on the developer's
    // machine no place photo loads at all (2026-10-23). Development only: a deployed
    // server resolves real addresses and keeps the SSRF guard.
    dangerouslyAllowLocalIP: process.env.NODE_ENV === "development",
  },
};

export default nextConfig;

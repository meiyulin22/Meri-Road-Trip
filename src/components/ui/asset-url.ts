/**
 * Where the browser fetches a file from `public/` (1.2245 CDN).
 *
 * With `NEXT_PUBLIC_ASSET_ORIGIN` set at build time (for example `https://static.geniussrecs.com`)
 * the file comes from the CDN; unset, it comes from this site as before. `NEXT_PUBLIC_ASSET_VERSION`
 * (the deployed commit, set by next.config.ts) is added as `?v=` so a new deploy never shows a
 * file the CDN cached under the same name.
 *
 * Only for files the page loads itself (an `<img>` with `unoptimized`, a `<video>`, a CSS
 * background set from script). `next/image` already goes through the CDN via `images.path`,
 * and CSS-module `url()`s are bundled into `/_next/static`, which `assetPrefix` covers.
 */
export function createAssetUrl(origin: string, version: string): (path: string) => string {
  const base = origin.replace(/\/+$/u, "");
  return (path) => {
    if (!path.startsWith("/") || path.startsWith("//")) throw new Error(`asset path must be root-relative: ${path}`);
    const url = base + path;
    return version ? `${url}?v=${encodeURIComponent(version)}` : url;
  };
}

export const assetUrl = createAssetUrl(
  process.env.NEXT_PUBLIC_ASSET_ORIGIN ?? "",
  process.env.NEXT_PUBLIC_ASSET_VERSION ?? "",
);

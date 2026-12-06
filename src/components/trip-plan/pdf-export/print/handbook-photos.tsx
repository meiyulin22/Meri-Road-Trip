import Image from "next/image";

import type { CatalogPhoto } from "@/domain/catalog/catalog-photo";
import type { PlaceImage } from "@/domain/location/place-image";
import type { Locale } from "@/domain/locale/locale";
import { loadPhotoCatalog } from "@/platform/place-photos/catalog-photo-provider";
import { mediaPhotoStoreFromEnvironment } from "@/platform/place-photos/media-photo-store";

import styles from "./handbook.module.css";

/** Saved references are rendered as links. Only the explicitly permitted photo URLs load media. */
export function sourceLink(value: string): string | undefined {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

type PhotoCredit = { readonly artist: string; readonly source: string; readonly commons: boolean; readonly license: string | null; readonly licenseUrl: string | null };

/** Who took a saved place photo and under what licence; null when it cannot be credited, and then it is not printed. */
export async function placePhotoCredit(photo: PlaceImage): Promise<PhotoCredit | null> {
  const catalogFile = /^\/photos\/([a-z0-9][a-z0-9-]*\.(?:jpe?g|png|webp|avif))$/u.exec(photo.url)?.[1];
  const mediaFile = /^\/media\/place-photos\/((?:pixabay|wikimedia)-[1-9]\d{0,11}\.(?:jpg|png|webp))$/u.exec(photo.url)?.[1];
  const credit = catalogFile ? Object.values(loadPhotoCatalog()).find(({ file }) => file === catalogFile)
    : mediaFile ? await mediaPhotoStoreFromEnvironment()?.readPhotoCredit(mediaFile) : null;
  const source = credit && sourceLink(credit.pageUrl);
  if (!credit || !source) return null;
  const commons = credit.source === "wikimedia";
  const license = credit.licenseUrl ? sourceLink(credit.licenseUrl) ?? null : null;
  if (commons && (!credit.license || !license)) return null;
  return { artist: credit.artist, source, commons, license: credit.license ?? null, licenseUrl: license };
}

function Credit({ credit, locale }: { readonly credit: PhotoCredit; readonly locale: Locale }) {
  return (
    <span><a href={credit.source}>{credit.artist} / {credit.commons ? "Wikimedia Commons" : "Pixabay"}</a>
      {credit.commons && credit.licenseUrl ? <> · <a href={credit.licenseUrl}>{credit.license}</a> · {locale === "zh" ? "调整尺寸及裁切" : "Resized and cropped"}</> : null}
    </span>
  );
}

export async function DayPhoto({ photo, locale, variant = "day" }: {
  readonly photo: PlaceImage;
  readonly locale: Locale;
  /** The cover's photo is taller (2026-12-06: the first day's photo replaced the drawn panel). */
  readonly variant?: "day" | "cover";
}) {
  const credit = await placePhotoCredit(photo);
  if (!credit) return null;
  return (
    <figure className={variant === "cover" ? styles.coverPhoto : styles.dayPhoto} data-plan-pdf-photo>
      <Image src={photo.url} alt={photo.caption} width={1200} height={variant === "cover" ? 760 : 520} loading="eager" />
      <figcaption>
        <span>{photo.caption}</span>
        <Credit credit={credit} locale={locale} />
      </figcaption>
    </figure>
  );
}

/** A catalog stop's own photo beside its text (2026-12-06), with its author and licence as on the page. */
export function StopPhoto({ photo, name }: { readonly photo: CatalogPhoto; readonly name: string }) {
  const source = sourceLink(photo.sourceUrl);
  const license = sourceLink(photo.licenseUrl);
  if (!source || !license) return null;
  return (
    <figure className={styles.stopPhoto} data-plan-pdf-photo>
      <Image src={photo.url} alt={name} width={photo.width} height={photo.height} sizes="240px" loading="eager" />
      <figcaption><a href={source}>{photo.author}</a> · <a href={license}>{photo.license}</a></figcaption>
    </figure>
  );
}

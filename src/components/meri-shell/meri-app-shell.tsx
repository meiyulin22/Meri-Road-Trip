import { ArrowRight, UserRound } from "lucide-react";
import { icpFilingNumber, icpLookupUrl } from "./site-filing";
import Image from "next/image";
import Link from "next/link";
import { cookies } from "next/headers";

import { journeySummaryRepository } from "@/capabilities/journey/journey-summary-repository-instance";
import { loadMyJourneys } from "@/capabilities/journey/my-journeys";
import { journeyCovers } from "@/capabilities/journey/journey-covers";
import { loadSampleCards, type SampleTripCard } from "@/capabilities/samples/sample-trips";
import { logger } from "@/platform/observability/logger";
import { serializeError } from "@/platform/observability/serialize-error";
import { tripMessageService } from "@/capabilities/conversation/trip-message-service-instance";
import { readGuestId } from "@/platform/identity/guest-identity";
import { createPlacePhotoProvider } from "@/platform/map-providers";
import { messages } from "@/components/i18n/messages";
import { requestLocale } from "@/platform/locale/request-locale";

import { assetUrl } from "../ui/asset-url";
import { LanguageToggle } from "../ui/language-toggle";
import { PixelHeading } from "../ui/pixel-heading-character";
import { HomeEntrance } from "./home-entrance";
import styles from "./meri-app-shell.module.css";
import { NewTripComposer } from "./new-trip-composer";
import { RecentJourneys } from "./recent-journeys";
import { recentJourneysForHome } from "./recent-journeys-model";

/** The sample trips (C1); a database that cannot be read leaves the home page without them. */
async function sampleCards(): Promise<SampleTripCard[]> {
  try {
    const [{ sampleTripRepository }, { planRunRepository }] = await Promise.all([
      import("@/capabilities/samples/sample-trip-repository-instance"),
      import("@/capabilities/planning/plan-run-repository-instance"),
    ]);
    return await loadSampleCards({ samples: sampleTripRepository, plans: planRunRepository });
  } catch (error) {
    logger.warn({ error: serializeError(error) }, "Sample trips not loaded for the home page");
    return [];
  }
}

export async function MeriAppShell() {
  const cookieStore = await cookies();
  const journeys = recentJourneysForHome(
    await loadMyJourneys(cookieStore, journeySummaryRepository),
  );
  const ownerGuestId = readGuestId(cookieStore);
  // A short wait, as on the Workspace: photos it has seen come from the cache at once.
  const covers = ownerGuestId ? await journeyCovers(journeys, {
    listMessages: (tripId) => tripMessageService.listMessages(tripId, ownerGuestId),
    photos: createPlacePhotoProvider(),
    waitMs: 1_500,
  }) : {};
  const samples = await sampleCards();
  const locale = await requestLocale();
  const text = messages[locale].home;

  return (
    <main className={styles.appShell}>
      <header className={styles.topBar}>
        {/* The night-sky pill hints at the dawn page it opens; Intro is only ever opened by choice. */}
        <Link className={styles.meetButton} href="/intro">
          <span aria-hidden="true" className={styles.meetSun} />
          <span>{text.about}</span>
          <ArrowRight aria-hidden="true" className={styles.meetArrow} size={15} strokeWidth={2} />
        </Link>
        <button
          aria-label={text.profileUnavailable}
          className={styles.profileButton}
          disabled
          type="button"
        >
          <UserRound aria-hidden="true" size={19} strokeWidth={1.7} />
          <span>{text.profile}</span>
        </button>
        <LanguageToggle />
      </header>

      <HomeEntrance
        brand={
          <div className={styles.brand} role="img" aria-label="Meri">
            <Image
              alt=""
              className={styles.brandMark}
              height={375}
              priority
              src={assetUrl("/brand/meri-home-mountain.webp")}
              unoptimized
              width={750}
            />
            <PixelHeading
              aria-hidden="true"
              as="h2"
              className={styles.brandName}
              cycleInterval={180}
              defaultFontIndex={0}
              interactionCycles={1}
              mode="uniform"
              tabIndex={-1}
            >
              Meri
            </PixelHeading>
          </div>
        }
        className={styles.entry}
        composer={<NewTripComposer />}
        headline={locale === "zh" ? (
          // Pixel letters are Latin only; the Chinese headline is plain system type.
          <h1 className={`${styles.headlineName} ${styles.headlineChinese}`} id="home-title" tabIndex={-1}>
            {text.headline}
          </h1>
        ) : (
          <PixelHeading
            as="h1"
            className={styles.headlineName}
            defaultFontIndex={0}
            id="home-title"
            mode="uniform"
            tabIndex={-1}
          >
            {text.headline}
          </PixelHeading>
        )}
        recentJourneys={journeys.length > 0 || samples.length > 0
          ? <RecentJourneys covers={covers} journeys={journeys} samples={samples} /> : null}
      />

      <div className={styles.landscape} aria-hidden="true" />
      <footer className={styles.filing}>
        <a href={icpLookupUrl} rel="noreferrer" target="_blank">{icpFilingNumber}</a>
      </footer>
    </main>
  );
}

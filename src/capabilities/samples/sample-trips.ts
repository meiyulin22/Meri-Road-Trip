import type { PlaceImage } from "@/domain/location/place-image";
import type { PlanProgressEnvelope } from "@/domain/plan/plan-progress";
import type { PlanVersion } from "@/domain/plan/plan-run";
import { destinationText, type TripStateField } from "@/domain/trip-state/trip-state";
import type { JourneySummary } from "@/platform/persistence/journey-summary-repository";
import type { PlanRunRepository } from "@/platform/persistence/plan-run-repository";
import { type SampleTripRepository, sampleSlugPattern } from "@/platform/persistence/sample-trip-repository";

/**
 * The sample trips (C1, 2026-11-29): real plans Meri made, shown read-only to every visitor. A sample
 * reads only its trip's latest saved plan version and the events of the run that made it; it never
 * starts a run, so viewing it costs nothing. The card and the page show the trip as it was when the
 * plan was made.
 */

export type SampleTripCard = JourneySummary & { readonly slug: string; readonly cover: PlaceImage | null };

export type SampleTripPage = {
  readonly slug: string;
  readonly version: PlanVersion;
  /** Every event of the run that made the plan, for "How it was made". */
  readonly events: readonly PlanProgressEnvelope[];
};

type Dependencies = {
  readonly samples: Pick<SampleTripRepository, "list" | "findBySlug">;
  readonly plans: Pick<PlanRunRepository, "findLatestVersion" | "listEvents">;
};

const fieldText = (field: TripStateField) => (field.state === "missing" ? null : field.value);

function cardOf(slug: string, version: PlanVersion): SampleTripCard {
  const state = version.tripState;
  return {
    id: version.tripId,
    slug,
    name: state.name.state === "missing" ? slug : state.name.value,
    destination: destinationText(state.destination),
    destinationAreas: state.destination.state === "known" ? state.destination.areas : [],
    startDate: fieldText(state.startDate),
    endDate: fieldText(state.endDate),
    status: "planning",
    updatedAt: version.createdAt,
    // The first day's photo, from Meri's catalog or the place photos the plan already chose.
    cover: version.plan.dayPhotos[0]?.image ?? null,
  };
}

/** The samples with a saved plan, in list order; a sample whose plan is gone is left out. */
export async function loadSampleCards(deps: Dependencies): Promise<SampleTripCard[]> {
  const samples = await deps.samples.list();
  const versions = await Promise.all(samples.map(({ tripId }) => deps.plans.findLatestVersion(tripId)));
  return samples.flatMap((sample, index) => {
    const version = versions[index];
    return version ? [cardOf(sample.slug, version)] : [];
  });
}

/** One sample's plan and the run that made it, or null for an unknown address or a sample without a plan. */
export async function loadSampleTrip(slug: string, deps: Dependencies): Promise<SampleTripPage | null> {
  if (!sampleSlugPattern.test(slug)) return null;
  const sample = await deps.samples.findBySlug(slug);
  if (!sample) return null;
  const version = await deps.plans.findLatestVersion(sample.tripId);
  if (!version) return null;
  return { slug, version, events: await deps.plans.listEvents(version.runId, 0) };
}

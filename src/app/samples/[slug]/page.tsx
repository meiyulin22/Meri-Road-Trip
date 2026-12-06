import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { loadSampleTrip } from "@/capabilities/samples/sample-trips";
import { applyProgress, emptyProgress } from "@/components/trip-plan/plan-progress-view";
import { SamplePlanPage } from "@/components/trip-plan/sample-plan-page";

export const metadata: Metadata = { title: "Meri | Sample trip" };

/**
 * A sample trip (C1), open to every visitor without a cookie: the saved plan read-only, with the log
 * of the run that made it replayed here on the server, so the page gets one finished view.
 */
export default async function SampleTripPage({ params }: { readonly params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [{ sampleTripRepository }, { planRunRepository }] = await Promise.all([
    import("@/capabilities/samples/sample-trip-repository-instance"),
    import("@/capabilities/planning/plan-run-repository-instance"),
  ]);
  const sample = await loadSampleTrip(slug, { samples: sampleTripRepository, plans: planRunRepository });
  if (!sample) notFound();
  const progress = sample.events.length > 0 ? sample.events.reduce(applyProgress, emptyProgress) : null;
  return <SamplePlanPage slug={sample.slug} version={sample.version} progress={progress} />;
}

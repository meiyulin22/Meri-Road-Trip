import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PlanHandbook } from "@/components/trip-plan/pdf-export/print/handbook";
import { htmlLang } from "@/domain/locale/locale";
import { sampleSlugPattern } from "@/platform/persistence/sample-trip-repository";

export const metadata: Metadata = { title: "Meri | Sample handbook", robots: { index: false, follow: false } };

/**
 * A sample trip's print page (2026-12-06): the same handbook a saved plan prints, from the sample's
 * plan, in the language the plan was made in. Open to every visitor, as the sample page is.
 */
export default async function PrintSamplePage({ params }: { readonly params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!sampleSlugPattern.test(slug)) notFound();
  const [{ sampleTripRepository }, { planRunRepository }] = await Promise.all([
    import("@/capabilities/samples/sample-trip-repository-instance"),
    import("@/capabilities/planning/plan-run-repository-instance"),
  ]);
  const sample = await sampleTripRepository.findBySlug(slug);
  const version = sample ? await planRunRepository.findLatestVersion(sample.tripId) : null;
  if (!sample || !version || version.plan.draft.mode !== "full" || version.plan.draft.days.length === 0) notFound();
  const run = await planRunRepository.findRun(sample.tripId, version.runId);
  const locale = run?.handoff.locale ?? "zh";
  const name = version.tripState.name;
  return (
    <div lang={htmlLang(locale)} data-plan-pdf="ready" data-plan-version={version.version}
      data-plan-stale={false} data-plan-title={name.state === "known" ? name.value : undefined}>
      <PlanHandbook version={version} locale={locale} stale={false} />
    </div>
  );
}

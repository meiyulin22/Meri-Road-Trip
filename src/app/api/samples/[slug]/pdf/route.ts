import { join } from "node:path";

import { createSamplePdfHandler } from "@/capabilities/samples/sample-pdf";

export const runtime = "nodejs";

const globals = globalThis as typeof globalThis & { meriSamplePdfHandler?: ReturnType<typeof createSamplePdfHandler> };
const handleSamplePdf = globals.meriSamplePdfHandler ??= createSamplePdfHandler({
  async findSample(slug) {
    const [{ sampleTripRepository }, { planRunRepository }] = await Promise.all([
      import("@/capabilities/samples/sample-trip-repository-instance"),
      import("@/capabilities/planning/plan-run-repository-instance"),
    ]);
    const sample = await sampleTripRepository.findBySlug(slug);
    const version = sample ? await planRunRepository.findLatestVersion(sample.tripId) : null;
    if (!version) return null;
    const name = version.tripState.name;
    return { version: version.version, title: name.state === "missing" ? slug : name.value };
  },
  async print(slug, signal) {
    const { printPdfAt } = await import("@/capabilities/planning/pdf-export/chromium");
    const result = await printPdfAt({ path: `/samples/${slug}/print`, guestId: null, signal, reportStage: () => {} });
    if (result.type === "error") throw new Error(`The sample print page reported ${result.code}`);
    return result.bytes;
  },
  cacheDir: join(process.cwd(), ".cache", "sample-pdf"),
});

/** A sample trip's PDF, printed once and kept (2026-12-06); open to every visitor, as the sample is. */
export async function GET(_request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  const { slug } = await context.params;
  return handleSamplePdf(slug);
}

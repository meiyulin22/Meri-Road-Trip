import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { logger } from "@/platform/observability/logger";
import { sampleSlugPattern } from "@/platform/persistence/sample-trip-repository";

/**
 * A sample trip's PDF (2026-12-06, merlin: the sample pages had no export). A sample never changes,
 * so its PDF is printed once per plan version and kept as a file; later downloads read the file and
 * start no browser, which matters on a 2 GB server. Two visitors asking at once share one print.
 */

export type SamplePdfDependencies = {
  /** The sample's saved plan version and title, or null for an unknown sample. */
  readonly findSample: (slug: string) => Promise<{ readonly version: number; readonly title: string } | null>;
  /** Print the sample's print page; resolves to the PDF bytes. */
  readonly print: (slug: string, signal: AbortSignal) => Promise<Buffer>;
  readonly cacheDir: string;
  readonly timeoutMs?: number;
};

const maxPdfBytes = 8 * 1024 * 1024;

function failure(code: "not_found" | "timeout" | "failed", status: number): Response {
  return Response.json({ error: { code } }, { status, headers: { "Cache-Control": "no-store" } });
}

/** The download's name, as for a saved plan: Meri-<title>-v<version>.pdf, unsafe characters dropped. */
export function samplePdfFilename(title: string, version: number): string {
  const name = Array.from(title.normalize("NFC").replace(/[^\p{L}\p{M}\p{N} _-]/gu, " ").replace(/\s+/gu, " ").trim())
    .slice(0, 64).join("").trim();
  return `Meri-${name ? `${name}-` : ""}v${version}.pdf`;
}

export function createSamplePdfHandler(deps: SamplePdfDependencies) {
  const printing = new Map<string, Promise<Buffer>>();
  const timeoutMs = deps.timeoutMs ?? 60_000;

  async function printOnce(slug: string, file: string): Promise<Buffer> {
    const bytes = await deps.print(slug, AbortSignal.timeout(timeoutMs));
    if (!bytes.length || bytes.length > maxPdfBytes) throw new Error("PDF size is outside the export limit");
    await mkdir(deps.cacheDir, { recursive: true });
    // Written beside, then renamed, so a reader never sees half a file.
    await writeFile(`${file}.part`, bytes);
    await rename(`${file}.part`, file);
    return bytes;
  }

  return async function handleSamplePdf(slug: string): Promise<Response> {
    if (!sampleSlugPattern.test(slug)) return failure("not_found", 404);
    const startedAt = Date.now();
    let sample: Awaited<ReturnType<SamplePdfDependencies["findSample"]>>;
    try {
      sample = await deps.findSample(slug);
    } catch {
      logger.error({ event: "sample.pdf.failed", slug, code: "failed" });
      return failure("failed", 500);
    }
    if (!sample) return failure("not_found", 404);

    const key = `${slug}-v${sample.version}`;
    const file = join(deps.cacheDir, `${key}.pdf`);
    let bytes: Buffer | null = await readFile(file).catch(() => null);
    if (!bytes) {
      let job = printing.get(key);
      if (!job) {
        job = printOnce(slug, file).finally(() => printing.delete(key));
        printing.set(key, job);
      }
      try {
        const printed = await job;
        bytes = printed;
        logger.info({ event: "sample.pdf.printed", slug, durationMs: Date.now() - startedAt, bytes: printed.length });
      } catch (error) {
        const code = error instanceof Error && error.name === "TimeoutError" ? "timeout" : "failed";
        logger.error({ event: "sample.pdf.failed", slug, code, durationMs: Date.now() - startedAt,
          errorType: error instanceof Error ? error.name : typeof error });
        return failure(code, code === "timeout" ? 504 : 500);
      }
    }

    const filename = samplePdfFilename(sample.title, sample.version);
    return new Response(new Uint8Array(bytes), { headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="sample-${key}.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "public, max-age=3600",
    } });
  };
}

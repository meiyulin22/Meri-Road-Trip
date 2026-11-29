import { z } from "zod";

import { mediaPhotoFilePattern, mediaPhotoUrlPrefix } from "@/platform/place-photos/media-photo-store";
import { sampleSlugPattern } from "@/platform/persistence/sample-trip-repository";

/**
 * One sample trip as a file (C1): the rows that show it, exactly as the database holds them, so
 * the private repo can carry it to a server and an import writes it back unchanged. The trip, its
 * state, the run that made the plan, every event of that run, the plan version, and the sample's
 * address and place. No conversation and no other run: the sample page reads none of them.
 */

const row = z.record(z.string(), z.unknown());
const uuid = z.uuid();

export const sampleBundleSchema = z.object({
  format: z.literal(1),
  sample: z.object({ slug: z.string().regex(sampleSlugPattern), position: z.number().int() }),
  trip: row.and(z.object({ id: uuid })),
  tripState: row.and(z.object({ tripId: uuid })),
  run: row.and(z.object({ id: uuid, tripId: uuid })),
  events: z.array(row.and(z.object({ runId: uuid, seq: z.number().int().positive(), at: z.string() }))),
  version: row.and(z.object({ id: uuid, tripId: uuid, runId: uuid })),
});
export type SampleBundle = z.infer<typeof sampleBundleSchema>;

/**
 * The photos a bundle shows from the media directory (/media/place-photos/<file>): they are files
 * on the disk where the plan was made, not rows, so they travel beside the bundles. Only names the
 * media store itself would serve count.
 */
export function mediaFilesOf(text: string): string[] {
  const prefix = mediaPhotoUrlPrefix.replaceAll("/", "\\/");
  const found = [...text.matchAll(new RegExp(`${prefix}([A-Za-z0-9.-]+)`, "gu"))].map((match) => match[1]);
  return [...new Set(found)].filter((name) => mediaPhotoFilePattern.test(name)).sort();
}

/** The problems that would make a bundle show the wrong trip; none means it can be imported. */
export function bundleProblems(bundle: SampleBundle): string[] {
  const problems: string[] = [];
  const tripId = bundle.trip.id;
  if (bundle.tripState.tripId !== tripId) problems.push("the trip state belongs to another trip");
  if (bundle.run.tripId !== tripId) problems.push("the run belongs to another trip");
  if (bundle.version.tripId !== tripId) problems.push("the plan version belongs to another trip");
  if (bundle.version.runId !== bundle.run.id) problems.push("the plan version was made by another run");
  if (bundle.events.some(({ runId }) => runId !== bundle.run.id)) problems.push("an event belongs to another run");
  const seqs = bundle.events.map(({ seq }) => seq);
  if (seqs.some((seq, index) => seq !== index + 1)) problems.push("the events are not numbered 1, 2, 3… in order");
  return problems;
}

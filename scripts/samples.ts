/**
 * The sample trips (C1): name a trip as a sample, and carry samples to and from the private repo.
 *
 *   node --env-file=.env.local --import tsx scripts/samples.ts mark --slug yunnan --trip <uuid> --position 1
 *   node --env-file=.env.local --import tsx scripts/samples.ts export --dir ../meri-catalog-cn/data/samples
 *   node --env-file=.env.local --import tsx scripts/samples.ts import --dir ../meri-catalog-cn/data/samples
 *
 * A sample's plan carries catalog summaries and photos, so its files live in the private repo, never in
 * this one. Export writes one <slug>.json per sample (samples-bundle.ts); import checks every file first,
 * then writes each in one transaction, skipping rows already there, so running it again is safe.
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { and, asc, desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import { planRunEvents, planRuns, planVersions } from "@/platform/persistence/database/schema/plan-runs";
import { sampleTrips } from "@/platform/persistence/database/schema/sample-trips";
import { tripStates } from "@/platform/persistence/database/schema/trip-states";
import { trips } from "@/platform/persistence/database/schema/trips";
import { sampleSlugPattern } from "@/platform/persistence/sample-trip-repository";

import { bundleProblems, type SampleBundle, sampleBundleSchema } from "./samples-bundle";

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const { values } = parseArgs({ args: rest, options: {
    slug: { type: "string" }, trip: { type: "string" }, position: { type: "string" }, dir: { type: "string" },
  } });
  const pool = new Pool({ connectionString: requireEnv("DATABASE_URL") });
  const db = drizzle(pool);
  try {
    if (command === "mark") {
      const slug = values.slug ?? "";
      const tripId = values.trip ?? "";
      const position = Number(values.position ?? "0");
      if (!sampleSlugPattern.test(slug) || !uuidPattern.test(tripId) || !Number.isInteger(position)) {
        throw new Error("mark needs --slug lowercase-with-dashes, --trip <uuid> and --position <integer>.");
      }
      const [version] = await db.select({ id: planVersions.id }).from(planVersions).where(eq(planVersions.tripId, tripId)).limit(1);
      if (!version) throw new Error("That trip has no saved plan; a sample shows a saved plan.");
      await db.insert(sampleTrips).values({ slug, tripId, position })
        .onConflictDoUpdate({ target: sampleTrips.slug, set: { tripId, position } });
      console.log(`Sample ${slug} → trip ${tripId}, position ${position}.`);
    } else if (command === "export") {
      const dir = values.dir ?? "";
      if (!dir) throw new Error("export needs --dir.");
      await mkdir(dir, { recursive: true });
      for (const sample of await db.select().from(sampleTrips).orderBy(asc(sampleTrips.position))) {
        const [trip] = await db.select().from(trips).where(eq(trips.id, sample.tripId));
        const [tripState] = await db.select().from(tripStates).where(eq(tripStates.tripId, sample.tripId));
        const [version] = await db.select().from(planVersions).where(eq(planVersions.tripId, sample.tripId))
          .orderBy(desc(planVersions.version)).limit(1);
        if (!trip || !tripState || !version) throw new Error(`Sample ${sample.slug} has no trip or no saved plan.`);
        const [run] = await db.select().from(planRuns).where(and(eq(planRuns.id, version.runId), eq(planRuns.tripId, trip.id)));
        const events = await db.select().from(planRunEvents).where(eq(planRunEvents.runId, version.runId)).orderBy(asc(planRunEvents.seq));
        const bundle = sampleBundleSchema.parse(JSON.parse(JSON.stringify({
          format: 1, sample: { slug: sample.slug, position: sample.position }, trip, tripState, run, events, version,
        })));
        const problems = bundleProblems(bundle);
        if (problems.length > 0) throw new Error(`Sample ${sample.slug}: ${problems.join("; ")}.`);
        await writeFile(join(dir, `${sample.slug}.json`), `${JSON.stringify(bundle, null, 1)}\n`);
        console.log(`Exported ${sample.slug}: ${events.length} events, plan version ${version.version}.`);
      }
    } else if (command === "import") {
      const dir = values.dir ?? "";
      if (!dir) throw new Error("import needs --dir.");
      const bundles: SampleBundle[] = [];
      for (const file of (await readdir(dir)).filter((name) => name.endsWith(".json")).sort()) {
        const bundle = sampleBundleSchema.parse(JSON.parse(await readFile(join(dir, file), "utf8")));
        const problems = bundleProblems(bundle);
        if (problems.length > 0) throw new Error(`${file}: ${problems.join("; ")}.`);
        bundles.push(bundle);
      }
      for (const bundle of bundles) {
        await db.transaction(async (tx) => {
          // Rows as exported; an event's time is a Date column.
          await tx.insert(trips).values(bundle.trip as typeof trips.$inferInsert).onConflictDoNothing();
          await tx.insert(tripStates).values(bundle.tripState as typeof tripStates.$inferInsert).onConflictDoNothing();
          await tx.insert(planRuns).values(bundle.run as typeof planRuns.$inferInsert).onConflictDoNothing();
          if (bundle.events.length > 0) {
            await tx.insert(planRunEvents).values(bundle.events.map((event) => ({ ...event, at: new Date(event.at) }) as typeof planRunEvents.$inferInsert))
              .onConflictDoNothing();
          }
          await tx.insert(planVersions).values(bundle.version as typeof planVersions.$inferInsert).onConflictDoNothing();
          await tx.insert(sampleTrips).values({ ...bundle.sample, tripId: bundle.trip.id })
            .onConflictDoUpdate({ target: sampleTrips.slug, set: { tripId: bundle.trip.id, position: bundle.sample.position } });
        });
        console.log(`Imported ${bundle.sample.slug}: ${bundle.events.length} events.`);
      }
    } else {
      throw new Error("Use mark, export or import.");
    }
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

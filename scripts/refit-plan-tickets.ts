/**
 * Applies the ticket rules of 1.2236–1.2237 to one saved plan version, on the trains and flights it already
 * found: no search and no model call. The long-drive and night-arrival guards
 * (src/domain/plan/long-drive-guard.ts) re-pick a leg where they apply, then the days are fitted to the
 * tickets (src/domain/plan/ticket-fit.ts). Used 2026-11-30 for the three sample trips, made before these
 * rules existed. Drive legs between stops that no longer follow each other are left out, not looked up.
 *
 *   node --env-file=.env.local --import tsx scripts/refit-plan-tickets.ts --version <uuid> [--dry-run]
 */
import { parseArgs } from "node:util";

import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import { withoutLongDrive, withoutNightArrival } from "@/domain/plan/long-drive-guard";
import { fitDaysToTickets, retitled } from "@/domain/plan/ticket-fit";
import type { ReadyPlan } from "@/domain/plan/plan-draft-response";
import { planDraftSchema } from "@/domain/plan/plan-draft-response";
import { planRuns, planVersions } from "@/platform/persistence/database/schema/plan-runs";

async function main() {
  const { values } = parseArgs({ options: { version: { type: "string" }, "dry-run": { type: "boolean" } } });
  const id = values.version ?? "";
  if (!/^[0-9a-f-]{36}$/u.test(id)) throw new Error("--version <uuid> is required.");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const db = drizzle(pool);
  try {
    const [version] = await db.select().from(planVersions).where(eq(planVersions.id, id));
    if (!version) throw new Error("No such plan version.");
    const [run] = await db.select({ handoff: planRuns.handoff }).from(planRuns).where(eq(planRuns.id, version.runId));
    const locale = (run?.handoff as { locale?: string } | undefined)?.locale === "en" ? "en" : "zh";
    const plan = version.plan as ReadyPlan;
    const before = plan.draft.transfers ?? [];
    const after = before.map((leg) => withoutNightArrival(withoutLongDrive(leg, locale), locale));
    const changed = after.filter((leg, index) => leg !== before[index]);
    for (const leg of changed) console.log(`${leg.from} → ${leg.to}: ${leg.recommendation?.mode} ${leg.recommendation?.flightNo ?? leg.recommendation?.trainCode ?? leg.recommendation?.airRailCode ?? ""} — ${leg.recommendation?.reason}`);
    const names = new Map(plan.spots.map(({ id, name }) => [id, name]));
    const fresh = fitDaysToTickets({ ...plan.draft, transfers: after }, { names, locale });
    // A plan fitted before the titles were (1.2237) gets them from the fits it already keeps.
    const fits = fresh.fits.length > 0 ? fresh.fits : [...(plan.draft.ticketFits ?? [])];
    const draft = fresh.fits.length > 0 ? fresh.draft : { ...fresh.draft, days: retitled(fresh.draft.days, fits, { names, locale }) };
    for (const day of draft.days) {
      const was = plan.draft.days.find(({ day: number }) => number === day.day);
      if (was && was.theme !== day.theme) console.log(`Day ${day.day} title: ${was.theme ?? "-"} → ${day.theme ?? "-"}`);
    }
    for (const fit of fits) {
      console.log(`Day ${fit.day}: arrives ${fit.arrives ?? "-"}, leaves ${fit.departs ?? "-"}; moved ${fit.moved.map((id) => names.get(id) ?? id).join("、") || "-"}; dropped ${fit.dropped.map((id) => names.get(id) ?? id).join("、") || "-"}`
        + `; to other days ${(fit.relocated ?? []).map(({ spotId, day }) => `${names.get(spotId) ?? spotId}→${day}`).join("、") || "-"}`);
    }
    const retitledDays = draft.days.filter((day) => plan.draft.days.find(({ day: number }) => number === day.day)?.theme !== day.theme);
    if (changed.length === 0 && fresh.fits.length === 0 && retitledDays.length === 0) return console.log("Nothing to change.");
    const next: ReadyPlan = { ...plan, draft };
    planDraftSchema.parse(next.draft);
    if (values["dry-run"]) return console.log("Dry run: nothing written.");
    await db.update(planVersions).set({ plan: next }).where(eq(planVersions.id, id));
    console.log(`Plan version ${id} updated: ${changed.length} leg(s) re-picked, ${fresh.fits.length} day(s) fitted, ${retitledDays.length} retitled.`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

import { z } from "zod";

import { parseExactDate } from "@/domain/trip-state/trip-dates";
import type { LocationField, TripState, TripStatePatch } from "@/domain/trip-state/trip-state";

import { transportPreferenceFor, travelChoices } from "./transfer-legs";

/**
 * The trip facts Generate plan invites the traveller to add before it starts (1.2248, merlin
 * 2026-12-07): a guide, never a form. Each one makes the plan more detailed — dates bring the
 * weather, outfits and hotels; a starting point brings the way there; a way of travelling brings
 * real trains and flights — and each may be left out. Only the ones the trip lacks are asked.
 */
export const tripFacts = ["dates", "origin", "transport"] as const;
export type TripFact = (typeof tripFacts)[number];

/** The facts this trip lacks, in the order the pop-up lists them. An inexact start ("月底") counts as none. */
export function missingTripFacts(tripState: TripState): TripFact[] {
  return tripFacts.filter((fact) => {
    if (fact === "dates") return parseExactDate(tripState.startDate) === null;
    if (fact === "origin") return tripState.origin.state === "missing";
    return tripState.transportPreference.state !== "known";
  });
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);

/** A place picked from Tianditu's suggestions, as the plan page's setting-off card sends it (1.2107). */
export const pickedOriginSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  region: z.string().trim().min(1).max(120).nullable(),
  coordinates: z.strictObject({
    longitude: z.number().min(73).max(136),
    latitude: z.number().min(3).max(54),
    coordinateSystem: z.literal("CGCS2000"),
  }),
});
export type PickedOrigin = z.output<typeof pickedOriginSchema>;

/**
 * What the traveller filled in: any of the asked facts, or none (the same as leaving them all out).
 * The end date is needed only when the trip's length is not known.
 */
export const tripFactsAnswerSchema = z.strictObject({
  dates: z.strictObject({ startDate: isoDate, endDate: isoDate.nullable() }).optional(),
  origin: pickedOriginSchema.optional(),
  transport: z.enum(travelChoices).optional(),
});
export type TripFactsAnswer = z.output<typeof tripFactsAnswerSchema>;

/** The facts an answer fills in, in the pop-up's order. */
export function filledTripFacts(answer: TripFactsAnswer): TripFact[] {
  return tripFacts.filter((fact) => answer[fact] !== undefined);
}

export function originField(picked: PickedOrigin): LocationField {
  const { name, region, coordinates } = picked;
  return {
    state: "known", value: name, source: "user",
    selection: { provider: "tianditu", ...(region ? { region } : {}), coordinates },
  };
}

/** The TripState change an answer makes: only what the traveller filled in, written as theirs. */
export function tripFactsPatch(answer: TripFactsAnswer): TripStatePatch {
  return {
    ...(answer.dates ? { startDate: { state: "known", value: answer.dates.startDate, source: "user" } as const } : {}),
    ...(answer.dates?.endDate ? { endDate: { state: "known", value: answer.dates.endDate, source: "user" } as const } : {}),
    ...(answer.origin ? { origin: originField(answer.origin) } : {}),
    ...(answer.transport ? { transportPreference: { state: "known", value: transportPreferenceFor(answer.transport), source: "user" } as const } : {}),
  };
}

import { randomUUID } from "node:crypto";

import { z } from "zod";

import { TripStateNotFoundError } from "@/capabilities/journey/journey-errors";
import {
  maxActivePreferences,
  maxPreferenceQuoteLength,
  paceDirections,
  preferenceKinds,
  samePreferenceQuote,
  toPlanPreference,
  type PaceDirection,
  type PreferenceKind,
  type TripPreference,
} from "@/domain/plan/trip-preference";
import { TripNotFoundError } from "@/domain/trip/trip-errors";
import { logger } from "@/platform/observability/logger";
import { serializeError } from "@/platform/observability/serialize-error";

type PreferenceDependencies = {
  /** Throws TripNotFoundError when the guest does not own the trip. */
  readonly loadJourney: (tripId: string, ownerGuestId: string) => Promise<unknown>;
  readonly listPreferences: (tripId: string) => Promise<readonly TripPreference[]>;
  readonly create: (preference: TripPreference) => Promise<void>;
  readonly markRemoved: (tripId: string, preferenceId: string, at: string) => Promise<boolean>;
  readonly labelPreference: (text: string, requestId: string) => Promise<{ label: string; kind: PreferenceKind; pace: PaceDirection | null }>;
  readonly now: () => Date;
  readonly newId: () => string;
};

/**
 * A common choice already knows its kind; a sentence the traveller wrote is labelled by the model.
 * `source` says where it was added: the plan page (the default, as before) or the Workspace (U1).
 */
const addSchema = z.strictObject({
  text: z.string().trim().min(1).max(maxPreferenceQuoteLength),
  kind: z.enum(preferenceKinds).optional(),
  source: z.enum(["plan_page", "workspace"]).optional(),
  /** A pace suggestion's direction (「节奏轻松」 → relaxed), so it lightens the days as a written one would. */
  pace: z.enum(paceDirections).optional(),
}).refine(({ kind, pace }) => pace === undefined || kind === "pace", "Only a pace preference has a direction");

function noStore(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function failure(status: number, code: string, message: string): Response {
  return noStore({ error: { code, message } }, status);
}

async function owned(
  tripId: string,
  ownerGuestId: string | null,
  dependencies: PreferenceDependencies,
  run: () => Promise<Response>,
): Promise<Response> {
  if (!ownerGuestId) return failure(404, "journey_not_found", "Journey not found.");
  try {
    await dependencies.loadJourney(tripId, ownerGuestId);
    return await run();
  } catch (error) {
    if (error instanceof TripNotFoundError || error instanceof TripStateNotFoundError) {
      return failure(404, "journey_not_found", "Journey not found.");
    }
    logger.error({ tripId, error: serializeError(error) }, "Trip preferences request failed");
    return failure(500, "internal_error", "Failed to update preferences.");
  }
}

export function handlePreferencesGet(tripId: string, ownerGuestId: string | null, dependencies: PreferenceDependencies) {
  return owned(tripId, ownerGuestId, dependencies, async () => {
    const preferences = await dependencies.listPreferences(tripId);
    return noStore({ preferences: preferences.filter(({ status }) => status === "active").map(toPlanPreference) });
  });
}

/**
 * Adds a preference written or picked on the plan page or in the Workspace. It never re-plans: the
 * drafted days stay as they are until the traveller next changes the plan.
 */
export function handlePreferencesPost(
  tripId: string,
  ownerGuestId: string | null,
  body: unknown,
  dependencies: PreferenceDependencies,
) {
  return owned(tripId, ownerGuestId, dependencies, async () => {
    const parsed = addSchema.safeParse(body);
    if (!parsed.success) return failure(400, "invalid_preference", "A preference needs a short sentence.");
    const { text, kind, source = "plan_page", pace } = parsed.data;

    const active = (await dependencies.listPreferences(tripId)).filter(({ status }) => status === "active");
    const same = active.find(({ quote }) => samePreferenceQuote(quote, text));
    if (same) return noStore({ preference: toPlanPreference(same) });
    if (active.length >= maxActivePreferences) return failure(409, "too_many_preferences", "This trip already remembers many preferences.");

    // A suggestion picked from the list knows its kind but not a direction; a written sentence gets both.
    const labelled = kind ? { label: text, kind, pace: pace ?? null } : await dependencies.labelPreference(text, randomUUID());
    const preference: TripPreference = {
      id: dependencies.newId(), tripId, label: labelled.label, kind: labelled.kind, pace: labelled.pace, quote: text,
      source, messageId: null, status: "active", createdAt: dependencies.now().toISOString(),
    };
    await dependencies.create(preference);
    return noStore({ preference: toPlanPreference(preference) }, 201);
  });
}

/** Removing keeps the row, marked removed, so the same words are not extracted back later. */
export function handlePreferenceDelete(
  tripId: string,
  ownerGuestId: string | null,
  preferenceId: string,
  dependencies: PreferenceDependencies,
) {
  return owned(tripId, ownerGuestId, dependencies, async () => {
    const removed = await dependencies.markRemoved(tripId, preferenceId, dependencies.now().toISOString());
    return removed ? new Response(null, { status: 204 }) : failure(404, "preference_not_found", "Preference not found.");
  });
}

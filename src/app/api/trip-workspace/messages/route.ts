import { randomUUID } from "node:crypto";

import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import {
  InvalidTripStateError,
} from "@/domain/trip-state/trip-state";
import { TripNotFoundError } from "@/domain/trip/trip-errors";
import {
  createTripStatePatchFromInterpretation,
  InvalidWorkspaceConversationInterpretationError,
} from "@/domain/trip-state/workspace-conversation";
import {
  LlmProviderRequestError,
  LlmProviderTimeoutError,
  MissingLlmConfigurationError,
} from "@/platform/llm/kimi-client";
import {
  interpretWorkspaceConversation,
  InvalidWorkspaceConversationModelOutputError,
  InvalidWorkspaceConversationRequestError,
} from "@/capabilities/conversation/workspace-conversation-interpreter";
import { selectRecentConversationMessages } from "@/capabilities/conversation/workspace-conversation-context";
import { recommendationScopeForTurn } from "@/capabilities/recommendation/destination-recommendation-use-case";
import { destinationEditReply, recommendationLeadIn } from "@/capabilities/conversation/turn-reply";
import { meriReplies } from "@/capabilities/conversation/meri-replies";
import { requestLocale } from "@/platform/locale/request-locale";
import { createLocationProvider, createPlacePhotoProvider } from "@/platform/map-providers";
import { DestinationCityLimitError, TripStateNotFoundError, TripStateConflictError } from "@/capabilities/journey/journey-errors";
import { journeyService } from "@/capabilities/journey/journey-service-instance";
import { readGuestId } from "@/platform/identity/guest-identity";
import { journeyLockDependencies, refuseIfLocked } from "@/capabilities/planning/journey-lock";
import { LocationService } from "@/capabilities/destination/location-service";
import { savedAreaNames, savedCityNames } from "@/capabilities/destination/saved-area-names";
import { hintedAreas, provincesOfPlace, readPlace } from "@/capabilities/destination/region-hint";
import { applyDestinationEdit } from "@/capabilities/destination/apply-destination-edit";
import { resolveDestinationPlace } from "@/capabilities/destination/resolve-destination-place";
import { withChoiceImages } from "@/capabilities/destination/place-images";
import { logger, logEvents } from "@/platform/observability/logger";
import { tripMessageService } from "@/capabilities/conversation/trip-message-service-instance";
import { tripPreferenceRepository } from "@/capabilities/planning/trip-preference-repository-instance";
import { kimiRefusalOf, type KimiRefusal } from "@/platform/llm/kimi-spend";
import { serializeError } from "@/platform/observability/serialize-error";
import { kimiRequestRefusal } from "@/platform/http/visitor-limits";

type ErrorResponse = {
  status: number;
  message: string;
  /** A site limit the page explains in its own words (step 2). */
  code?: KimiRefusal;
};

function getRequestContext(): { referenceDate: string; timezone: string } {
  const timezone =
    process.env.MERI_TIMEZONE?.trim() ||
    Intl.DateTimeFormat().resolvedOptions().timeZone ||
    "UTC";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const dateParts = Object.fromEntries(parts.map((part) => [part.type, part.value]));

  return {
    referenceDate: `${dateParts.year}-${dateParts.month}-${dateParts.day}`,
    timezone,
  };
}

function mapError(error: unknown): ErrorResponse {
  // Meri refused the Kimi call (the day's money is spent or paid calls are off): not a failure.
  const refusal = kimiRefusalOf(error);
  if (refusal) {
    return { status: 503, code: refusal, message: refusal === "daily_quota" ? "Today's demo allowance is used up." : "The demo is paused." };
  }

  if (error instanceof TripStateConflictError) {
    return { status: 409, message: "Journey changed while saving. Please refresh and retry." };
  }
  if (
    error instanceof InvalidWorkspaceConversationRequestError ||
    error instanceof InvalidTripStateError
  ) {
    return { status: 400, message: "The workspace message is invalid." };
  }

  if (
    error instanceof TripNotFoundError ||
    error instanceof TripStateNotFoundError
  ) {
    return { status: 404, message: "Journey was not found." };
  }

  if (error instanceof MissingLlmConfigurationError) {
    return { status: 503, message: "Workspace conversation is not configured." };
  }

  if (error instanceof LlmProviderTimeoutError) {
    return { status: 504, message: "Workspace conversation timed out." };
  }

  if (
    error instanceof LlmProviderRequestError ||
    error instanceof InvalidWorkspaceConversationModelOutputError ||
    error instanceof InvalidWorkspaceConversationInterpretationError
  ) {
    return { status: 502, message: "Workspace conversation failed." };
  }

  return { status: 500, message: "An unexpected error occurred." };
}

export async function POST(request: Request) {
  // Per-address and per-visitor limits on Kimi (step 3); the site's daily caps hold behind them.
  const limited = kimiRequestRefusal(request, { chatGuest: readGuestId(await cookies()) });
  if (limited) return limited;
  const requestId = randomUUID();
  const startedAt = performance.now();
  const context = {
    requestId,
    method: request.method,
    path: "/api/trip-workspace/messages",
  } as const;

  logger.info(
    { event: logEvents.httpRequestStarted, ...context },
    "HTTP request started",
  );

  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new InvalidWorkspaceConversationRequestError(
        "Request body must be valid JSON.",
      );
    }

    if (
      typeof body !== "object" ||
      body === null ||
      !("message" in body) ||
      typeof body.message !== "string" ||
      !("tripId" in body) ||
      typeof body.tripId !== "string" ||
      body.tripId.trim() === ""
    ) {
      throw new InvalidWorkspaceConversationRequestError(
        "Request body must contain message and tripId.",
      );
    }

    const tripId = body.tripId;
    const ownerGuestId = readGuestId(await cookies());
    if (!ownerGuestId) {
      throw new TripNotFoundError(tripId);
    }

    const { tripState } = await journeyService.loadJourney(
      tripId,
      ownerGuestId,
    );
    // A journey with a plan takes no more Workspace messages (journey lock, 2026-11-21).
    const locked = await refuseIfLocked(tripId, ownerGuestId, await journeyLockDependencies());
    if (locked) return locked;
    const previousMessages = await tripMessageService.listMessages(
      tripId,
      ownerGuestId,
    );
    logger.info(
      { event: logEvents.workspaceConversationRequested, ...context },
      "Workspace conversation requested",
    );

    // The landing page's language is the default for the model's reply and for Meri's own sentences.
    const locale = await requestLocale();
    // What Meri remembers, so the reply can ask about the traveller once and never again (U2); a read that fails asks nothing.
    const rememberedPreferences = await tripPreferenceRepository.listByTripId(tripId)
      .then((items) => items.map(({ label }) => label), () => undefined);
    const interpretation = await interpretWorkspaceConversation({
      message: body.message,
      tripState,
      conversationHistory: selectRecentConversationMessages(previousMessages),
      requestId,
      ...getRequestContext(),
      locale,
      rememberedPreferences,
    });
    const patch = createTripStatePatchFromInterpretation(interpretation, tripState);
    let persistedTripState = patch
      ? await journeyService.updateTripState(tripId, ownerGuestId, patch)
      : tripState;
    const savedAreas = savedAreaNames(persistedTripState);
    // The trip's own region narrows where a same-named place is looked for — 苍山 in a 大理
    // trip is the mountain, not the village in 广西. A trip that holds only a province is the
    // usual early state, and a province is too wide to narrow anything, so the model is asked
    // where the name usually is; that hint is only a search centre, and the provider still
    // has to find the place there.
    const resolve = async (query: string) => {
      const areas = savedCityNames(persistedTripState).length > 0
        ? savedAreas : [...await hintedAreas(query), ...savedAreas];
      return new LocationService(createLocationProvider(), areas,
        async (words) => (await readPlace(words))?.officialName ?? null).resolveExpression(query);
    };
    const destinationResult = await applyDestinationEdit(
      persistedTripState.destination,
      interpretation.destinationEdit,
      (expression) => resolveDestinationPlace(expression, resolve),
      body.message,
      // A group of provinces (江浙沪) is read by the model, never searched on the map.
      (expression) => provincesOfPlace(expression),
    );
    let destinationLimitReached = false;
    if (destinationResult.changed) {
      try {
        persistedTripState = await journeyService.updateTripState(tripId, ownerGuestId,
          { destination: destinationResult.destination }, persistedTripState.destination);
      } catch (error) {
        if (!(error instanceof DestinationCityLimitError)) throw error;
        destinationLimitReached = true;
      }
    }
    const destinationSaved = destinationResult.changed && !destinationLimitReached;
    const destinationChoices = destinationLimitReached ? null : destinationResult.choices;
    const persistedPatch = patch || destinationSaved
      ? { ...(patch ?? {}), ...(destinationSaved ? { destination: destinationResult.destination } : {}) }
      : null;
    // A card or an unplaced name is this turn's question for the user; cards of a
    // second kind beside it would ask two things at once.
    const destinationNeedsUser = destinationLimitReached || destinationChoices !== null ||
      destinationResult.unresolved.length > 0 || destinationResult.lookupFailed.length > 0;
    const recommendationScope = destinationNeedsUser
      ? null
      : recommendationScopeForTurn(interpretation, persistedTripState);
    if (recommendationScope === null && interpretation.presentationIntent !== "none") {
      // The model asked for cards on a turn that cannot offer them, so its reply is
      // the whole turn. That is legitimate, but it is also how a weak reply reaches
      // the user, and it is invisible without this line.
      logger.warn({
        event: logEvents.recommendationIntentDeclined, ...context, tripId,
        presentationIntent: interpretation.presentationIntent,
        destinationState: persistedTripState.destination.state,
        destinationOperation: interpretation.destinationEdit.operation,
        destinationNeedsUser,
      }, "Destination recommendations were requested on a turn that cannot offer them");
    }
    const replies = meriReplies[locale];
    const reply = destinationLimitReached
      ? replies.destinationCityLimit
      : destinationEditReply(destinationResult,
        recommendationScope ? recommendationLeadIn(interpretation.reply, replies) : interpretation.reply,
        tripState, persistedTripState, replies);
    const assistantPresentation = destinationChoices
      ? await withChoiceImages(destinationChoices.presentation, createPlacePhotoProvider())
      : recommendationScope
        ? { type: "destination_recommendations_pending" as const, scope: recommendationScope }
        : undefined;
    const finalInterpretation = { ...interpretation, reply };

    if (persistedPatch !== null) {
      logger.info(
        {
          event: logEvents.tripStateUpdateApplied,
          ...context,
          tripId,
          changedFields: Object.keys(persistedPatch),
        },
        "TripState update applied",
      );
    }

    const messages = await tripMessageService.persistSuccessfulTurn({
      tripId,
      ownerGuestId,
      userContent: body.message,
      assistantContent: finalInterpretation.reply,
      ...(assistantPresentation ? { assistantPresentation } : {}),
    });
    logger.info(
      {
        event: logEvents.tripMessageTurnPersisted,
        ...context,
        tripId,
        branch: destinationChoices ? "destination_choices"
          : recommendationScope ? `destination_recommendations_${recommendationScope}` : "conversation",
        messageIds: messages.map((message) => message.id),
      },
      "Trip conversation turn persisted",
    );

    logger.info(
      {
        event: logEvents.httpRequestCompleted,
        ...context,
        durationMs: Math.round(performance.now() - startedAt),
        statusCode: 200,
      },
      "HTTP request completed",
    );

    return NextResponse.json({
      interpretation: finalInterpretation,
      tripState: persistedTripState,
      messages,
    });
  } catch (error) {
    const response = mapError(error);
    logger.error(
      {
        event: logEvents.httpRequestFailed,
        ...context,
        durationMs: Math.round(performance.now() - startedAt),
        statusCode: response.status,
        error: serializeError(error),
      },
      "HTTP request failed",
    );

    return NextResponse.json(
      { error: response.message, requestId, ...(response.code ? { code: response.code } : {}) },
      { status: response.status },
    );
  }
}

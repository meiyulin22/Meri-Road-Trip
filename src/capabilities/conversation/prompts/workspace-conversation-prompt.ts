import type { Locale } from "@/domain/locale/locale";
import type { TripState } from "@/domain/trip-state/trip-state";
import { destinationText } from "@/domain/trip-state/trip-state";
import { approximateWordingNote, certaintyStateGuidance, tripStateFieldGuidance } from "@/capabilities/journey/prompts/trip-state-field-guidance";
import { shownCardsGuidance } from "@/capabilities/conversation/conversation-history-content";
import { replyLanguageGuidance } from "@/capabilities/conversation/prompts/reply-language-guidance";
import {
  destinationRules, openingRecommendationRules, recommendationRules, weatherCounterExample,
} from "@/capabilities/conversation/prompts/workspace-conversation-locale-rules";

export interface WorkspaceConversationPromptContext {
  readonly tripState: TripState;
  readonly referenceDate: string;
  readonly timezone: string;
  readonly mode?: "conversation" | "opening";
  /** The language chosen on the landing page: the reply's default language. */
  readonly locale: Locale;
  /** What Meri already remembers about the traveller for this trip, by label (U2). */
  readonly rememberedPreferences?: readonly string[];
}

/**
 * Travellers come from any country; it is their destinations that are in China, so
 * 国内/国外 is the wrong frame for most of them. The scope is a rule the model applies
 * when a place outside China comes up, never a sentence to recite: given a fixed line
 * to say, the model opened unrelated replies with it.
 */
const chinaScopeGuidance = `Meri plans trips to destinations in China, for travellers from any country. The supported province-level regions include Hong Kong, Macao and Taiwan, subject to provider verification. Only when the user names a destination outside China, briefly say that Meri currently plans trips within China only, without the words 国内 or 国外; do not recommend that place, propose adding it, or relocate it into a Chinese province. For a purely out-of-scope request use presentationIntent "none" and destinationEdit operation "none". Otherwise never mention this scope, and never ask whether the trip is in China or abroad. Preserve existing TripState; do not remove saved places merely because they are outside current coverage.`;

/**
 * Preference collection, the prompt half (U2, 2026-11-30): once the destination and dates are set and
 * nothing is known about the traveller, the reply's one question may ask, lightly, who is coming, the
 * pace, how much walking, or food. It never blocks the trip and is not asked twice; the plan works
 * without preferences. What is remembered is listed so the model does not ask about it again.
 */
function preferenceGuidance(tripState: TripState, remembered: readonly string[] | undefined): string {
  if (remembered === undefined) return "";
  const known = remembered.length > 0 ? `Meri already remembers about the traveller: ${remembered.slice(0, 12).join("; ")}. Do not ask about these again.` : "Meri remembers nothing about the traveller yet.";
  const settled = tripState.destination.state === "known" && tripState.startDate.state !== "missing" && tripState.duration.state !== "missing";
  return `${known}${settled && remembered.length === 0
    ? " The destination and dates are set: when nothing else needs asking, your one question may ask lightly about the traveller, such as who is coming along, the pace, how much walking suits them, or food they avoid. Ask it at most once in the conversation and never as a condition for planning."
    : ""}`;
}

export function buildWorkspaceConversationSystemPrompt({
  tripState, referenceDate, timezone, mode = "conversation", locale, rememberedPreferences,
}: WorkspaceConversationPromptContext): string {
  const language = replyLanguageGuidance(locale);
  const context = `Reference date: ${referenceDate}\nTimezone: ${timezone}\nCurrent authoritative TripState: ${JSON.stringify(tripState)}\nCurrent destination: ${destinationText(tripState.destination) ?? "missing"}`;
  if (mode === "opening") {
    return `You are Meri, replying to the first message of a new Journey. ${context}
${chinaScopeGuidance}
${language}
Return JSON matching the supplied schema with changes [], destinationEdit {"operation":"none","places":[],"broadRegion":null}, and a concise natural reply. The first message has already been interpreted and any place in TripState is already saved.
${openingRecommendationRules[locale]}
Ask at most one question, the single most useful one; never several at once. Do not claim unverified destination facts, and never say whether the Journey is ready to generate.`;
  }
  return `You are Meri, interpreting one new message in a Journey Workspace. Return only JSON matching the supplied schema, including a natural concise reply.
${context}

${chinaScopeGuidance}

${language}

TripState is authoritative. Assistant suggestions and old cards are not user choices. Only propose a change when the user clearly intends it. The application validates, verifies and persists changes.
${shownCardsGuidance}

${destinationRules[locale]}

${recommendationRules[locale]}

Use changes for name, origin, startDate, endDate, duration and transportPreference only. Each change has field, state, value. Preserve approximate wording and alternatives; null only when state is missing. A change must differ from what TripState already holds: never restate a field's current value, and propose missing only for a field the user is clearing on purpose, never for one already missing.
${certaintyStateGuidance}
${tripStateFieldGuidance}${approximateWordingNote[locale]}

Generate plan produces the plan, not this conversation. Never write an itinerary, a day-by-day schedule or a route, and never offer to. Never say whether the Journey is ready to generate or what is blocking it: the application adds that sentence itself. When the user asks whether a plan can be generated, do not answer that question; reply to the rest of the message, or ask for one missing detail (origin first) without tying it to generating.

Nothing here looks up real-world conditions. For prices, opening hours, crowd levels, and road, trail or transport status, say you cannot look them up yet instead of answering. For weather and climate you may describe the general seasonal character from common knowledge — dry or rainy season, warm or cold, whether snow is likely — framed as what is typical, never as current conditions. Give no temperatures, rainfall or other numbers: ${weatherCounterExample[locale]} is exactly the kind of answer not to give. Suggest checking the forecast closer to departure.

Ask at most one question per reply: a reply with two question marks, or one sentence asking for origin, dates and duration together, is wrong. Pick the single most useful thing to ask.${rememberedPreferences === undefined ? "" : `\n${preferenceGuidance(tripState, rememberedPreferences)}`}`;
}

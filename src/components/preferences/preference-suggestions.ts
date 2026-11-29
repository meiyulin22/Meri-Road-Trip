import type { Locale } from "@/domain/locale/locale";
import { type PaceDirection, type PlanPreference, type PreferenceKind, samePreferenceQuote } from "@/domain/plan/trip-preference";

/**
 * Common preferences offered under the input (U1, merlin chose 2026-11-29): dashed and with a plus,
 * apart from what Meri remembers, so they never read as remembered (the 2026-11-22 concern). Each
 * knows its kind, so adding one needs no model call; the pace one carries its direction so it
 * lightens the days as a written one would.
 */
export type PreferenceSuggestion = {
  readonly zh: string;
  readonly en: string;
  readonly kind: PreferenceKind;
  readonly pace?: PaceDirection;
};

export const preferenceSuggestions: readonly PreferenceSuggestion[] = [
  { zh: "带老人", en: "Travelling with older parents", kind: "companions" },
  { zh: "带小孩", en: "Travelling with kids", kind: "companions" },
  { zh: "少走路", en: "Little walking", kind: "walking" },
  { zh: "节奏轻松", en: "A relaxed pace", kind: "pace", pace: "relaxed" },
  { zh: "预算有限", en: "On a budget", kind: "budget" },
  { zh: "吃素", en: "Vegetarian", kind: "diet" },
  { zh: "不吃辣", en: "No spicy food", kind: "diet" },
  { zh: "不吃牛肉", en: "No beef", kind: "diet" },
  { zh: "不吃海鲜", en: "No seafood", kind: "diet" },
  { zh: "不坐缆车", en: "No cable cars", kind: "avoid" },
  { zh: "喜欢拍照", en: "Love taking photos", kind: "interests" },
];

/** The suggestions not yet remembered, in the locale's words. */
export function openSuggestions(remembered: readonly Pick<PlanPreference, "quote">[], locale: Locale): readonly (PreferenceSuggestion & { readonly text: string })[] {
  return preferenceSuggestions
    .map((suggestion) => ({ ...suggestion, text: suggestion[locale] }))
    .filter(({ text }) => !remembered.some(({ quote }) => samePreferenceQuote(quote, text)));
}

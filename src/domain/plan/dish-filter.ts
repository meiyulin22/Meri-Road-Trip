import type { CatalogDish } from "@/domain/catalog/catalog-pick";
import type { DecisionAnswer, NoulQuestion } from "@/domain/decision/typed-decision";

/**
 * Leaving out the catalog's dishes that clash with what the traveller does not eat (Jev, J3,
 * 2026-11-29). The catalog's dishes are ordered by how many guides name them and nothing else; with a
 * diet or avoid preference, Jev is asked of each dish how likely it clashes, and code leaves out
 * those at or above the threshold before the top five are taken. A diet can be an allergy or a faith,
 * so a likely clash is enough to leave a dish out. Any failure keeps the dishes as before.
 */

/** A clash this likely leaves the dish out; set with JEV_DISH_CONFLICT_MIN until the evaluation sets it. */
export const defaultDishConflictMin = 0.5;
const questionsPerRequest = 32;
const maxNoteCharacters = 120;

type Preference = { readonly kind: string; readonly quote: string };

/** The preferences a dish can clash with: what the traveller eats, and what they said to avoid. */
export function dietPreferences(preferences: readonly Preference[]): Preference[] {
  return preferences.filter(({ kind }) => kind === "diet" || kind === "avoid");
}

export type DishConflictRequest = {
  readonly state: { readonly preferences: readonly Preference[] };
  readonly questions: Readonly<Record<string, NoulQuestion>>;
  /** Question ID → dish ID. */
  readonly asked: ReadonlyMap<string, string>;
};

/** One question a dish, at most 32 (a city's catalog holds fewer); none without a diet preference. */
export function dishConflictRequest(dishes: readonly CatalogDish[], preferences: readonly Preference[]): DishConflictRequest {
  const diet = dietPreferences(preferences);
  const asked = new Map<string, string>();
  const questions: Record<string, NoulQuestion> = {};
  if (diet.length === 0) return { state: { preferences: [] }, questions, asked };
  for (const dish of dishes.slice(0, questionsPerRequest)) {
    const id = `d${asked.size + 1}`;
    asked.set(id, dish.id);
    questions[id] = {
      type: "noul",
      instructions: `菜：${dish.name}（${dish.summary.slice(0, maxNoteCharacters)}）。`
        + "这道菜和旅行者的饮食偏好或忌口冲突吗？例如不吃辣、不吃牛肉或猪肉、吃素、过敏。只看偏好里写到的，没写到的不算冲突。",
    };
  }
  return { state: { preferences: diet.map(({ kind, quote }) => ({ kind, quote: quote.slice(0, 160) })) }, questions, asked };
}

/** The dishes to leave out, or null when any answer is missing or not a probability. */
export function readDishConflicts(
  asked: ReadonlyMap<string, string>,
  answers: ReadonlyMap<string, DecisionAnswer>,
  conflictMin: number,
): ReadonlySet<string> | null {
  const leftOut = new Set<string>();
  for (const [questionId, dishId] of asked) {
    const answer = answers.get(questionId);
    if (!answer || answer.type !== "noul") return null;
    if (answer.noul >= conflictMin) leftOut.add(dishId);
  }
  return leftOut;
}

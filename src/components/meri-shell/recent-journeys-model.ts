import { shortPlaceName } from "@/domain/location/short-place-name";
import { splitRequested } from "@/domain/plan/plan-draft";
import type { JourneySummary } from "@/platform/persistence/journey-summary-repository";

/**
 * A card's title (C1, 2026-11-29): the saved cities by their short names, 大理 · 迪庆, so it fits
 * the smaller card; a province saved without a city by its own name; otherwise the destination text.
 */
export function journeyCardTitle(journey: Pick<JourneySummary, "destination" | "destinationAreas">): string | null {
  const places = journey.destinationAreas.flatMap(({ province, places: cities }) =>
    cities.length > 0
      // The one area the traveller named in a city is its title: 敦煌, not 酒泉 (C2, 2026-11-30).
      ? cities.map(({ name, spots }) => {
        const { areas } = splitRequested(spots, name);
        return shortPlaceName(areas.length === 1 ? areas[0] : name);
      })
      : [shortPlaceName(province.replace(/省$/u, ""))]);
  return places.length > 0 ? places.join(" · ") : journey.destination;
}

export function recentJourneysForHome(journeys: readonly JourneySummary[]): JourneySummary[] {
  return journeys.slice(0, 5);
}

export function visibleRecentJourneys(
  journeys: readonly JourneySummary[],
  deletedIds: readonly string[],
): JourneySummary[] {
  return journeys.filter((journey) => !deletedIds.includes(journey.id));
}

export function recentJourneyIndexAfterStep(
  count: number,
  selectedIndex: number,
  step: -1 | 1,
): number {
  if (count <= 1) return 0;
  return (selectedIndex + step + count) % count;
}

export function shouldOpenJourneyCard(
  selectedIndex: number,
  cardIndex: number,
  wasDragged: boolean,
): boolean {
  return !wasDragged && selectedIndex === cardIndex;
}

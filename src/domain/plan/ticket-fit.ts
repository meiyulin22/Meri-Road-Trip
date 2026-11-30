import { shortPlaceName } from "@/domain/location/short-place-name";

import { type DaySlot, maxStopsPerDay, type PlanDay, type PlanDraft, type PlanStop } from "./plan-draft";
import type { TransferLeg } from "./transfer-legs";

/**
 * The days fitted to the tickets (C2, 2026-11-30). The days are drafted before or beside the transport,
 * so they could not know when the traveller actually arrives or leaves: the samples had 莫高窟 in the
 * morning of a day whose flight landed at 15:45. Once the transport is chosen, code reads each leg's
 * picked train, flight or drive: on the day of arriving, a stop in a slot that starts before the
 * traveller can be there moves to a later slot of the same day, or leaves the day; on the way home, a
 * stop in a slot that ends after they must leave moves earlier, or leaves. A museum is never moved into
 * the evening. Each changed day keeps a note the page shows. No model call: the facts are the tickets.
 */

/** When a slot can start at the latest and when it ends, in minutes after midnight. */
const slotStartsBy: Readonly<Record<DaySlot, number>> = { morning: 10 * 60 + 30, afternoon: 16 * 60, evening: 20 * 60 + 30 };
const slotEnds: Readonly<Record<DaySlot, number>> = { morning: 12 * 60, afternoon: 17 * 60 + 30, evening: 21 * 60 };
const slotOrder: readonly DaySlot[] = ["morning", "afternoon", "evening"];

/** From the station or airport to the first sight, and from the last sight to the departure. */
const afterArrivalMinutes = 60;
const beforeTrainMinutes = 60;
const beforeFlightMinutes = 120;
/** A drive with no departure time is assumed to leave at eight. */
const driveLeavesAt = 8 * 60;

export type TicketFit = {
  readonly day: number;
  /** Clock time the traveller arrives that day, or null. */
  readonly arrives: string | null;
  /** Clock time the traveller leaves that day, or null. */
  readonly departs: string | null;
  /** Stops moved to another slot of the same day. */
  readonly moved: readonly string[];
  /** Stops that no longer fit the day. */
  readonly dropped: readonly string[];
  /** Stops that no longer fit the day, taken by another day in the same city with room. */
  readonly relocated?: readonly { readonly spotId: string; readonly day: number }[];
};

const minutesOf = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
const clockOf = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** The picked way of travelling's times: departure, arrival and how many days later it arrives. */
export function pickedTimes(leg: TransferLeg): { departs: number | null; arrives: number; dayOffset: number; flight: boolean } | null {
  const pick = leg.recommendation;
  if (!pick) return null;
  if (pick.mode === "train") {
    const train = leg.trains?.options.find(({ code }) => code === pick.trainCode);
    return train ? { departs: minutesOf(train.departs), arrives: minutesOf(train.arrives), dayOffset: train.arriveDayOffset, flight: false } : null;
  }
  if (pick.mode === "flight") {
    const flight = leg.flights?.options.find(({ flightNo }) => flightNo === pick.flightNo);
    return flight ? { departs: minutesOf(flight.departs), arrives: minutesOf(flight.arrives), dayOffset: flight.arriveDayOffset, flight: true } : null;
  }
  if (pick.mode === "air_rail") {
    const journey = leg.airRail?.options.find(({ code }) => code === pick.airRailCode);
    return journey ? { departs: minutesOf(journey.departs), arrives: minutesOf(journey.arrives), dayOffset: journey.arriveDayOffset, flight: true } : null;
  }
  if (leg.estimate.status !== "estimated") return null;
  const end = driveLeavesAt + leg.estimate.durationMinutes;
  return { departs: null, arrives: end % (24 * 60), dayOffset: Math.floor(end / (24 * 60)), flight: false };
}

type Fitted = { stops: PlanStop[]; moved: string[]; dropped: string[] };

/** Moves each stop out of a slot it cannot use into the nearest usable slot in `direction`, or drops it. */
function refit(stops: readonly PlanStop[], usable: (slot: DaySlot) => boolean, direction: 1 | -1): Fitted {
  const moved: string[] = [];
  const dropped: string[] = [];
  const result: PlanStop[] = [];
  for (const stop of stops) {
    if (usable(stop.slot)) {
      result.push(stop);
      continue;
    }
    const from = slotOrder.indexOf(stop.slot);
    const later = slotOrder.filter((slot, index) => (direction === 1 ? index > from : index < from) && usable(slot));
    // Never into the evening from the day: sights close, the evening is for night markets and walks.
    const target = (direction === 1 ? later : [...later].reverse()).find((slot) => slot !== "evening");
    if (target) {
      result.push({ ...stop, slot: target, anchor: null });
      moved.push(stop.spotId);
    } else {
      dropped.push(stop.spotId);
    }
  }
  // The day stays in slot order after moves.
  result.sort((left, right) => slotOrder.indexOf(left.slot) - slotOrder.indexOf(right.slot));
  return { stops: result, moved, dropped };
}

/**
 * A travel day's title rewritten when it no longer fits (C2, 2026-11-30): the model titled the day
 * 「莫高窟与敦煌千年史」 before the fit moved 莫高窟 to the next day. When the title names a sight that left
 * the day, or nothing is left before evening, code titles it from what the day now holds: 抵达敦煌 ·
 * 沙洲夜市, or 西安城墙 · 返程. A title that still fits stays, and without names nothing changes.
 */
export function retitled(
  days: readonly PlanDay[], fits: readonly TicketFit[],
  options: { readonly names?: ReadonlyMap<string, string>; readonly locale?: "zh" | "en" },
): PlanDay[] {
  const names = options.names;
  if (!names) return [...days];
  const zh = (options.locale ?? "zh") === "zh";
  return days.map((day) => {
    const fit = fits.find(({ day: number }) => number === day.day);
    if (!fit) return day;
    // What left the day: dropped, or taken by another day.
    const gone = [...fit.dropped, ...(fit.relocated ?? []).map(({ spotId }) => spotId)].flatMap((spotId) => names.get(spotId) ?? []);
    const daytime = day.stops.some(({ slot }) => slot !== "evening");
    const stale = gone.some((name) => (day.theme ?? "").includes(name));
    if (!stale && (daytime || gone.length === 0)) return day;
    const left = day.stops.flatMap(({ spotId }) => names.get(spotId) ?? []);
    // A named county-level city (敦煌市) names the place; a district (雁塔区) does not, the city does.
    const place = shortPlaceName(day.focus && /市$/u.test(day.focus) ? day.focus : day.city);
    const theme = fit.departs !== null && fit.arrives === null
      ? (zh ? `${left.length ? left.join("、") : place} · 返程` : `${left.length ? left.join(", ") : place} · heading home`)
      : (zh ? `抵达${place}${left.length ? ` · ${left.join("、")}` : ""}` : `Arriving in ${place}${left.length ? ` · ${left.join(", ")}` : ""}`);
    return { ...day, theme };
  });
}

/** The draft with every travel day fitted to its leg's times, and a note for each day changed. */
export function fitDaysToTickets(
  draft: PlanDraft,
  options: { readonly names?: ReadonlyMap<string, string>; readonly locale?: "zh" | "en" } = {},
): { draft: PlanDraft; fits: TicketFit[] } {
  const transfers = draft.transfers ?? [];
  let days: PlanDay[] = [...draft.days];
  const fits = new Map<number, { arrives: string | null; departs: string | null; moved: string[]; dropped: string[] }>();
  const note = (day: number) => {
    const known = fits.get(day) ?? { arrives: null, departs: null, moved: [], dropped: [] };
    fits.set(day, known);
    return known;
  };

  for (const leg of transfers) {
    const times = pickedTimes(leg);
    if (!times) continue;
    if (leg.kind === "outbound" || leg.kind === "between") {
      // Days spent travelling before the arrival day have no time at their destination.
      for (let offset = 0; offset < times.dayOffset; offset += 1) {
        const day = leg.day + offset;
        days = days.map((item) => {
          if (item.day !== day || item.stops.length === 0) return item;
          note(day).dropped.push(...item.stops.map(({ spotId }) => spotId));
          return { ...item, stops: [] };
        });
      }
      const day = leg.day + times.dayOffset;
      const ready = times.arrives + afterArrivalMinutes;
      days = days.map((item) => {
        if (item.day !== day) return item;
        const fitted = refit(item.stops, (slot) => ready <= slotStartsBy[slot], 1);
        if (fitted.moved.length === 0 && fitted.dropped.length === 0) return item;
        const entry = note(day);
        entry.arrives = clockOf(times.arrives);
        entry.moved.push(...fitted.moved);
        entry.dropped.push(...fitted.dropped);
        return { ...item, stops: fitted.stops };
      });
    } else if (leg.kind === "return" && times.departs !== null) {
      const cutoff = times.departs - (times.flight ? beforeFlightMinutes : beforeTrainMinutes);
      days = days.map((item) => {
        if (item.day !== leg.day) return item;
        const fitted = refit(item.stops, (slot) => slotEnds[slot] <= cutoff, -1);
        if (fitted.moved.length === 0 && fitted.dropped.length === 0) return item;
        const entry = note(leg.day);
        entry.departs = clockOf(times.departs ?? 0);
        entry.moved.push(...fitted.moved);
        entry.dropped.push(...fitted.dropped);
        return { ...item, stops: fitted.stops };
      });
    }
  }

  if (fits.size === 0) return { draft, fits: [] };

  // A stop that left its travel day goes to another day in the same city with room, as a person would
  // move 莫高窟 to the next 敦煌 day rather than skip it; never onto a travel day that was itself fitted.
  const relocated = new Map<number, { spotId: string; day: number }[]>();
  for (const [dayNumber, fit] of fits) {
    const from = days.find(({ day }) => day === dayNumber);
    if (!from) continue;
    const kept: string[] = [];
    for (const spotId of fit.dropped) {
      const original = draft.days.find(({ day }) => day === dayNumber)?.stops.find((stop) => stop.spotId === spotId);
      const target = days
        .filter((day) => day.day !== dayNumber && day.city === from.city && !fits.has(day.day) && day.stops.length < maxStopsPerDay)
        .sort((left, right) => left.stops.length - right.stops.length || Math.abs(left.day - dayNumber) - Math.abs(right.day - dayNumber))[0];
      if (!target || !original) {
        kept.push(spotId);
        continue;
      }
      const slot: DaySlot = original.slot === "evening" ? "evening" : target.stops.some(({ slot: used }) => used === "morning") ? "afternoon" : "morning";
      days = days.map((day) => (day.day === target.day
        ? { ...day, stops: [...day.stops, { ...original, slot, anchor: null }].sort((left, right) => slotOrder.indexOf(left.slot) - slotOrder.indexOf(right.slot)) }
        : day));
      relocated.set(dayNumber, [...(relocated.get(dayNumber) ?? []), { spotId, day: target.day }]);
    }
    fit.dropped = kept;
  }
  const kept = new Map(days.map((day) => [day.day, day.stops.map(({ spotId }) => spotId)]));
  // A drive leg between two stops stays only while they still follow each other that day.
  const legs = draft.legs?.filter(({ day, fromSpotId, toSpotId }) => {
    const order = kept.get(day) ?? [];
    const at = order.indexOf(fromSpotId);
    return at >= 0 && order[at + 1] === toSpotId;
  });
  // A stop moved to another day keeps its check there, marked as moved from its travel day.
  const movedTo = new Map([...relocated].flatMap(([from, items]) => items.map(({ spotId, day }) => [`${from}|${spotId}`, day] as const)));
  const checks = draft.checks
    ?.map((check) => {
      const to = movedTo.get(`${check.day}|${check.spotId}`);
      return to === undefined ? check : { ...check, day: to, movedFrom: check.day };
    })
    .filter(({ day, spotId }) => (kept.get(day) ?? []).includes(spotId));
  const result: TicketFit[] = [...fits].sort(([left], [right]) => left - right)
    .map(([day, fit]) => ({ day, ...fit, ...(relocated.has(day) ? { relocated: relocated.get(day) } : {}) }));
  days = retitled(days, result, options);
  return {
    draft: { ...draft, days, ...(legs ? { legs } : {}), ...(checks ? { checks } : {}), ticketFits: result },
    fits: result,
  };
}

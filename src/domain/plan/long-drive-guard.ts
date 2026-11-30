import type { TransferLeg } from "./transfer-legs";

/**
 * A long drive is not a pick when a train or flight was found (C2, 2026-11-30). Live, the north-west
 * sample was told to drive 18 hours from 敦煌 to 西安 because the one flight left at 16:35, outside the
 * morning a change of city prefers. A person would take that flight and see less that day. So when a
 * leg's recommendation is to drive longer than this and the leg has any train, flight or flight-then-
 * train, code takes the quickest of them instead and says why. Departure hours are a preference,
 * never a reason to drive all day.
 */
export const longDriveMinutes = 6 * 60;

type Option = { readonly mode: "train" | "flight" | "air_rail"; readonly code: string; readonly durationMinutes: number; readonly departs: string; readonly arrives: string };

const hours = (minutes: number) => Math.round(minutes / 6) / 10;

/** The leg with the drive replaced, or the leg as it was when its pick is not a long drive or nothing else was found. */
export function withoutLongDrive(leg: TransferLeg, locale: "zh" | "en"): TransferLeg {
  const pick = leg.recommendation;
  if (!pick || pick.mode !== "drive" || pick.by === "traveller") return leg;
  if (leg.estimate.status !== "estimated" || leg.estimate.durationMinutes <= longDriveMinutes) return leg;
  const options: Option[] = [
    ...(leg.trains?.options ?? []).map((train) => ({ mode: "train" as const, code: train.code, durationMinutes: train.durationMinutes, departs: train.departs, arrives: train.arrives })),
    ...(leg.flights?.options ?? []).map((flight) => ({ mode: "flight" as const, code: flight.flightNo, durationMinutes: flight.durationMinutes, departs: flight.departs, arrives: flight.arrives })),
    ...(leg.airRail?.options ?? []).map((journey) => ({ mode: "air_rail" as const, code: journey.code, durationMinutes: journey.durationMinutes, departs: journey.departs, arrives: journey.arrives })),
  ];
  const quickest = [...options].sort((left, right) => left.durationMinutes - right.durationMinutes || left.departs.localeCompare(right.departs))[0];
  if (!quickest) return leg;
  const drive = hours(leg.estimate.durationMinutes);
  const words = { train: locale === "zh" ? "火车" : "train", flight: locale === "zh" ? "航班" : "flight", air_rail: locale === "zh" ? "飞机转火车" : "flight and train" }[quickest.mode];
  const reason = locale === "zh"
    ? `开车要约 ${drive} 小时，改坐${words} ${quickest.code}（${quickest.departs} 出发，${quickest.arrives} 到），晚点到也比开一整天车好，当天少安排一些`
    : `Driving takes about ${drive} hours; ${words} ${quickest.code} (${quickest.departs}–${quickest.arrives}) is better even arriving late, with less planned that day`;
  return {
    ...leg,
    recommendation: {
      mode: quickest.mode,
      trainCode: quickest.mode === "train" ? quickest.code : null,
      flightNo: quickest.mode === "flight" ? quickest.code : null,
      ...(quickest.mode === "air_rail" ? { airRailCode: quickest.code } : {}),
      reason,
      by: "code",
    },
  };
}

/** Arriving before this, after midnight, is no arrival a person would choose (C2: a train landing at 03:19). */
const earliestArrival = 6 * 60;

const minutesOf = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));

/**
 * A pick that arrives between midnight and six becomes the quickest train, flight or flight-then-train
 * that arrives at a sane hour, when the leg has one; said by code. The traveller's own choice stays,
 * and so does the pick when nothing better was found.
 */
export function withoutNightArrival(leg: TransferLeg, locale: "zh" | "en"): TransferLeg {
  const pick = leg.recommendation;
  if (!pick || pick.mode === "drive" || pick.by === "traveller") return leg;
  const options: Option[] = [
    ...(leg.trains?.options ?? []).map((train) => ({ mode: "train" as const, code: train.code, durationMinutes: train.durationMinutes, departs: train.departs, arrives: train.arrives })),
    ...(leg.flights?.options ?? []).map((flight) => ({ mode: "flight" as const, code: flight.flightNo, durationMinutes: flight.durationMinutes, departs: flight.departs, arrives: flight.arrives })),
    ...(leg.airRail?.options ?? []).map((journey) => ({ mode: "air_rail" as const, code: journey.code, durationMinutes: journey.durationMinutes, departs: journey.departs, arrives: journey.arrives })),
  ];
  const picked = options.find(({ mode, code }) => mode === pick.mode
    && code === (mode === "train" ? pick.trainCode : mode === "flight" ? pick.flightNo : pick.airRailCode));
  if (!picked || minutesOf(picked.arrives) >= earliestArrival) return leg;
  const better = options.filter(({ arrives }) => minutesOf(arrives) >= earliestArrival)
    .sort((left, right) => left.durationMinutes - right.durationMinutes || left.departs.localeCompare(right.departs))[0];
  if (!better) return leg;
  const words = { train: locale === "zh" ? "火车" : "train", flight: locale === "zh" ? "航班" : "flight", air_rail: locale === "zh" ? "飞机转火车" : "flight and train" }[better.mode];
  const reason = locale === "zh"
    ? `${picked.code} 凌晨 ${picked.arrives} 才到，换成${words} ${better.code}（${better.departs} 出发，${better.arrives} 到）`
    : `${picked.code} arrives at ${picked.arrives} in the night; ${words} ${better.code} (${better.departs}–${better.arrives}) instead`;
  return {
    ...leg,
    recommendation: {
      mode: better.mode,
      trainCode: better.mode === "train" ? better.code : null,
      flightNo: better.mode === "flight" ? better.code : null,
      ...(better.mode === "air_rail" ? { airRailCode: better.code } : {}),
      reason,
      by: "code",
    },
  };
}

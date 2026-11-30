import type { ChoiceQuestion, DecisionAnswer, DecisionQuestion, NoulQuestion } from "@/domain/decision/typed-decision";

import type { AirRailOption, FlightOption, TrainOption, TransferKind } from "./transfer-legs";

/**
 * Picking a ticket for each leg with a typed decision (Jev, phase 1, agreed with merlin 2026-11-29).
 * The transport agent (Kimi) has searched; code builds each leg's candidates and computes every
 * number a pick rests on (times, fares, the difference to the quickest and cheapest). Jev only
 * chooses a candidate ID per leg and, on a leg where the traveller may be asked, says how likely the
 * preferences already settle it for the train. Code checks the answer and writes the reason from the
 * candidate's own fields. When Jev is unsure, or its answer does not fit, the caller asks Kimi as
 * before. "Facts are missing" is not Jev's to say: the search statuses already tell code that.
 */

/** One leg as the decision sees it, built by the transport agent from what was found. */
export type TicketLeg = {
  /** The leg's position among the legs the agent worked on: the `leg` of a pick. */
  readonly at: number;
  readonly kind: TransferKind;
  readonly from: string;
  readonly to: string;
  readonly date: string;
  /** When to leave, HH:00-HH:00: every listed train already leaves inside it. */
  /** When the day would like the leg to leave; a preference, not a rule (C2, 2026-11-30). */
  readonly preferredDepartureHours: string;
  readonly driveMinutes: number | null;
  /** The traveller's choice, for setting off and heading home; null when it does not bind the leg. */
  readonly boundTo: "train" | "flight" | null;
  /** The traveller chose the train, the quickest takes over 12 hours and a flight was found. */
  readonly askable: boolean;
  readonly trains: readonly TrainOption[];
  readonly flights: readonly FlightOption[];
  readonly airRail: readonly AirRailOption[];
};

/** A pick in the shape the transport agent's own pick has, so code checks both the same way. */
export type TicketPick = {
  readonly leg: number;
  readonly mode: "train" | "flight" | "air_rail" | "drive";
  readonly trainCode: string | null;
  readonly flightNo: string | null;
  readonly airRailCode: string | null;
  readonly reason: string;
  readonly askTraveller: boolean | null;
};

export type TicketThresholds = {
  /** A leg's pick is kept only at or above this probability; below, Kimi decides the trip's legs. */
  readonly minPickConfidence: number;
  /**
   * How likely the preferences already say "keep the train": at or above the upper bound the
   * traveller is not asked, at or below the lower bound they are, in between Kimi decides.
   */
  readonly keepTrainBand: readonly [number, number];
};

/** Starting points before the frozen-sample evaluation sets them (2026-11-29). */
export const defaultTicketThresholds: TicketThresholds = { minPickConfidence: 0.7, keepTrainBand: [0.35, 0.65] };

/** As many of each kind as Kimi's pick sees, so the two are compared on the same lists. */
const listed = { trains: 8, flights: 8, airRail: 6 } as const;

type Candidate = {
  readonly id: string;
  readonly pick: Pick<TicketPick, "mode" | "trainCode" | "flightNo" | "airRailCode">;
  readonly minutes: number;
  readonly yuan: number | null;
  readonly facts: Record<string, unknown>;
  readonly reason: string;
};

function duration(minutes: number, zh: boolean): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (zh) return hours === 0 ? `${rest} 分钟` : rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分`;
  return hours === 0 ? `${rest} min` : rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

const arrival = (arrives: string, nextDay: boolean, zh: boolean) => `${arrives}${nextDay ? (zh ? "（次日）" : " (next day)") : ""}`;

function cheapestSeat(train: TrainOption): number | null {
  return train.seats.reduce<number | null>((low, { price }) => price === null ? low : low === null ? price : Math.min(low, price), null);
}

function trainCandidate(train: TrainOption, at: number, zh: boolean): Candidate {
  const yuan = cheapestSeat(train);
  const next = train.arriveDayOffset > 0;
  const change = train.change ? (zh ? `，在${train.change.city}换乘（等 ${train.change.waitMinutes} 分钟）` : `, changing at ${train.change.city} (${train.change.waitMinutes} min)`) : "";
  return {
    id: `t${at}`,
    pick: { mode: "train", trainCode: train.code, flightNo: null, airRailCode: null },
    minutes: train.durationMinutes,
    yuan,
    facts: {
      mode: "火车", code: train.code, departs: train.departs, arrives: train.arrives, nextDay: next, minutes: train.durationMinutes,
      cheapestYuan: yuan, ...(train.change ? { changeCity: train.change.city, waitMinutes: train.change.waitMinutes } : { direct: true }),
    },
    reason: zh
      ? `${train.code} ${train.departs} 出发，${arrival(train.arrives, next, zh)} 到，${duration(train.durationMinutes, zh)}${yuan === null ? "" : `，¥${yuan} 起`}${change}`
      : `${train.code} leaves ${train.departs}, arrives ${arrival(train.arrives, next, zh)}, ${duration(train.durationMinutes, zh)}${yuan === null ? "" : `, from ¥${yuan}`}${change}`,
  };
}

function flightCandidate(flight: FlightOption, at: number, zh: boolean): Candidate {
  const next = flight.arriveDayOffset > 0;
  const via = flight.change
    ? (zh ? `，在${flight.change.city}转机（等 ${flight.change.waitMinutes} 分钟）` : `, changing at ${flight.change.city} (${flight.change.waitMinutes} min)`)
    : flight.stopCity ? (zh ? `，经停${flight.stopCity}` : `, stopping at ${flight.stopCity}`) : "";
  return {
    id: `f${at}`,
    pick: { mode: "flight", trainCode: null, flightNo: flight.flightNo, airRailCode: null },
    minutes: flight.durationMinutes,
    yuan: flight.price,
    facts: {
      mode: "飞机", flightNo: flight.flightNo, departs: flight.departs, arrives: flight.arrives, nextDay: next, minutes: flight.durationMinutes,
      fareYuan: flight.price, stopCity: flight.stopCity,
      ...(flight.change ? { changeCity: flight.change.city, waitMinutes: flight.change.waitMinutes, otherAirport: !flight.change.sameAirport } : { direct: flight.stopCity === null }),
    },
    reason: zh
      ? `${flight.flightNo} ${flight.departs} 起飞，${arrival(flight.arrives, next, zh)} 到，${duration(flight.durationMinutes, zh)}，¥${flight.price}${via}`
      : `${flight.flightNo} leaves ${flight.departs}, lands ${arrival(flight.arrives, next, zh)}, ${duration(flight.durationMinutes, zh)}, ¥${flight.price}${via}`,
  };
}

function airRailCandidate(journey: AirRailOption, at: number, zh: boolean): Candidate {
  const next = journey.arriveDayOffset > 0;
  return {
    id: `r${at}`,
    pick: { mode: "air_rail", trainCode: null, flightNo: null, airRailCode: journey.code },
    minutes: journey.durationMinutes,
    yuan: journey.price,
    facts: {
      mode: "飞机转火车", code: journey.code, changeCity: journey.city, departs: journey.departs, arrives: journey.arrives, nextDay: next,
      minutes: journey.durationMinutes, waitMinutes: journey.waitMinutes, fareYuan: journey.price,
    },
    reason: zh
      ? `飞到${journey.city}再转火车（${journey.code}），${journey.departs} 出发，${arrival(journey.arrives, next, zh)} 到，共 ${duration(journey.durationMinutes, zh)}${journey.price === null ? "" : `，约 ¥${journey.price}`}`
      : `Fly to ${journey.city} and take the train on (${journey.code}), leaving ${journey.departs}, arriving ${arrival(journey.arrives, next, zh)}, ${duration(journey.durationMinutes, zh)} in all${journey.price === null ? "" : `, about ¥${journey.price}`}`,
  };
}

/**
 * The leg's candidates, as the existing checks would accept them: only the traveller's kind when the
 * leg is bound and one was found (asked legs are not bound, so both kinds stay); a drive only between
 * cities on an unbound leg. Each carries what code computed: minutes and yuan more than the quickest
 * and the cheapest, and on a change of city whether it arrives by 16:00.
 */
export function ticketCandidates(leg: TicketLeg, locale: "zh" | "en"): Candidate[] {
  const zh = locale === "zh";
  const bound = leg.askable ? null : leg.boundTo;
  const trains = bound === "flight" && leg.flights.length > 0 ? [] : leg.trains.slice(0, listed.trains);
  const flights = bound === "train" && leg.trains.length > 0 ? [] : leg.flights.slice(0, listed.flights);
  const airRail = bound !== null && (bound === "train" ? leg.trains.length > 0 : leg.flights.length > 0) ? [] : leg.airRail.slice(0, listed.airRail);
  const raw = [
    ...trains.map((train, at) => trainCandidate(train, at + 1, zh)),
    ...flights.map((flight, at) => flightCandidate(flight, at + 1, zh)),
    ...airRail.map((journey, at) => airRailCandidate(journey, at + 1, zh)),
  ];
  if (leg.kind === "between" && bound === null && leg.driveMinutes !== null) {
    raw.push({
      id: "drive",
      pick: { mode: "drive", trainCode: null, flightNo: null, airRailCode: null },
      minutes: leg.driveMinutes,
      yuan: null,
      facts: { mode: "开车", minutes: leg.driveMinutes },
      reason: zh ? `开车约 ${duration(leg.driveMinutes, zh)}` : `About ${duration(leg.driveMinutes, zh)} by car`,
    });
  }
  const quickest = Math.min(...raw.map(({ minutes }) => minutes));
  const priced = raw.flatMap(({ yuan }) => (yuan === null ? [] : [yuan]));
  const cheapest = priced.length > 0 ? Math.min(...priced) : null;
  return raw.map((candidate) => ({
    ...candidate,
    facts: {
      ...candidate.facts,
      minutesMoreThanQuickest: candidate.minutes - quickest,
      ...(cheapest !== null && candidate.yuan !== null ? { yuanMoreThanCheapest: candidate.yuan - cheapest } : {}),
      ...(leg.kind === "between" && candidate.id !== "drive" ? { arrivesBy16: !candidate.facts.nextDay && String(candidate.facts.arrives) <= "16:00" } : {}),
    },
  }));
}

const kindWords: Record<TransferKind, string> = { outbound: "出发", between: "城市之间", return: "回程" };

function choiceQuestion(leg: TicketLeg, candidates: readonly Candidate[]): ChoiceQuestion {
  return {
    type: "choice",
    instructions: [
      `为这段路选一个最合适的走法（${kindWords[leg.kind]}：${leg.from}→${leg.to}，${leg.date}，希望的出发时段 ${leg.preferredDepartureHours}，可以不在这个时段）。`
        + "能坐火车或飞机就不要开很久的车：晚一点到也比开一整天车好。不要选凌晨 0 点到 6 点到达的，除非没有别的。",
      "只看候选里给出的时间和票价；旅行者的偏好只当提示。",
      "换城市那天下午才开始游览，16:00 前到就可以。城市之间，火车比开车快或差不多时优先火车；直达优先于换乘。",
      "路程长时，飞机通常比在火车上待一整天好。",
    ].join(""),
    criteria: Object.fromEntries(candidates.map(({ id, facts }) => [id, facts])),
  };
}

function keepTrainQuestion(leg: TicketLeg): NoulQuestion {
  const hours = Math.round(Math.min(...leg.trains.map(({ durationMinutes }) => durationMinutes)) / 60);
  return {
    type: "noul",
    instructions: `旅行者原本选了火车，但${leg.from}→${leg.to}最快的火车要约 ${hours} 小时，也查到了航班。`
      + "旅行者的偏好是否已经明确表示宁愿坐火车（比如想坐卧铺、怕坐飞机、喜欢坐火车）？",
  };
}

export type TicketRequest = {
  readonly state: { readonly preferences: readonly string[] };
  readonly questions: Readonly<Record<string, DecisionQuestion>>;
  /** Each leg's candidates; a leg with one candidate is decided by code and asks nothing. */
  readonly candidates: ReadonlyMap<number, readonly Candidate[]>;
};

export const choiceId = (at: number) => `leg${at}`;
export const keepTrainId = (at: number) => `leg${at}_keep_train`;

/**
 * One request for all legs. `mustAsk`: no preference mentions trains or flying, so code asks on every
 * askable leg anyway (1.2112) and Jev is not asked about it.
 */
export function ticketRequest(legs: readonly TicketLeg[], preferences: readonly string[], locale: "zh" | "en", mustAsk: boolean): TicketRequest {
  const candidates = new Map(legs.map((leg) => [leg.at, ticketCandidates(leg, locale)] as const));
  const questions: Record<string, DecisionQuestion> = {};
  for (const leg of legs) {
    const listedHere = candidates.get(leg.at) ?? [];
    if (listedHere.length >= 2) questions[choiceId(leg.at)] = choiceQuestion(leg, listedHere);
    if (leg.askable && !mustAsk) questions[keepTrainId(leg.at)] = keepTrainQuestion(leg);
  }
  return {
    // The same quotes Kimi's pick sees, so the two are compared fairly.
    state: { preferences: preferences.slice(0, 10).map((quote) => quote.slice(0, 160)) },
    questions,
    candidates,
  };
}

export type TicketDecision =
  | { readonly ok: true; readonly picks: readonly TicketPick[]; readonly lowestConfidence: number | null }
  | { readonly ok: false; readonly reason: "low_confidence" | "invalid_answer" | "ask_uncertain"; readonly leg: number };

/**
 * Jev's answers as picks, or why Kimi should decide instead: a pick below the confidence threshold,
 * an answer that names no candidate, or a "keep the train?" probability inside the uncertain band.
 * Whether to ask the traveller is a trade-off for them; Jev being unsure is not, and goes to Kimi.
 */
export function readTicketAnswers(
  legs: readonly TicketLeg[],
  request: TicketRequest,
  answers: ReadonlyMap<string, DecisionAnswer>,
  thresholds: TicketThresholds,
  mustAsk: boolean,
): TicketDecision {
  const picks: TicketPick[] = [];
  let lowestConfidence: number | null = null;
  for (const leg of legs) {
    const listedHere = request.candidates.get(leg.at) ?? [];
    if (listedHere.length === 0) continue;
    let chosen = listedHere[0];
    if (listedHere.length >= 2) {
      const answer = answers.get(choiceId(leg.at));
      const found = answer?.type === "choice" ? listedHere.find(({ id }) => id === answer.choice) : undefined;
      if (!answer || answer.type !== "choice" || !found) return { ok: false, reason: "invalid_answer", leg: leg.at };
      if (answer.confidence < thresholds.minPickConfidence) return { ok: false, reason: "low_confidence", leg: leg.at };
      lowestConfidence = lowestConfidence === null ? answer.confidence : Math.min(lowestConfidence, answer.confidence);
      chosen = found;
    }
    let askTraveller: boolean | null = null;
    if (leg.askable) {
      if (mustAsk) {
        askTraveller = true;
      } else {
        const answer = answers.get(keepTrainId(leg.at));
        if (!answer || answer.type !== "noul") return { ok: false, reason: "invalid_answer", leg: leg.at };
        const [low, high] = thresholds.keepTrainBand;
        if (answer.noul > low && answer.noul < high) return { ok: false, reason: "ask_uncertain", leg: leg.at };
        askTraveller = answer.noul <= low;
      }
    }
    picks.push({ leg: leg.at, ...chosen.pick, reason: chosen.reason, askTraveller });
  }
  return { ok: true, picks, lowestConfidence };
}

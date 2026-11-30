import type { ChoiceQuestion, DecisionAnswer } from "@/domain/decision/typed-decision";

import { type HotelOption, maxStayReasonLength } from "./stays";

/**
 * Picking a hotel for each city stay with a typed decision (Jev, J1, 2026-11-29). Only when the
 * traveller gave a lodging preference, as for Kimi's pick: code lists the hotels RollingGo returned
 * with what it computed (fare and distance more than the cheapest and the nearest), Jev chooses one
 * per stay, and code writes the reason from the hotel's own fields. Unsure or failing, Kimi picks.
 */

export type StayChoice = {
  readonly city: string;
  /** What the stay was searched near: a spot, a guides' stay area or the city. */
  readonly near: string;
  readonly nights: number;
  readonly hotels: readonly HotelOption[];
};

export type StayPreference = { readonly kind: string; readonly quote: string };

/** At most this many hotels a stay are listed to Jev; a search returns fewer as a rule. */
/**
 * Hotels a Jev question lists. Jev expands each candidate with every other one (2026-11-30: a stay with
 * 20 hotels went past its 32,768-token limit), so it gets the first eight; Kimi's fallback still sees all.
 */
const listedHotels = 8;

const hotelId = (hotel: HotelOption) => `h${hotel.id}`;
const stayQuestionId = (at: number) => `stay${at}`;

function money(price: NonNullable<HotelOption["pricePerNight"]>): string {
  return price.currency === "CNY" ? `¥${price.amount}` : `${price.currency} ${price.amount}`;
}

function distance(metres: number, zh: boolean): string {
  if (metres < 1_000) return zh ? `${Math.round(metres / 10) * 10} 米` : `${Math.round(metres / 10) * 10} m`;
  return zh ? `${(metres / 1_000).toFixed(1)} 公里` : `${(metres / 1_000).toFixed(1)} km`;
}

/** The reason under the pick, from the hotel's own fields only: stars, the night's rate, the distance. */
export function stayReason(hotel: HotelOption, near: string, locale: "zh" | "en"): string {
  const zh = locale === "zh";
  const parts = [
    ...(hotel.star === null ? [] : [zh ? `${hotel.star} 星` : `${hotel.star}-star`]),
    ...(hotel.pricePerNight === null ? [] : [zh ? `每晚约 ${money(hotel.pricePerNight)}` : `about ${money(hotel.pricePerNight)} a night`]),
    ...(hotel.distanceM === null ? [] : [zh ? `离${near}约 ${distance(hotel.distanceM, zh)}` : `about ${distance(hotel.distanceM, zh)} from ${near}`]),
  ];
  const reason = zh ? `按你的住宿偏好挑的：${parts.join("，")}` : `Picked for your lodging preferences: ${parts.join(", ")}`;
  return reason.length > maxStayReasonLength ? `${reason.slice(0, maxStayReasonLength - 1)}…` : reason;
}

function hotelFacts(hotel: HotelOption, cheapest: number | null, nearest: number | null): Record<string, unknown> {
  return {
    name: hotel.name,
    star: hotel.star,
    pricePerNight: hotel.pricePerNight && { amount: hotel.pricePerNight.amount, currency: hotel.pricePerNight.currency },
    distanceM: hotel.distanceM,
    tags: hotel.tags.slice(0, 6),
    amenities: hotel.amenities.slice(0, 8),
    ...(cheapest !== null && hotel.pricePerNight ? { moreThanCheapest: hotel.pricePerNight.amount - cheapest } : {}),
    ...(nearest !== null && hotel.distanceM !== null ? { metresMoreThanNearest: hotel.distanceM - nearest } : {}),
  };
}

function stayQuestion(stay: StayChoice, hotels: readonly HotelOption[]): ChoiceQuestion {
  // The difference to the cheapest only among rates in one currency, so it is never a sum across currencies.
  const currency = hotels.find(({ pricePerNight }) => pricePerNight)?.pricePerNight?.currency;
  const rates = hotels.flatMap(({ pricePerNight }) => (pricePerNight && pricePerNight.currency === currency ? [pricePerNight.amount] : []));
  const distances = hotels.flatMap(({ distanceM }) => (distanceM === null ? [] : [distanceM]));
  const cheapest = rates.length > 0 ? Math.min(...rates) : null;
  const nearest = distances.length > 0 ? Math.min(...distances) : null;
  return {
    type: "choice",
    instructions: `为${stay.city}这段住宿（住在${stay.near}附近，${stay.nights} 晚）挑一家最符合旅行者住宿偏好的酒店。`
      + "先看偏好（每晚预算、同行人、能走多少路、明确不要的），再看离景点的距离。价格是每晚参考价，不是实时价；只用列出的标签和设施，不要猜。",
    criteria: Object.fromEntries(hotels.map((hotel) => [
      hotelId(hotel),
      hotelFacts(hotel, hotel.pricePerNight?.currency === currency ? cheapest : null, nearest),
    ])),
  };
}

export type StayRequest = {
  readonly state: { readonly preferences: readonly StayPreference[] };
  readonly questions: Readonly<Record<string, ChoiceQuestion>>;
  /** Each asked stay by question ID, with the hotels listed to Jev. */
  readonly asked: ReadonlyMap<string, { readonly stay: StayChoice; readonly hotels: readonly HotelOption[] }>;
};

/** One request for every stay with two or more hotels; a stay with one hotel gets no pick, as before. */
export function stayRequest(stays: readonly StayChoice[], preferences: readonly StayPreference[]): StayRequest {
  const questions: Record<string, ChoiceQuestion> = {};
  const asked = new Map<string, { stay: StayChoice; hotels: readonly HotelOption[] }>();
  stays.forEach((stay, at) => {
    const hotels = stay.hotels.slice(0, listedHotels);
    if (hotels.length < 2) return;
    questions[stayQuestionId(at)] = stayQuestion(stay, hotels);
    asked.set(stayQuestionId(at), { stay, hotels });
  });
  return { state: { preferences: preferences.map(({ kind, quote }) => ({ kind, quote: quote.slice(0, 160) })) }, questions, asked };
}

export type StayDecision =
  | { readonly ok: true; readonly picks: ReadonlyMap<string, { readonly hotelId: number; readonly reason: string }>; readonly lowestConfidence: number | null }
  | { readonly ok: false; readonly reason: "low_confidence" | "invalid_answer"; readonly city: string };

/** Jev's answers as picks by city, or why Kimi should pick instead. */
export function readStayAnswers(
  request: StayRequest,
  answers: ReadonlyMap<string, DecisionAnswer>,
  minPickConfidence: number,
  locale: "zh" | "en",
): StayDecision {
  const picks = new Map<string, { hotelId: number; reason: string }>();
  let lowestConfidence: number | null = null;
  for (const [id, { stay, hotels }] of request.asked) {
    const answer = answers.get(id);
    const hotel = answer?.type === "choice" ? hotels.find((candidate) => hotelId(candidate) === answer.choice) : undefined;
    if (!answer || answer.type !== "choice" || !hotel) return { ok: false, reason: "invalid_answer", city: stay.city };
    if (answer.confidence < minPickConfidence) return { ok: false, reason: "low_confidence", city: stay.city };
    lowestConfidence = lowestConfidence === null ? answer.confidence : Math.min(lowestConfidence, answer.confidence);
    if (!picks.has(stay.city)) picks.set(stay.city, { hotelId: hotel.id, reason: stayReason(hotel, stay.near, locale) });
  }
  return { ok: true, picks, lowestConfidence };
}

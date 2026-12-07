"use client";

import { CalendarDays, Car, MapPin, Plane, Sparkles, TrainFront, Wand2, X } from "lucide-react";
import { useState } from "react";
import { type DateRange, DayPicker } from "react-day-picker";
import { enUS, zhCN } from "react-day-picker/locale";
import "react-day-picker/style.css";

import type { Locale } from "@/domain/locale/locale";
import type { LocationSuggestion } from "@/domain/location/location-suggestion";
import type { PlanQuestion } from "@/domain/plan/plan-progress";
import { travelChoices, type TravelChoice } from "@/domain/plan/transfer-legs";
import type { TripFact, TripFactsAnswer } from "@/domain/plan/trip-facts";

import { normalizeSuggestionQuery } from "@/components/trip-workspace/location-editor-model";
import { usePlaceSuggestions } from "./plan-origin-picker";
import styles from "./plan-dialog.module.css";

const copy = {
  zh: {
    title: "想让计划更细一点吗？",
    lead: "都可以不填，Meri 会先按大概来排，之后也能在计划页补。",
    facts: {
      dates: { name: "出发日期", gain: "加上能看天气、配每天穿搭、挑住处" },
      origin: { name: "从哪出发", gain: "加上能算怎么过去、要多久" },
      transport: { name: "怎么去", gain: "加上能查具体车次和航班" },
    } satisfies Record<TripFact, { name: string; gain: string }>,
    pickDates: "选日期",
    pickStart: (days: number) => `点出发那天，共 ${days} 天，结束日期自动连上。`,
    pickRange: "点出发和回来的日期。",
    placeholder: "输入城市或地点，比如 上海",
    searching: "正在查找…",
    empty: "地图上没有找到，换个写法试试",
    error: "地点建议暂时打不开，可以先跳过",
    change: "换一个",
    choices: { drive: "自驾", train: "高铁", flight: "飞机", auto: "让 Meri 判断" } satisfies Record<TravelChoice, string>,
    skip: "先这样，直接生成",
    add: "加上这些再生成",
    sending: "正在开始…",
    failed: "没有发送成功，请再试一次。",
    range: (from: string, to: string) => `${from} → ${to}`,
  },
  en: {
    title: "Want a more detailed plan?",
    lead: "All optional. Meri plans roughly without them, and you can add them on the plan page later.",
    facts: {
      dates: { name: "Travel dates", gain: "Adds the weather, what to wear each day and where to stay" },
      origin: { name: "Starting point", gain: "Adds how to get there and how long it takes" },
      transport: { name: "How you'll travel", gain: "Adds real trains and flights" },
    } satisfies Record<TripFact, { name: string; gain: string }>,
    pickDates: "Pick dates",
    pickStart: (days: number) => `Pick the day you leave; the trip is ${days} days, so the end follows.`,
    pickRange: "Pick the day you leave and the day you come back.",
    placeholder: "A city or place, such as Shanghai",
    searching: "Looking…",
    empty: "Not on the map — try another spelling",
    error: "Place suggestions aren't available; you can skip this",
    change: "Change",
    choices: { drive: "Drive", train: "Train", flight: "Fly", auto: "Let Meri decide" } satisfies Record<TravelChoice, string>,
    skip: "Plan without them",
    add: "Add these and plan",
    sending: "Starting…",
    failed: "That didn't go through. Try again.",
    range: (from: string, to: string) => `${from} → ${to}`,
  },
} as const;

const factIcon = { dates: CalendarDays, origin: MapPin, transport: TrainFront } satisfies Record<TripFact, typeof MapPin>;
const choiceIcon = { drive: Car, train: TrainFront, flight: Plane, auto: Sparkles } satisfies Record<TravelChoice, typeof Car>;

const iso = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** The trip facts answer for what is picked; an end is needed only when the trip's length is unknown. */
export function factsAnswer(
  range: DateRange | undefined, days: number | null, origin: LocationSuggestion | null, transport: TravelChoice | null,
): TripFactsAnswer {
  const start = range?.from;
  const end = days === null ? range?.to : undefined;
  const dates = start && (days !== null || end) ? { startDate: iso(start), endDate: end ? iso(end) : null } : undefined;
  const coordinates = origin?.coordinates;
  const point = coordinates?.coordinateSystem === "CGCS2000"
    ? { longitude: coordinates.longitude, latitude: coordinates.latitude, coordinateSystem: "CGCS2000" as const } : null;
  return {
    ...(dates ? { dates } : {}),
    ...(origin && point ? { origin: { name: origin.name, region: origin.region ?? null, coordinates: point } } : {}),
    ...(transport ? { transport } : {}),
  };
}

/**
 * The trip-facts invitation (1.2248): before a trip's first plan starts, a pop-up lists only the facts
 * the trip lacks, each with what it adds. Nothing is required: "plan without them" goes on as before,
 * and anything filled in is written to the journey and used by the whole run.
 */
export function PlanFactsDialog({ question, locale, days, onAnswer }: {
  readonly question: PlanQuestion;
  readonly locale: Locale;
  /** The trip's known length in days, or null. */
  readonly days: number | null;
  readonly onAnswer: (answer: { readonly facts: TripFactsAnswer } | { readonly choice: null }) => Promise<void>;
}) {
  const text = copy[locale];
  const facts = question.facts ?? [];
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [range, setRange] = useState<DateRange | undefined>();
  const [query, setQuery] = useState("");
  const [origin, setOrigin] = useState<LocationSuggestion | null>(null);
  const [transport, setTransport] = useState<TravelChoice | null>(null);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const { suggestions, status, clear } = usePlaceSuggestions(query, origin);

  const answer = factsAnswer(range, days, origin, transport);
  const filled = Object.keys(answer).length > 0;
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const send = (reply: { readonly facts: TripFactsAnswer } | { readonly choice: null }) => {
    setSending(true);
    setFailed(false);
    onAnswer(reply).catch(() => {
      setFailed(true);
      setSending(false);
    });
  };
  // With a known length the day picked is the start and the range runs on from it.
  const pick = (next: DateRange | undefined, picked: Date) => {
    if (days === null) return setRange(next);
    const last = new Date(picked);
    last.setDate(last.getDate() + days - 1);
    setRange({ from: picked, to: last });
  };
  const format = (date: Date) => new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en", { month: "short", day: "numeric" }).format(date);

  return (
    <div className={styles.backdrop}>
      <section className={styles.panel} role="dialog" aria-modal="true" aria-labelledby={`facts-${question.id}`}>
        <div className={styles.head}>
          <Wand2 aria-hidden="true" size={30} className={styles.headIcon} />
          <h2 id={`facts-${question.id}`} className={styles.title}>{text.title}</h2>
          <p className={styles.lead}>{text.lead}</p>
        </div>

        {facts.map((fact) => {
          const Icon = factIcon[fact];
          return (
            <div key={fact} className={styles.fact} data-filled={answer[fact] !== undefined}>
              <div className={styles.factHead}>
                <Icon aria-hidden="true" size={18} />
                <div>
                  <p className={styles.factName}>{text.facts[fact].name}</p>
                  <p className={styles.factGain}>{text.facts[fact].gain}</p>
                </div>
              </div>
              {fact === "dates" ? (
                <>
                  <button type="button" className={styles.pick} disabled={sending} aria-expanded={calendarOpen}
                    onClick={() => setCalendarOpen(!calendarOpen)}>
                    <CalendarDays aria-hidden="true" size={15} />
                    {range?.from && range.to ? text.range(format(range.from), format(range.to)) : text.pickDates}
                  </button>
                  {calendarOpen ? (
                    <>
                      <p className={styles.hint}>{days !== null ? text.pickStart(days) : text.pickRange}</p>
                      <div className={styles.calendar}>
                        <DayPicker mode="range" selected={range} onSelect={pick} disabled={{ before: today }}
                          numberOfMonths={1} locale={locale === "zh" ? zhCN : enUS} />
                      </div>
                    </>
                  ) : null}
                </>
              ) : null}
              {fact === "origin" ? (
                origin ? (
                  <span className={styles.picked}>
                    <MapPin aria-hidden="true" size={14} /><strong>{origin.name}</strong>
                    {origin.region ? <small>{origin.region}</small> : null}
                    <button type="button" aria-label={text.change} disabled={sending} onClick={() => { setOrigin(null); setQuery(""); clear(); }}>
                      <X aria-hidden="true" size={14} />
                    </button>
                  </span>
                ) : (
                  <div className={styles.search}>
                    <input className={styles.searchInput} value={query} placeholder={text.placeholder} aria-label={text.facts.origin.name}
                      disabled={sending} onChange={(event) => { setQuery(event.target.value); if (!normalizeSuggestionQuery(event.target.value)) clear(); }} />
                    {status === "results" ? (
                      <ul className={styles.list}>
                        {suggestions.map((suggestion, index) => (
                          <li key={`${suggestion.name}-${suggestion.region ?? ""}-${index}`}>
                            <button type="button" onClick={() => { setOrigin(suggestion); clear(); }}>
                              <strong>{suggestion.name}</strong>{suggestion.region ? <small>{suggestion.region}</small> : null}
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {status === "searching" || status === "empty" || status === "error"
                      ? <p className={styles.hint} role="status">{text[status]}</p> : null}
                  </div>
                )
              ) : null}
              {fact === "transport" ? (
                <div className={styles.chips} role="group" aria-label={text.facts.transport.name}>
                  {travelChoices.map((choice) => {
                    const ChoiceIcon = choiceIcon[choice];
                    return (
                      <button key={choice} type="button" className={styles.chip} aria-pressed={transport === choice} disabled={sending}
                        onClick={() => setTransport(transport === choice ? null : choice)}>
                        <ChoiceIcon aria-hidden="true" size={14} />{text.choices[choice]}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          );
        })}

        <div className={styles.actions}>
          <button type="button" className={filled ? styles.secondary : styles.primary} disabled={sending} onClick={() => send({ choice: null })}>
            {sending && !filled ? text.sending : text.skip}
          </button>
          <button type="button" className={filled ? styles.primary : styles.secondary} disabled={sending || !filled}
            onClick={() => send({ facts: answer })}>
            {sending && filled ? text.sending : text.add}
          </button>
        </div>
        {failed ? <p className={styles.error} role="alert">{text.failed}</p> : null}
      </section>
    </div>
  );
}

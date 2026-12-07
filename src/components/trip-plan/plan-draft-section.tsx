"use client";

import { ArrowRight, BedDouble, Bus, CalendarCheck, Car, CheckCircle2, ChevronDown, Clock, ExternalLink, Footprints, Info, Lightbulb, LoaderCircle, MapPin, MoonStar, RotateCw, Route, Sparkles, Star, Sun, Sunrise, TriangleAlert, Utensils } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Image from "next/image";
import { type CSSProperties, Fragment, type PointerEvent, type ReactNode, useEffect, useMemo, useReducer, useRef, useState } from "react";

import { useLocale } from "@/components/i18n/locale-context";
import { creditsHref } from "@/components/trip-workspace/destination-choices-card";
import { PhotoSourceCredit } from "@/components/trip-workspace/photo-source-dialog";
import type { PlaceImage } from "@/domain/location/place-image";
import type { Locale } from "@/domain/locale/locale";
import { type DaySlot, type DriveLeg, legReach, type PlanDay, type PlanRoute, type SpotFact, type StopCheck } from "@/domain/plan/plan-draft";
import type { TicketFit } from "@/domain/plan/ticket-fit";
import { readyPlanSchema, type ReadyPlan } from "@/domain/plan/plan-draft-response";
import type { PlanHandoff } from "@/domain/plan/plan-handoff";
import type { TripFactsAnswer } from "@/domain/plan/trip-facts";
import { parseExactDays } from "@/domain/trip-state/trip-dates";
import type { TransportPreference } from "@/domain/trip-draft/trip-draft";
import type { PlanStage } from "@/domain/plan/plan-progress";
import type { PlanFactField, PlanRunStartResponse } from "@/domain/plan/plan-run";
import type { SpotCard, SpotEvidence } from "@/domain/plan/spot-card";
import type { TransferKind } from "@/domain/plan/transfer-legs";
import { legModeOffer } from "@/domain/plan/leg-mode";

import {
  answerPlanQuestion,
  parseProgressMessage,
  limitFailures,
  PlanDraftRequestError,
  planRunEventsUrl,
  readLatestPlan,
  runFailure,
  sourceHost,
  sourcedFacts,
  startPlanRun,
  stopsBySlot,
  type PlanDraftFailure,
} from "./plan-draft-model";
import { applyProgress, emptyProgress, pendingDays, type ProgressView } from "./plan-progress-view";
import { PlanQuestionCard, PlanRunActivity, type QuestionAnswer } from "./plan-run-activity";
import { dayColor } from "./plan-day-colors";
import { legText } from "./plan-leg-text";
import { PlanTiandituMap } from "./plan-tianditu-map";
import { PlanOriginPicker } from "./plan-origin-picker";
import { PlanLegModeButton } from "./plan-leg-mode-button";
import { PlanTransferCard } from "./plan-transfer-card";
import { DayWeatherBadge, DayWeatherLine, StopWeatherLine, WeatherCredit, WeatherStrip } from "./plan-weather";
import { dayWeather, forecastProviders, hasForecast, stopWeather } from "./plan-weather-view";
import { DayOutfitPanel, OutfitRoom, PackingList } from "./plan-outfit";
import { PlanStayCard, PlanStayHint } from "./plan-stay-card";
import { CatalogPhotoFigure } from "./catalog-photo-figure";
import { PlanFoodCard } from "./plan-food-card";
import { PlanTipsCard } from "./plan-tips-card";
import type { AccessNote, CityTip } from "@/domain/catalog/catalog-tips";
import type { CityFood, Restaurant } from "@/domain/plan/food";
import type { CityStay } from "@/domain/plan/stays";
import { type PlanModule, PlanModuleChips } from "./plan-module-chips";
import type { HotelOption } from "@/domain/plan/stays";
import type { DayOutfit } from "@/domain/plan/outfit";
import { PlanPdfExportHeading } from "./pdf-export/export-button";
import { PlanCaptcha } from "./plan-captcha";
import dialogStyles from "./plan-dialog.module.css";
import { PlanFactsDialog } from "./plan-facts-dialog";
import draftStyles from "./plan-draft.module.css";
import styles from "./trip-plan.module.css";

const copy = {
  en: {
    ticketFit: (arrives: string | null, departs: string | null, moved: readonly string[], dropped: readonly string[], relocated: readonly { name: string; day: number }[]) =>
      [arrives ? `You arrive at ${arrives}, so the day starts after that.` : departs ? `You leave at ${departs}, so the day ends before that.` : "",
        moved.length ? `Moved to another part of the day: ${moved.join(", ")}.` : "",
        relocated.length ? `Moved to another day: ${relocated.map(({ name, day }) => `${name} (day ${day})`).join(", ")}.` : "",
        dropped.length ? `No time left for: ${dropped.join(", ")}.` : ""].filter(Boolean).join(" "),
    working: "Opening your plan",
    workingHint: "If it isn't made yet, Meri starts it here and shows each step as it happens.",
    preview: "Preview day",
    dayLabel: (day: number) => `Day ${day}`,
    stopCount: (count: number) => `${count} ${count === 1 ? "stop" : "stops"}`,
    expand: "Open",
    moduleOpen: "Have a look",
    collapse: "Close",
    nextDay: (day: number) => `Next: day ${day}`,
    moreStops: (count: number) => `+${count}`,
    slots: { morning: "Morning", afternoon: "Afternoon", evening: "Evening" } satisfies Record<DaySlot, string>,
    requested: "You chose this",
    facts: { location: "Location", opening: "Opening", reservation: "Booking", setting: "Setting", walking: "Walking", suggestedDuration: "Time to allow" } satisfies Record<SpotFact, string>,
    unverified: (fields: string) => `To check: ${fields}`,
    // No spot photos (no licensed source a China server can reach, 2026-11-22): the articles often have them.
    sources: (count: number) => `${count} ${count === 1 ? "source" : "sources"} · photos in the article`,
    checked: (date: string) => `checked ${date}`,
    summary: { days: "days", stops: "stops", sourced: "with sources", catalog: "Meri's notes", located: "on the map", conflicts: "to resolve" },
    catalogNote: "Meri's notes",
    access: (from: string) => `From ${from}:`,
    located: (district: string | null) => district ? `On the map · ${district}` : "On the map",
    notLocated: "Not found on the map",
    check: {
      open: "Open that day", partial: "Partly closed", closed: "Closed that day", uncertain: "Opening to confirm",
    } satisfies Record<Exclude<StopCheck["status"], "unchecked">, string>,
    booking: (days: number | null) => days === null ? "Booking needed" : `Book ${days} ${days === 1 ? "day" : "days"} ahead`,
    movedFrom: (day: number) => `Moved from day ${day}`,
    availabilityLabel: "Opening",
    hours: (open: string, close: string) => `Open ${open}–${close}`,
    weekday: ["", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"],
    closedWeekday: (days: string, scope: string | null) => `Closed on ${days}${scope ? ` (${scope})` : ""}`,
    closedRange: (from: string, to: string, scope: string | null) => `Closed ${from} to ${to}${scope ? ` (${scope})` : ""}`,
    closedOnDay: (name: string, day: number) => `${name} is closed on day ${day}, and no other day in its city could take it.`,
    mapStopped: "The map check is unavailable right now, so some spots show as not found on the map.",
    conflictsTitle: "Couldn’t fit everything",
    requestedUnscheduled: (name: string) => `${name} isn’t in the plan yet.`,
    notEnough: (day: number) => `Day ${day} has no spots yet: research found too few candidates.`,
    researchPartial: (cities: string) => `Some research for ${cities} didn’t finish, so there may be fewer options.`,
    pendingProvinces: (provinces: string) => `${provinces}: choose a city to include it.`,
    routeDays: (days: number) => `${days} ${days === 1 ? "day" : "days"}`,
    routeTitle: "Route",
    routeFallback: "Days shared out automatically",
    omittedTitle: "Not in this trip",
    omittedFallback: (days: number) => `Only ${days} ${days === 1 ? "day" : "days"}: kept the first cities in the order you added them.`,
    transfer: (from: string, to: string) => `${from} → ${to}`,
    transferNote: "Transfer day · travel time to be confirmed",
    noCity: "Choose a city in your journey to start planning.",
    failed: {
      journey_changed: "Your journey changed after this plan was opened. Reload the page to see the plan as it now stands.",
      unavailable: "The planner is busy right now. Try again in a moment.",
      failed: "Meri couldn’t arrange the days this time.",
      time_limit: "This plan took too long and was stopped. Try again.",
      interrupted: "The server restarted while planning, so this plan stopped. Try again.",
      daily_runs: "Today’s demo plans are used up. Please come back tomorrow.",
      daily_quota: "Today’s demo allowance is used up. Please come back tomorrow.",
      paid_calls_paused: "Meri’s demo is paused for now. Please come back a little later.",
      guest_runs: "You’ve made today’s plans already. Please come back tomorrow.",
      address_runs: "You’ve made today’s plans already. Please come back tomorrow.",
    } satisfies Record<PlanDraftFailure, string>,
    cityDays: (from: number, to: number) => from === to ? `Day ${from}` : `Days ${from}–${to}`,
    cityModules: (city: string) => `${city}: stay, food and tips`,
    tonight: (place: string) => `Tonight: near ${place}`,
    modules: {
      stay: "Stay", food: "Eat", tips: "Tips",
      stayFound: (nights: number, near: string) => `${nights} ${nights === 1 ? "night" : "nights"} · near ${near}`,
      staySegments: (count: number, nears: string) => `${count} stays · ${nears}`,
      stayNone: "nothing nearby", stayUnavailable: "couldn't look up",
      foodSummary: (dishes: number, restaurants: number) => `${dishes} dishes · ${restaurants} ${restaurants === 1 ? "restaurant" : "restaurants"}`,
      tipCount: (count: number) => `${count} ${count === 1 ? "tip" : "tips"}`,
      accessCount: (count: number) => `${count} ${count === 1 ? "way in" : "ways in"}`,
    },
    pending: {
      mapTitle: "Map", map: "The map appears once the plan is saved.",
      outfitTitle: "What to wear each day", outfit: "Dressing for each day's weather…",
      staysTitle: (city: string) => `Where to stay · ${city}`, stays: "Looking for places to stay…",
      foodTitle: (city: string) => `What to eat · ${city}`, food: "Looking for local food…",
      ready: "Done; shown as soon as the plan is saved.",
    },
    previousPlan: (made: string) => `Below is the plan made on ${made}; tomorrow Meri can make it again.`,
    previousChanged: (facts: string) => `It was made before you changed ${facts}, so it doesn’t use them yet.`,
    factNames: {
      origin: "where you set off", destination: "the destination", startDate: "the start date", endDate: "the end date",
      duration: "the trip’s length", transportPreference: "how you travel", preferences: "your preferences",
    } satisfies Record<PlanFactField, string>,
    retry: "Try again",
  },
  zh: {
    ticketFit: (arrives: string | null, departs: string | null, moved: readonly string[], dropped: readonly string[], relocated: readonly { name: string; day: number }[]) =>
      [arrives ? `今天 ${arrives} 才到，只排了到达以后的行程。` : departs ? `今天 ${departs} 出发，只排了出发之前的行程。` : "",
        moved.length ? `${moved.join("、")}换到了当天别的时段。` : "",
        relocated.length ? `${relocated.map(({ name, day }) => `${name}改到第 ${day} 天`).join("，")}。` : "",
        dropped.length ? `来不及去：${dropped.join("、")}。` : ""].join(""),
    working: "正在打开计划",
    workingHint: "还没生成的话，Meri 会在这里开始规划，并实时显示每一步。",
    preview: "示范日",
    dayLabel: (day: number) => `第 ${day} 天`,
    stopCount: (count: number) => `${count} 个景点`,
    expand: "展开",
    moduleOpen: "看看",
    collapse: "收起",
    nextDay: (day: number) => `下一天：第 ${day} 天`,
    moreStops: (count: number) => `+${count}`,
    slots: { morning: "上午", afternoon: "下午", evening: "晚上" } satisfies Record<DaySlot, string>,
    requested: "你点名的",
    facts: { location: "位置", opening: "开放", reservation: "预约", setting: "室内外", walking: "步行", suggestedDuration: "建议停留" } satisfies Record<SpotFact, string>,
    unverified: (fields: string) => `待核实：${fields}`,
    sources: (count: number) => `${count} 条出处 · 原文里看图片`,
    checked: (date: string) => `${date} 查询`,
    summary: { days: "天", stops: "个景点", sourced: "有出处", catalog: "Meri 的整理", located: "已定位", conflicts: "待处理" },
    catalogNote: "Meri 的整理",
    access: (from: string) => `怎么去 · 从${from}：`,
    located: (district: string | null) => district ? `已定位 · ${district}` : "已定位",
    notLocated: "位置未核实",
    check: {
      open: "当天开放", partial: "部分关闭", closed: "当天关闭", uncertain: "开放待确认",
    } satisfies Record<Exclude<StopCheck["status"], "unchecked">, string>,
    booking: (days: number | null) => days === null ? "需预约" : `需预约 · 提前 ${days} 天`,
    movedFrom: (day: number) => `从第 ${day} 天换来`,
    availabilityLabel: "开放",
    hours: (open: string, close: string) => `${open}–${close} 开放`,
    weekday: ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"],
    closedWeekday: (days: string, scope: string | null) => `每${days}不开放${scope ? `（${scope}）` : ""}`,
    closedRange: (from: string, to: string, scope: string | null) => `${from} 至 ${to} 关闭${scope ? `（${scope}）` : ""}`,
    closedOnDay: (name: string, day: number) => `${name}第 ${day} 天关闭，同城其他日子也排不进去。`,
    mapStopped: "位置核实暂时不可用，部分景点显示为位置未核实。",
    conflictsTitle: "有些安排没排进去",
    requestedUnscheduled: (name: string) => `${name}还没排进行程。`,
    notEnough: (day: number) => `第 ${day} 天暂时空着：调研到的候选不够。`,
    researchPartial: (cities: string) => `${cities}的部分调研没有完成，候选可能偏少。`,
    pendingProvinces: (provinces: string) => `${provinces}：选定城市后才会纳入规划。`,
    routeDays: (days: number) => `${days} 天`,
    routeTitle: "路线",
    routeFallback: "自动分配天数",
    omittedTitle: "这次没排入",
    omittedFallback: (days: number) => `只有 ${days} 天，按添加顺序保留了前面的城市。`,
    transfer: (from: string, to: string) => `${from} → ${to}`,
    transferNote: "转场日 · 车程待核实",
    noCity: "请先在旅程里选定城市再规划。",
    failed: {
      journey_changed: "打开计划后旅程有了变化。请刷新页面，看最新的计划。",
      unavailable: "规划服务暂时繁忙，请稍后再试。",
      failed: "这次没能排好行程。",
      time_limit: "这次规划用时过长，已经停止，请重试。",
      interrupted: "规划过程中服务器重启了，这次没有完成，请重试。",
      daily_runs: "今天的演示规划次数用完了，明天再来吧。",
      daily_quota: "今天的演示额度用完了，明天再来吧。",
      paid_calls_paused: "Meri 的演示暂停中，稍后再来吧。",
      guest_runs: "你今天的规划次数已经用完了，明天再来吧。",
      address_runs: "你今天的规划次数已经用完了，明天再来吧。",
    } satisfies Record<PlanDraftFailure, string>,
    cityDays: (from: number, to: number) => from === to ? `第 ${from} 天` : `第 ${from}–${to} 天`,
    cityModules: (city: string) => `${city}的住、吃和提示`,
    tonight: (place: string) => `今晚住：${place}附近`,
    modules: {
      stay: "住哪里", food: "吃什么", tips: "Meri 的提示",
      stayFound: (nights: number, near: string) => `${nights} 晚 · ${near}附近`,
      staySegments: (count: number, nears: string) => `${count} 段 · ${nears}`,
      stayNone: "附近没找到", stayUnavailable: "暂时查不到",
      foodSummary: (dishes: number, restaurants: number) => `${dishes} 道菜 · ${restaurants} 家餐厅`,
      tipCount: (count: number) => `${count} 条`,
      accessCount: (count: number) => `${count} 条交通`,
    },
    pending: {
      mapTitle: "地图", map: "计划保存后显示地图。",
      outfitTitle: "每天穿什么", outfit: "正在按每天的天气搭配穿衣…",
      staysTitle: (city: string) => `住哪里 · ${city}`, stays: "正在找住处…",
      foodTitle: (city: string) => `吃什么 · ${city}`, food: "正在找当地吃的…",
      ready: "已经好了，计划保存后马上显示。",
    },
    previousPlan: (made: string) => `下面是 ${made} 生成的上一版计划，明天可以按新信息重新生成。`,
    previousChanged: (facts: string) => `这一版是在你改动${facts}之前生成的，还没用上新的信息。`,
    factNames: {
      origin: "出发地", destination: "目的地", startDate: "出发日期", endDate: "结束日期",
      duration: "行程时长", transportPreference: "交通偏好", preferences: "偏好",
    } satisfies Record<PlanFactField, string>,
    retry: "重试",
  },
} as const;

type Copy = (typeof copy)[Locale];

type DraftState =
  | { readonly kind: "starting"; readonly captcha?: string }
  /** This address already made a plan today: solve the ALTCHA check, then the run starts (2026-12-07). */
  | { readonly kind: "captcha"; readonly failed: boolean }
  | { readonly kind: "running"; readonly runId: string }
  | {
    readonly kind: "ready"; readonly plan: ReadyPlan; readonly progress: ProgressView | null;
    /** The day's runs are used up: this is the trip's last saved plan, shown with why (2026-11-22). */
    readonly limited?: { readonly reason: PlanDraftFailure; readonly createdAt: string; readonly changed: readonly PlanFactField[] };
  }
  | { readonly kind: "unsupported" }
  | { readonly kind: "failed"; readonly reason: PlanDraftFailure; readonly progress: ProgressView | null };

// React's development double effect and a remount join the request already sent; the
// server also joins requests for the same handoff to one run.
const inFlight = new Map<string, Promise<PlanRunStartResponse>>();

function startFor(tripId: string, handoff: PlanHandoff, captcha?: string): Promise<PlanRunStartResponse> {
  const key = tripId + JSON.stringify(handoff) + (captcha ?? "");
  const running = inFlight.get(key);
  if (running) return running;
  const request = startPlanRun(tripId, handoff, new AbortController().signal, fetch, captcha).finally(() => inFlight.delete(key));
  inFlight.set(key, request);
  return request;
}

/** 「重新查天气」: the saved plan with its forecasts and outfits again, or null when it failed (2026-11-22). */
async function refreshPlanWeather(tripId: string): Promise<ReadyPlan | null> {
  try {
    const response = await fetch(`/api/trips/${encodeURIComponent(tripId)}/plan/weather`, { method: "POST" });
    if (!response.ok) return null;
    const parsed = readyPlanSchema.safeParse(((await response.json()) as { plan?: unknown }).plan);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function formatDate(date: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en", {
    month: "short", day: "numeric", weekday: "short", timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

function checkedDate(evidence: SpotEvidence, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en", { month: "short", day: "numeric" })
    .format(new Date(evidence.checkedAt));
}

/**
 * The plan for the handoff this tab holds. The server either has it saved, is making it,
 * or starts a run; a running plan streams its real progress and its days as they come.
 */
export function PlanDraftSection({ tripId, handoff, heading, onPreferenceSaved = () => {}, onHandoffChange = () => {}, onAddDates }: {
  readonly tripId: string;
  readonly handoff: PlanHandoff;
  readonly heading: string;
  /** Opens the page's add-dates dialog while the trip has no start date (2026-11-22). */
  readonly onAddDates?: () => void;
  /** Called when filling in the origin gave the tab a new handoff to keep (1.2107). */
  readonly onHandoffChange?: (handoff: PlanHandoff) => void;
  /** Called when answering the plan's question saved a new preference. */
  readonly onPreferenceSaved?: () => void;
}) {
  const locale = useLocale();
  const text = copy[locale];
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<DraftState>({ kind: "starting" });

  useEffect(() => {
    if (state.kind !== "starting") return;
    let active = true;
    startFor(tripId, handoff, state.captcha)
      .then((response) => {
        if (!active) return;
        if (response.status === "captcha_required") setState({ kind: "captcha", failed: response.failed });
        else if (response.status === "ready") setState({ kind: "ready", plan: response.plan, progress: null });
        else if (response.status === "running") setState({ kind: "running", runId: response.runId });
        else if (response.status === "limited" && response.previous) {
          const { plan, createdAt, changed } = response.previous;
          setState({ kind: "ready", plan, progress: null, limited: { reason: response.reason, createdAt, changed } });
        } else if (response.status === "limited") setState({ kind: "failed", reason: response.reason, progress: null });
        else setState({ kind: "unsupported" });
      })
      .catch((error: unknown) => {
        if (active) setState({ kind: "failed", reason: error instanceof PlanDraftRequestError ? error.reason : "failed", progress: null });
      });
    return () => { active = false; };
    // The captcha payload is read with the state it came in; a new one comes with a new "starting".
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, handoff, state.kind, tripId]);

  const retry = () => { setState({ kind: "starting" }); setAttempt(attempt + 1); };

  function renderDraft() {
    if (state.kind === "starting") return <DraftLoading text={text} />;
    if (state.kind === "captcha") {
      return (
        <>
          <DraftLoading text={text} />
          <PlanCaptcha locale={locale} failed={state.failed} onSolved={(captcha) => setState({ kind: "starting", captcha })} />
        </>
      );
    }
    if (state.kind === "running") {
      return (
        <LiveRun key={state.runId} tripId={tripId} runId={state.runId} text={text} locale={locale}
          days={parseExactDays(handoff.tripState.duration)}
          onAnswered={onPreferenceSaved}
          onHandoffChange={onHandoffChange}
          onDone={(plan, progress) => setState({ kind: "ready", plan, progress })}
          onFailed={(reason, progress) => setState({ kind: "failed", reason, progress })} />
      );
    }
    if (state.kind === "failed") {
      return (
        <div className={draftStyles.draft}>
          {state.progress ? <PlanRunActivity view={state.progress} /> : null}
          <section className={draftStyles.notice} data-tone="error" role="alert">
            <TriangleAlert aria-hidden="true" size={18} />
            <div>
              <p>{text.failed[state.reason]}</p>
              {state.reason === "journey_changed" || limitFailures.includes(state.reason) ? null : (
                <button type="button" className={draftStyles.retry} onClick={retry}>
                  <RotateCw aria-hidden="true" size={14} />{text.retry}
                </button>
              )}
            </div>
          </section>
        </div>
      );
    }
    if (state.kind === "unsupported") {
      return (
        <section className={draftStyles.notice} role="status">
          <Info aria-hidden="true" size={18} />
          <p>{text.noCity}</p>
        </section>
      );
    }
    return (
      <div className={draftStyles.draft}>
        {state.progress ? <PlanRunActivity view={state.progress} /> : null}
        {state.limited ? <PreviousPlanNotice limited={state.limited} text={text} locale={locale} /> : null}
        <DraftDays response={state.plan} text={text} locale={locale} onAddDates={onAddDates}
          transport={handoff.tripState.transportPreference.state === "known" ? handoff.tripState.transportPreference.value : null}
          gettingThere={{
            tripId,
            // No longer asked (2026-11-22): a trip without a way of travelling is planned as flexible.
            askChoice: false,
            onFilled: (filled) => {
              onHandoffChange(filled.handoff);
              setState({ kind: "ready", plan: filled.plan, progress: state.progress });
            },
            onPlanChanged: (plan) => setState({ kind: "ready", plan, progress: state.progress }),
          }} />
      </div>
    );
  }

  return (
    <>
      <PlanPdfExportHeading title={heading} tripId={tripId} plan={state.kind === "ready" ? state.plan : null} locale={locale} />
      {renderDraft()}
    </>
  );
}

/** Why an older plan is showing: the refusal, when that plan was made, and which facts it predates. */
function PreviousPlanNotice({ limited, text, locale }: {
  readonly limited: NonNullable<Extract<DraftState, { kind: "ready" }>["limited"]>;
  readonly text: Copy;
  readonly locale: Locale;
}) {
  const made = new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en", {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Shanghai",
  }).format(new Date(limited.createdAt));
  const facts = limited.changed.map((field) => text.factNames[field]).join(locale === "zh" ? "、" : ", ");
  return (
    <section className={draftStyles.notice} data-tone="warn" role="status">
      <Info aria-hidden="true" size={18} />
      <div>
        <p>{text.failed[limited.reason]}</p>
        <p>{text.previousPlan(made)}</p>
        {limited.changed.length > 0 ? <p>{text.previousChanged(facts)}</p> : null}
      </div>
    </section>
  );
}

/**
 * Follows a run over Server-Sent Events. EventSource reconnects by itself with the last
 * event id, so a dropped connection resumes where it stopped. When the run ends, the
 * saved version replaces the streamed days.
 */
function LiveRun({ tripId, runId, text, locale, days, onDone, onFailed, onAnswered, onHandoffChange }: {
  readonly onAnswered: () => void;
  /** The trip's known length in days, for the trip-facts calendar (1.2248). */
  readonly days: number | null;
  /** Trip facts filled in before the run changed the journey: the tab keeps the run's new handoff. */
  readonly onHandoffChange: (handoff: PlanHandoff) => void;
  readonly tripId: string;
  readonly runId: string;
  readonly text: Copy;
  readonly locale: Locale;
  readonly onDone: (plan: ReadyPlan, progress: ProgressView) => void;
  readonly onFailed: (reason: PlanDraftFailure, progress: ProgressView) => void;
}) {
  const [view, dispatch] = useReducer(applyProgress, emptyProgress);
  // A new connection after each answer, starting after the last event this page has.
  const [after, setAfter] = useState(0);
  // The first day opens by itself when it arrives, until the reader opens or closes one.
  const [openDay, setOpenDay] = useState<number | null | "first">("first");

  useEffect(() => {
    const source = new EventSource(planRunEventsUrl(tripId, runId, after));
    // The question comes while the check still works (W1), so the stream stays open after it; the
    // server ends it once the run pauses, and then the page waits for the answer, not reconnecting.
    let asking = false;
    source.onmessage = (message: MessageEvent<string>) => {
      const envelope = parseProgressMessage(message.data, runId);
      if (!envelope) return;
      dispatch(envelope);
      if (envelope.event.type === "run.waiting") asking = true;
      if (envelope.event.type === "question.answered") asking = false;
      // Over: the server ends the stream, so do not reconnect.
      if (envelope.event.type === "run.finished") source.close();
    };
    source.onerror = () => { if (asking) source.close(); };
    return () => source.close();
  }, [after, runId, tripId]);

  const answer = async (reply: QuestionAnswer | { readonly facts: TripFactsAnswer }) => {
    if (!view.question) return;
    const handoff = await answerPlanQuestion(tripId, runId, { questionId: view.question.id, ...reply }, new AbortController().signal);
    if (handoff) onHandoffChange(handoff);
    setAfter(view.lastSeq);
    if ("facts" in reply) return;
    // Any answer but "you decide" is saved as a preference, so the list above refreshes.
    if (!("choice" in reply) || reply.choice !== null) onAnswered();
  };

  const finished = view.finished;
  useEffect(() => {
    if (!finished) return;
    if (finished.status !== "succeeded") {
      onFailed(runFailure(finished.errorCode), view);
      return;
    }
    const controller = new AbortController();
    readLatestPlan(tripId, controller.signal)
      .then(({ version }) => {
        if (version && version.runId === runId) onDone(version.plan, view);
        else onFailed("failed", view);
      })
      .catch(() => { if (!controller.signal.aborted) onFailed("failed", view); });
    return () => controller.abort();
    // The view at the moment the run finished is the one kept.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished]);

  const cards = useMemo(() => new Map(Object.entries(view.spots)), [view.spots]);
  const shownOpen = openDay === "first" ? view.days[0]?.day ?? null : openDay;
  return (
    <section className={draftStyles.draft} aria-busy="true">
      <PlanRunActivity view={view} />
      {/* Pop-ups (2026-12-07, merlin): the trip-facts invitation before the run, and its questions on the way. */}
      {view.question?.step === "trip-facts" ? (
        <PlanFactsDialog key={view.question.id} question={view.question} locale={locale} days={days} onAnswer={answer} />
      ) : view.question ? (
        <div className={dialogStyles.backdrop}>
          <div className={dialogStyles.question} role="dialog" aria-modal="true">
            <PlanQuestionCard key={view.question.id} question={view.question} onAnswer={answer} dialog />
          </div>
        </div>
      ) : null}
      {view.route ? <RouteStrip route={view.route} text={text} /> : null}
      {/* Where the map and the outfits will be, held while the run works (2026-11-22, merlin): they are
          drawn from the saved plan, so before it the page showed nothing there and looked stuck. */}
      {view.route ? (
        <>
          <PendingModule title={text.pending.mapTitle} note={text.pending.map} done={false} />
          <PendingModule title={text.pending.outfitTitle} note={stageDone(view, "outfit") ? text.pending.ready : text.pending.outfit}
            done={stageDone(view, "outfit")} />
        </>
      ) : null}
      {view.days.length > 0 || view.route ? (
        <div className={draftStyles.days}>
          {view.days.map((day, index) => (
            <DraftDay key={day.day} day={day} cards={cards} text={text} locale={locale} index={index}
              photo={view.photos[day.day] ?? null} preview={view.scope?.mode === "preview"} unverified={new Map()}
              // Drive times and transfers arrive with the saved plan; meanwhile a transfer day keeps its tag.
              arriving={new Map()} showTransferTag
              checks={new Map(day.stops.flatMap(({ spotId }) => {
                const check = view.checks[`${day.day}|${spotId}`];
                return check ? [[spotId, check] as const] : [];
              }))}
              open={shownOpen === day.day} onOpen={() => setOpenDay(shownOpen === day.day ? null : day.day)} />
          ))}
          {pendingDays(view).map((day) => (
            <div key={day} className={draftStyles.skeletonCard} aria-hidden="true">
              <span className={draftStyles.skeletonBadge} />
              <span className={draftStyles.skeletonLines}><span /><span /></span>
            </div>
          ))}
          {/* Each city's stay and food, held the same way; a step the run does not take shows nothing. */}
          {(view.route?.cities ?? []).map(({ city }) => (
            <Fragment key={city}>
              {view.stages.some(({ stage }) => stage === "stays") ? (
                <PendingModule title={text.pending.staysTitle(city)} note={stageDone(view, "stays") ? text.pending.ready : text.pending.stays}
                  done={stageDone(view, "stays")} />
              ) : null}
              {view.stages.some(({ stage }) => stage === "food") ? (
                <PendingModule title={text.pending.foodTitle(city)} note={stageDone(view, "food") ? text.pending.ready : text.pending.food}
                  done={stageDone(view, "food")} />
              ) : null}
            </Fragment>
          ))}
        </div>
      ) : null}
    </section>
  );
}

const stageDone = (view: ProgressView, stage: PlanStage) => view.stages.some((item) => item.stage === stage && item.status === "done");

/** A module the saved plan will fill in: a spinner while its step works, a tick once the step is done. */
function PendingModule({ title, note, done }: { readonly title: string; readonly note: string; readonly done: boolean }) {
  return (
    <section className={draftStyles.pendingModule} aria-busy={!done}>
      {done ? <CheckCircle2 aria-hidden="true" size={18} /> : <LoaderCircle aria-hidden="true" className={draftStyles.pendingSpin} size={18} />}
      <div>
        <h3>{title}</h3>
        <p role="status">{note}</p>
      </div>
    </section>
  );
}

function DraftLoading({ text }: { readonly text: Copy }) {
  return (
    <section className={draftStyles.loading} aria-busy="true">
      <div className={draftStyles.working} role="status">
        <span className={draftStyles.workingIcon} aria-hidden="true"><Sparkles size={16} /></span>
        <div>
          <p>{text.working}</p>
          <small>{text.workingHint}</small>
        </div>
      </div>
    </section>
  );
}

/**
 * A saved plan shown read-only, as on a sample trip (C1): the run's log folded under its header line,
 * then the days, map, transport, stays and food, with nothing to fill in, switch or refresh.
 */
export function ReadOnlyPlan({ plan, progress, transport }: {
  readonly plan: ReadyPlan;
  readonly progress: ProgressView | null;
  readonly transport: TransportPreference | null;
}) {
  const locale = useLocale();
  const text = copy[locale];
  return (
    <div className={draftStyles.draft}>
      {progress ? <PlanRunActivity view={progress} /> : null}
      <DraftDays response={plan} text={text} locale={locale} transport={transport} gettingThere={null} />
    </div>
  );
}

function DraftDays({ response, text, locale, transport, gettingThere, onAddDates }: {
  readonly response: ReadyPlan;
  readonly onAddDates?: () => void;
  /** Filling in the origin from the setting-off card (1.2107); absent where it cannot be filled. */
  readonly gettingThere: {
    readonly tripId: string;
    readonly askChoice: boolean;
    readonly onFilled: (filled: { readonly handoff: PlanHandoff; readonly plan: ReadyPlan }) => void;
    /** A leg switched between train and flight (1.2115): the plan changes, the handoff does not. */
    readonly onPlanChanged: (plan: ReadyPlan) => void;
  } | null;
  readonly text: Copy;
  readonly locale: Locale;
  /** How the traveller gets around, for the wording of road legs (1.2103). */
  readonly transport: TransportPreference | null;
}) {
  const { draft } = response;
  const cards = useMemo(() => new Map(response.spots.map((card) => [card.id, card])), [response.spots]);
  const photos = useMemo(() => new Map(response.dayPhotos.map(({ day, image }) => [day, image])), [response.dayPhotos]);
  const [openDay, setOpenDay] = useState<number | null>(draft.days[0]?.day ?? null);
  // Which city block is open, so a day's 「今晚住」 can open its city's stays (2026-11-27).
  const [cityBlock, setCityBlock] = useState<{ city: string; key: string } | null>(null);
  // A hotel the reader asked to see on the map (1.2117 stays).
  // A hotel or restaurant the reader asked to see on the map (1.2117 stays and food).
  const [shownPlace, setShownPlace] = useState<{ name: string; kind: "hotel" | "food"; point: { longitude: number; latitude: number } } | null>(null);
  const showPlace = (place: { name: string; kind: "hotel" | "food"; point: { longitude: number; latitude: number } }) => {
    setShownPlace(place);
    document.getElementById("plan-map-heading")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const showHotel = (hotel: HotelOption) => showPlace({ name: hotel.name, kind: "hotel", point: hotel.point });
  const stops = draft.days.reduce((count, day) => count + day.stops.length, 0);
  const sourced = draft.days.flatMap((day) => day.stops).filter(({ spotId }) => cards.get(spotId)?.location).length;
  const located = draft.days.flatMap((day) => day.stops).filter(({ spotId }) => cards.get(spotId)?.mapCheck.status === "located").length;
  const fromCatalog = draft.days.flatMap((day) => day.stops).filter(({ spotId }) => cards.get(spotId)?.catalog).length;
  const partial = response.cities.filter(({ status }) => status === "partial" || status === "unavailable").map(({ city }) => city);
  const nameOf = (spotId: string) => cards.get(spotId)?.name ?? spotId;
  // Setting off, each change of city and heading home, where the plan has them (1.2106).
  const transferCard = (kind: TransferKind, day: number | null) => {
    const leg = draft.transfers?.find((item) => item.kind === kind && (day === null || item.day === day));
    if (!leg) return null;
    // No origin: the place search (1.2107). An origin but no way of travelling: the choices alone, since
    // the traveller cannot go back to the Workspace (1.2115).
    const askOrigin = leg.estimate.status === "origin_missing";
    const picker = gettingThere && leg.kind === "outbound" && (askOrigin || gettingThere.askChoice)
      ? <PlanOriginPicker tripId={gettingThere.tripId} locale={locale} askOrigin={askOrigin} askChoice={gettingThere.askChoice} onFilled={gettingThere.onFilled} />
      : null;
    // A train over 12 hours and a flight both found: switch between them on this plan only (1.2115).
    const offer = gettingThere && leg.kind !== "between" && !picker ? legModeOffer(leg) : null;
    const switcher = offer && gettingThere && leg.kind !== "between"
      ? <PlanLegModeButton tripId={gettingThere.tripId} leg={leg.kind} mode={offer} locale={locale} onSwitched={gettingThere.onPlanChanged} />
      : null;
    const legDate = draft.days.find((item) => item.day === leg.day)?.date ?? null;
    return (
      <PlanTransferCard leg={leg} legDate={legDate} transport={transport} travelChoice={response.travelChoice ?? null} locale={locale}
        below={askOrigin ? null : picker ?? switcher}>
        {askOrigin ? picker : null}
      </PlanTransferCard>
    );
  };

  return (
    <section className={draftStyles.draft} aria-label={text.dayLabel(1)}>
      <dl className={draftStyles.summary}>
        <div><dt>{text.summary.days}</dt><dd>{draft.days.length}</dd></div>
        <div><dt>{text.summary.stops}</dt><dd>{stops}</dd></div>
        <div><dt>{text.summary.sourced}</dt><dd>{sourced}/{stops}</dd></div>
        {fromCatalog > 0 ? <div><dt>{text.summary.catalog}</dt><dd>{fromCatalog}/{stops}</dd></div> : null}
        <div><dt>{text.summary.located}</dt><dd>{located}/{stops}</dd></div>
        {draft.conflicts.length > 0 ? (
          <div data-tone="warn"><dt>{text.summary.conflicts}</dt><dd>{draft.conflicts.length}</dd></div>
        ) : null}
      </dl>

      {response.mapCheck === "stopped" ? (
        <div className={draftStyles.notice} role="status">
          <Info aria-hidden="true" size={18} />
          <p>{text.mapStopped}</p>
        </div>
      ) : null}

      {draft.conflicts.length > 0 ? (
        <div className={draftStyles.notice} data-tone="warn">
          <TriangleAlert aria-hidden="true" size={18} />
          <div>
            <p className={draftStyles.noticeTitle}>{text.conflictsTitle}</p>
            <ul>
              {draft.conflicts.map((conflict) => (
                <li key={conflict.kind === "not_enough_candidates" ? `day-${conflict.day}` : `${conflict.kind}-${conflict.spotId}`}>
                  {conflict.kind === "requested_unscheduled" ? text.requestedUnscheduled(nameOf(conflict.spotId))
                    : conflict.kind === "closed_on_day" ? text.closedOnDay(nameOf(conflict.spotId), conflict.day)
                      : text.notEnough(conflict.day)}
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      <RouteStrip route={draft.route} text={text} />
      <WeatherStrip days={draft.days} cards={[...cards.values()]} locale={locale} selectedDay={openDay}
        onSelectDay={(day) => {
          setShownPlace(null);
          setOpenDay(day);
          // After the card's open animation (0.32 s): scrolling during it is cut short as the page grows.
          window.setTimeout(() => document.getElementById(`plan-day-${day}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 360);
        }} />
      {draft.route.omitted.length > 0 ? (
        <div className={draftStyles.notice} data-tone="warn">
          <TriangleAlert aria-hidden="true" size={18} />
          <div>
            <p className={draftStyles.noticeTitle}>{text.omittedTitle}</p>
            <ul>
              {draft.route.omitted.map(({ city, reason }) => (
                <li key={city}><strong>{city}</strong>{reason ? `${locale === "zh" ? "：" : ": "}${reason}` : ""}</li>
              ))}
            </ul>
            {draft.route.omitted.some(({ reason }) => reason === null) ? <p>{text.omittedFallback(draft.days.length)}</p> : null}
          </div>
        </div>
      ) : null}

      <PlanTiandituMap plan={response} locale={locale} selectedDay={openDay} onSelectDay={(day) => { setShownPlace(null); setOpenDay(day); }}
        hotel={shownPlace} />

      {/* Each day's outfit sits in its card (2026-11-27 re-layout); the room stays only to say why there is
          none yet (no dates, no forecast) and to offer the dates or a fresh weather check. */}
      {(draft.outfits ?? []).length === 0 ? <OutfitRoom days={draft.days} outfits={draft.outfits ?? []} locale={locale} selectedDay={openDay} onSelectDay={setOpenDay}
        onAddDates={onAddDates}
        onRefreshWeather={gettingThere ? () => refreshPlanWeather(gettingThere.tripId).then((plan) => {
          if (plan) gettingThere.onPlanChanged(plan);
          return plan !== null;
        }) : undefined}
        weatherOf={(day) => dayWeather(day, [...cards.values()].filter(({ city }) => city === day.city))} /> : null}

      <div className={draftStyles.days}>
        {transferCard("outbound", null)}
        {draft.days.map((day, index) => {
          // Days grouped by city (2026-11-22): the stay and the food belong to the city, not to its last
          // day, so they head the city's days; the hotel is needed from the first night.
          const startsCity = index === 0 || draft.days[index - 1].city !== day.city;
          let runEnd = index;
          while (runEnd + 1 < draft.days.length && draft.days[runEnd + 1].city === day.city) runEnd += 1;
          const lastOfRun = draft.days[runEnd].day;
          return (
          <Fragment key={day.day}>
          {startsCity ? (
            <>
              <div className={draftStyles.cityHeading}>
                <MapPin aria-hidden="true" size={15} />
                <h3>{day.city}</h3>
                <span>{text.cityDays(day.day, lastOfRun)}</span>
              </div>
              {/* The city's blocks, closed to one row of chips so its days follow at once (2026-11-27 re-layout). */}
              <PlanModuleChips label={text.cityModules(day.city)} id={`plan-city-${day.day}`} openLabel={text.moduleOpen} closeLabel={text.collapse}
                openKey={cityBlock?.city === `${day.province}|${day.city}|${day.day}` ? cityBlock.key : null}
                onOpenKeyChange={(key) => setCityBlock(key ? { city: `${day.province}|${day.city}|${day.day}`, key } : null)}
                modules={cityModules({
                stays: (draft.stays ?? []).filter(({ city, firstDay }) => city === day.city && firstDay >= day.day && firstDay <= lastOfRun),
                food: (draft.food ?? []).filter(({ city, lastDay }) => city === day.city && lastDay >= day.day && lastDay <= lastOfRun),
                tips: response.cities.find(({ province, city }) => province === day.province && city === day.city)?.tips ?? [],
                access: response.cities.find(({ province, city }) => province === day.province && city === day.city)?.access ?? [],
                city: day.city, cityPhoto: photos.get(day.day) ?? null, text, locale, onShowHotel: showHotel,
                onShowRestaurant: (restaurant) => restaurant.place && showPlace({ name: restaurant.name, kind: "food", point: restaurant.place.point }),
              })} />
            </>
          ) : null}
          <DraftDay day={day} cards={cards} text={text} locale={locale} index={index} photo={photos.get(day.day) ?? null}
            preview={draft.mode === "preview"} showTransferTag={!draft.transfers}
            unverified={new Map(draft.unverified.map(({ spotId, fields }) => [spotId, fields]))}
            checks={new Map((draft.checks ?? []).filter(({ day: number }) => number === day.day).map((check) => [check.spotId, check]))}
            arriving={arrivingLegs(day, draft.legs ?? [])} transport={transport}
            outfit={draft.outfits?.find(({ day: number }) => number === day.day) ?? null}
            ticketNote={ticketNoteOf(draft.ticketFits?.find(({ day: number }) => number === day.day), nameOf, text)}
            transfer={transferCard("between", day.day)}
            tonight={tonightOf(day, draft.stays ?? [], cityStartOf(draft.days, index))}
            onTonight={(cityStart) => {
              setCityBlock({ city: `${day.province}|${day.city}|${cityStart}`, key: "stay" });
              window.setTimeout(() => document.getElementById(`plan-city-${cityStart}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
            }}
            open={openDay === day.day} onOpen={() => setOpenDay(openDay === day.day ? null : day.day)}
            nextDay={draft.days[index + 1]?.day ?? null}
            onNext={(next) => {
              setShownPlace(null);
              setOpenDay(next);
              // After the cards' open and close animations (0.32 s), as the weather strip does.
              window.setTimeout(() => document.getElementById(`plan-day-${next}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 360);
            }} />
          </Fragment>
          );
        })}
        {transferCard("return", null)}
      </div>

      {/* No dates, no nights to search: say so instead of showing nothing (1.2117 stays). */}
      {!draft.stays && draft.mode === "full" && draft.days.length > 1 && draft.days.every(({ date }) => date === null)
        ? <PlanStayHint locale={locale} onAddDates={onAddDates} /> : null}

      <PackingList outfits={draft.outfits ?? []} locale={locale} storageKey={`meri:packing:v1:${gettingThere?.tripId ?? "plan"}`} />

      {partial.length > 0 || response.pendingProvinces.length > 0 || hasForecast(response.spots) ? (
        <div className={draftStyles.footnotes}>
          {partial.length > 0 ? <p>{text.researchPartial(partial.join("、"))}</p> : null}
          {response.pendingProvinces.length > 0 ? <p>{text.pendingProvinces(response.pendingProvinces.join("、"))}</p> : null}
          {hasForecast(response.spots) ? <WeatherCredit locale={locale} providers={forecastProviders(response.spots)} /> : null}
        </div>
      ) : null}
    </section>
  );
}

/** A walk, a drive, or — where the time cannot be given — a plain route mark (1.2105). */
function LegIcon({ leg }: { readonly leg: DriveLeg }) {
  if (legReach(leg).kind !== "way") return <Route aria-hidden="true" size={12} />;
  return leg.mode === "walk" ? <Footprints aria-hidden="true" size={12} /> : <Car aria-hidden="true" size={12} />;
}

const slotIcon = { morning: Sunrise, afternoon: Sun, evening: MoonStar } satisfies Record<DaySlot, typeof Sun>;

/** Each stop's drive from the stop before it in the day, where Tianditu planned one (1.2102). */
function arrivingLegs(day: PlanDay, legs: readonly DriveLeg[]): ReadonlyMap<string, DriveLeg> {
  return new Map(day.stops.slice(1).flatMap(({ spotId }, index) => {
    const leg = legs.find((item) => item.day === day.day && item.fromSpotId === day.stops[index].spotId && item.toSpotId === spotId);
    return leg ? [[spotId, leg] as const] : [];
  }));
}

/** What changed on a travel day to fit its tickets (C2), in the reader's words; null when nothing did. */
function ticketNoteOf(fit: TicketFit | undefined, nameOf: (spotId: string) => string, text: Copy): string | null {
  if (!fit) return null;
  return text.ticketFit(fit.arrives, fit.departs, fit.moved.map(nameOf), fit.dropped.map(nameOf),
    (fit.relocated ?? []).map(({ spotId, day }) => ({ name: nameOf(spotId), day }))) || null;
}

function DraftDay({ day, cards, unverified, checks, arriving, transport = null, text, locale, preview, showTransferTag, open, onOpen, index, photo, outfit = null, transfer = null, tonight = null, onTonight, ticketNote = null, nextDay = null, onNext }: {
  /** The day after this one, for the 「下一天」 button at the foot of an open day (2026-12-06); null on the last. */
  readonly nextDay?: number | null;
  readonly onNext?: (day: number) => void;
  /** The day fitted to its tickets (C2): when the traveller arrives or leaves, and what moved or left. */
  readonly ticketNote?: string | null;
  /** Where this day's night is spent, opening the city's stays when pressed (2026-11-27). */
  readonly tonight?: { readonly place: string; readonly cityStart: number } | null;
  readonly onTonight?: (cityStart: number) => void;
  /** The move from the last city, when this day makes it (2026-11-27 re-layout: it belongs to the day). */
  readonly transfer?: ReactNode;
  /** The day's outfit (1.2117), shown as one line that jumps to the dressing room. */
  readonly outfit?: DayOutfit | null;
  /** Plans before 1.2106 mark a transfer day with a tag; later ones have a strip between the days. */
  readonly showTransferTag: boolean;
  readonly transport?: TransportPreference | null;
  /** Each stop's drive from the stop before it, by spot ID; absent where none was planned. */
  readonly arriving: ReadonlyMap<string, DriveLeg>;
  /** The second round's verdict per stop of this day, by spot ID. */
  readonly checks: ReadonlyMap<string, StopCheck>;
  readonly day: PlanDay;
  readonly photo: PlaceImage | null;
  readonly cards: ReadonlyMap<string, SpotCard>;
  readonly unverified: ReadonlyMap<string, readonly SpotFact[]>;
  readonly text: Copy;
  readonly locale: Locale;
  readonly preview: boolean;
  readonly open: boolean;
  readonly onOpen: () => void;
  readonly index: number;
}) {
  const reduce = useReducedMotion() ?? false;
  const headingId = `draft-day-${day.day}`;
  const title = day.theme ?? day.stops.map(({ spotId }) => cards.get(spotId)?.name ?? spotId).join(" · ");
  // The day's weather from its city's cards, and each outdoor stop's own where it matters (1.2117).
  const cityCards = [...cards.values()].filter(({ city }) => city === day.city);
  const weather = dayWeather(day, cityCards);
  const stopCards = day.stops.map(({ spotId }) => ({ spotId, name: cards.get(spotId)?.name ?? spotId, photo: cards.get(spotId)?.catalog?.photo ?? null }));
  // A closed day half-opens under a resting mouse (2026-12-06, merlin: a drawer pulled halfway): after a
  // short wait, so a pointer passing down the list does not make every card jump; touch has no hover and
  // keeps the 「展开」 button and the stop names.
  const [peek, setPeek] = useState(false);
  const peekTimer = useRef<number | null>(null);
  const stopPeekTimer = () => {
    if (peekTimer.current !== null) window.clearTimeout(peekTimer.current);
    peekTimer.current = null;
  };
  useEffect(() => stopPeekTimer, []);
  const startPeek = (event: PointerEvent<HTMLElement>) => {
    if (open || reduce || event.pointerType !== "mouse") return;
    stopPeekTimer();
    peekTimer.current = window.setTimeout(() => setPeek(true), 250);
  };
  const endPeek = () => {
    stopPeekTimer();
    setPeek(false);
  };
  const peeking = peek && !open;

  return (
    <motion.article id={`plan-day-${day.day}`} className={styles.dayCard} data-open={open} data-peek={peeking} aria-labelledby={headingId}
      onPointerEnter={startPeek} onPointerLeave={endPeek}
      initial={reduce ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay: reduce ? 0 : index * 0.06, ease: [0.22, 1, 0.36, 1] }}>
      <button type="button" className={styles.dayHeader} aria-expanded={open} onClick={onOpen}>
        {/* The day's colour, as on the map (1.2105). */}
        <span className={styles.dayNumber}
          style={{ "--day-color": dayColor(day.day).solid, "--day-soft": dayColor(day.day).soft } as CSSProperties}>{day.day}</span>
        <span className={styles.dayHeading}>
          <span className={styles.dayMeta}>
            {text.dayLabel(day.day)}{day.date ? ` · ${formatDate(day.date, locale)}` : ""} · {day.city}
            {day.focus ? ` · ${day.focus}` : ""}
            {preview ? <span className={draftStyles.previewTag}>{text.preview}</span> : null}
            {day.arrivingFrom ? (
              <span className={draftStyles.transferTag} title={showTransferTag ? text.transferNote : undefined}>
                {text.transfer(day.arrivingFrom, day.city)}
              </span>
            ) : null}
          </span>
          <span className={styles.dayTitle} id={headingId}>{title || "—"}</span>
          {/* A closed day names its stops under its theme, so it can be read without opening (2026-12-06). */}
          {!open && day.theme && stopCards.length > 0 ? (
            <span className={styles.dayStops}>
              {stopCards.slice(0, 3).map(({ name }) => name).join(" · ")}
              {stopCards.length > 3 ? ` ${text.moreStops(stopCards.length - 3)}` : ""}
            </span>
          ) : null}
        </span>
        <span className={styles.dayAside}>
          <DayWeatherBadge view={weather} locale={locale} />
          {open ? null : <span className={styles.daySights}>{text.stopCount(day.stops.length)}</span>}
          {photo && !open ? (
            <span className={draftStyles.thumb}>
              <Image src={photo.url} alt="" fill sizes="56px" />
            </span>
          ) : null}
          <span className={styles.dayToggle}>
            {open ? text.collapse : text.expand}
            <ChevronDown aria-hidden="true" size={14} className={styles.dayChevron} />
          </span>
        </span>
      </button>
      <AnimatePresence initial={false}>
        {peeking ? (
          // A glimpse of the day, not its content: the open day says all of it, so this is hidden from readers.
          <motion.div key="peek" className={styles.dayPeek} aria-hidden="true" onClick={onOpen}
            initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}>
            <div className={styles.dayPeekStrip}>
              {stopCards.slice(0, 4).map(({ spotId, name, photo: stopPhoto }) => (
                <span key={spotId} className={styles.dayPeekTile}
                  style={{ "--day-soft": dayColor(day.day).soft } as CSSProperties}
                  title={stopPhoto ? `${name} · ${stopPhoto.author} · ${stopPhoto.license}` : name}>
                  {stopPhoto ? <Image src={stopPhoto.url} alt="" fill sizes="160px" /> : null}
                  <span>{name}</span>
                </span>
              ))}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.div key="body" className={styles.dayBody}
            initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            transition={{ duration: reduce ? 0 : 0.32, ease: [0.22, 1, 0.36, 1] }}>
            {transfer}
            {photo ? <DayPhoto photo={photo} /> : null}
            {/* The day's weather and what to wear for it, together (2026-11-27 re-layout). */}
            <DayWeatherLine view={weather} locale={locale} />
            {ticketNote ? <p className={draftStyles.ticketNote}><Clock aria-hidden="true" size={14} /><span>{ticketNote}</span></p> : null}
            {outfit ? <DayOutfitPanel outfit={outfit} locale={locale} /> : null}
            {tonight && onTonight ? (
              <button type="button" className={draftStyles.tonight} onClick={() => onTonight(tonight.cityStart)}>
                <BedDouble aria-hidden="true" size={14} /><span>{text.tonight(tonight.place)}</span><ArrowRight aria-hidden="true" size={13} />
              </button>
            ) : null}
            <div className={draftStyles.slots}>
              {stopsBySlot(day).map(({ slot, stops }) => {
                const SlotIcon = slotIcon[slot];
                return (
                  <section key={slot} className={draftStyles.slot} data-slot={slot}>
                    <h3 className={draftStyles.slotLabel}><SlotIcon aria-hidden="true" size={14} />{text.slots[slot]}</h3>
                    <ol className={draftStyles.stops}>
                      {stops.map((stop) => {
                        const card = cards.get(stop.spotId);
                        const missing = unverified.get(stop.spotId) ?? [];
                        const leg = arriving.get(stop.spotId);
                        return (
                          <li key={stop.spotId} className={draftStyles.stop}>
                            {/* A small photo of a catalog spot (B1), beside the stop's text; most stops have none. */}
                            {card?.catalog?.photo ? (
                              <div className={draftStyles.stopPhoto}>
                                <CatalogPhotoFigure photo={card.catalog.photo} name={card.name} size="spot" />
                              </div>
                            ) : null}
                            {leg ? (
                              <p className={draftStyles.driveLine}>
                                <LegIcon leg={leg} />
                                {legText(leg, transport, locale, {
                                  from: cards.get(leg.fromSpotId)?.name ?? leg.fromSpotId,
                                  to: card?.name ?? leg.toSpotId,
                                })}
                              </p>
                            ) : null}
                            <div className={draftStyles.stopHead}>
                              {stop.anchor ? (
                                <span className={draftStyles.anchor} title={stop.anchor.evidence.quote}>
                                  <Clock aria-hidden="true" size={12} />{stop.anchor.time}
                                </span>
                              ) : null}
                              <h4>{card?.name ?? stop.spotId}</h4>
                              {card?.requested ? (
                                <span className={draftStyles.requested}><Star aria-hidden="true" size={11} />{text.requested}</span>
                              ) : null}
                              {/* A catalog spot Tianditu did not place is not in doubt; it just has no point (RAG step 2). */}
                              {card && !(card.catalog && card.mapCheck.status !== "located") ? (
                                <span className={draftStyles.mapBadge} data-located={card.mapCheck.status === "located"}>
                                  <MapPin aria-hidden="true" size={11} />
                                  {card.mapCheck.status === "located" ? text.located(card.mapCheck.district) : text.notLocated}
                                </span>
                              ) : null}
                              <StopCheckBadges check={checks.get(stop.spotId)} text={text} />
                            </div>
                            {stop.anchor ? <p className={draftStyles.anchorReason}>{stop.anchor.reason}</p> : null}
                            <StopWeatherLine line={card ? stopWeather(card, day.date, cityCards) : null} locale={locale} />
                            {card ? <StopFacts card={card} missing={missing} text={text} locale={locale} /> : null}
                          </li>
                        );
                      })}
                    </ol>
                  </section>
                );
              })}
            </div>
            {/* The way on without scrolling back up for the next card (2026-12-06). */}
            {nextDay !== null && onNext ? (
              <button type="button" className={styles.dayNext} onClick={() => onNext(nextDay)}>
                {text.nextDay(nextDay)}<ArrowRight aria-hidden="true" size={14} />
              </button>
            ) : null}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </motion.article>
  );
}

/** The second round on one stop: open or not that day, booking, and whether it was moved. */
function StopCheckBadges({ check, text }: { readonly check: StopCheck | undefined; readonly text: Copy }) {
  if (!check) return null;
  return (
    <>
      {check.status !== "unchecked" ? (
        <span className={draftStyles.checkBadge} data-status={check.status}>
          <CalendarCheck aria-hidden="true" size={11} />{text.check[check.status]}
        </span>
      ) : null}
      {check.reservation ? <span className={draftStyles.checkBadge} data-status="booking">{text.booking(check.reservation.daysAhead)}</span> : null}
      {check.movedFrom !== null ? <span className={draftStyles.checkBadge} data-status="moved">{text.movedFrom(check.movedFrom)}</span> : null}
    </>
  );
}

/** The second round's facts as lines to read, each with the quote it rests on. */
function availabilityLines(card: SpotCard, text: Copy): { label: string; line: string; evidence: SpotEvidence }[] {
  const facts = card.availability;
  if (!facts) return [];
  const opening = text.availabilityLabel;
  const lines = [
    ...(facts.hours ? [{ label: opening, line: text.hours(facts.hours.open, facts.hours.close), evidence: facts.hours.evidence }] : []),
    ...facts.closedWeekdays.map(({ weekday, scope, evidence }) => ({ label: opening, line: text.closedWeekday(text.weekday[weekday], scope), evidence })),
    ...facts.closedRanges.map(({ from, to, scope, evidence }) => ({ label: opening, line: text.closedRange(from, to, scope), evidence })),
    ...(facts.reservation?.required
      ? [{ label: text.facts.reservation, line: text.booking(facts.reservation.daysAhead), evidence: facts.reservation.evidence }]
      : []),
    ...facts.uncertain.map(({ note, evidence }) => ({ label: opening, line: note, evidence })),
  ];
  return lines.filter((item, index) => lines.findIndex(({ line }) => line === item.line) === index).slice(0, 6);
}

function StopFacts({ card, missing, text, locale }: {
  readonly card: SpotCard;
  readonly missing: readonly SpotFact[];
  readonly text: Copy;
  readonly locale: Locale;
}) {
  const facts = sourcedFacts(card);
  const opening = availabilityLines(card, text);
  // What the second round found answers the first round's open questions about opening and booking.
  const stillMissing = missing.filter((fact) => !(card.availability && (
    (fact === "opening" && (card.availability.hours || card.availability.closedWeekdays.length > 0))
    || (fact === "reservation" && card.availability.reservation))));
  const sources = [
    ...(card.location ? [{ key: "location", label: text.facts.location, evidence: card.location }] : []),
    ...facts.map(({ fact, evidence }) => ({ key: fact, label: text.facts[fact], evidence })),
    ...opening.map(({ label, line, evidence }) => ({ key: `opening-${line}`, label, evidence })),
  ];
  return (
    <>
      {/* The catalog's notes are Chinese only, so an English plan shows the label without them. */}
      {card.catalog && locale === "zh" ? <p className={draftStyles.catalogSummary}>{card.catalog.summary}</p> : null}
      {/* Meri's tips for this spot (RAG step 5), such as altitude on a snow mountain. */}
      {card.catalog?.tips?.length && locale === "zh" ? (
        <ul className={draftStyles.stopTips}>
          {card.catalog.tips.map((tip) => (
            <li key={tip.name}><Lightbulb aria-hidden="true" size={12} /><span><strong>{tip.name}</strong>{tip.advice}</span></li>
          ))}
        </ul>
      ) : null}
      {/* How to get there, from the catalog (RAG step 5): what to take, beside the drive time Tianditu gives. */}
      {card.catalog?.access?.length && locale === "zh" ? (
        <ul className={draftStyles.stopTips}>
          {card.catalog.access.map((access) => (
            <li key={`${access.from}-${access.to}`}>
              <Bus aria-hidden="true" size={12} />
              <span><strong>{text.access(access.from)}</strong>{access.modes.join("、")}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {facts.length > 0 || opening.length > 0 ? (
        <dl className={draftStyles.facts}>
          {facts.map(({ fact, evidence }) => (
            <div key={fact}><dt>{text.facts[fact]}</dt><dd>{evidence.quote}</dd></div>
          ))}
          {opening.map(({ label, line }) => (
            <div key={line}><dt>{label}</dt><dd>{line}</dd></div>
          ))}
        </dl>
      ) : null}
      <div className={draftStyles.stopMeta}>
        {card.catalog ? <span className={draftStyles.catalogNote}>{text.catalogNote}</span> : null}
        {stillMissing.length > 0 ? (
          <span className={draftStyles.toCheck}>{text.unverified(stillMissing.map((fact) => text.facts[fact]).join(locale === "zh" ? "、" : ", "))}</span>
        ) : null}
        {sources.length > 0 ? (
          <details className={draftStyles.sources}>
            <summary>{text.sources(sources.length)}</summary>
            <ul>
              {sources.map(({ key, label, evidence }) => (
                <li key={key}>
                  <span className={draftStyles.sourceFact}>{label}</span>
                  <q>{evidence.quote}</q>
                  <a href={evidence.url} target="_blank" rel="noopener noreferrer">
                    {sourceHost(evidence.url)} · {text.checked(checkedDate(evidence, locale))}
                    <ExternalLink aria-hidden="true" size={11} />
                  </a>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
    </>
  );
}

/** The day's photo with what it shows and who took it; a credit opens its source after asking. */
function DayPhoto({ photo }: { readonly photo: PlaceImage }) {
  const href = creditsHref(photo.url);
  return (
    <figure className={draftStyles.banner}>
      <Image src={photo.url} alt={photo.caption} fill sizes="(max-width: 900px) 100vw, 720px" />
      <figcaption>
        <span>{photo.caption}</span>
        {photo.credit && href ? <PhotoSourceCredit className={draftStyles.bannerCredit} href={href} image={photo} /> : null}
      </figcaption>
    </figure>
  );
}

/** The cities in route order with their days; hovering a city shows why it got them. */
function RouteStrip({ route, text }: {
  readonly route: PlanRoute;
  readonly text: Copy;
}) {
  return (
    <div className={draftStyles.route} aria-label={text.routeTitle}>
      <Route aria-hidden="true" size={15} className={draftStyles.routeIcon} />
      <ol>
        {route.cities.map(({ city, days, reason }, index) => (
          <li key={city} title={reason ?? undefined}>
            {index > 0 ? <ArrowRight aria-hidden="true" size={13} className={draftStyles.routeArrow} /> : null}
            <span className={draftStyles.routeCity}>{city}</span>
            <span className={draftStyles.routeDays}>{text.routeDays(days)}</span>
          </li>
        ))}
      </ol>
      {route.source === "fallback" ? <span className={draftStyles.routeFallback}>{text.routeFallback}</span> : null}
    </div>
  );
}

/**
 * A city's blocks for its chip row: where to stay, what to eat and Meri's tips, each with a one-line
 * summary; a block with nothing to show is left out, as its card would show nothing.
 */
function cityModules({ stays, food, tips, access, city, cityPhoto, text, locale, onShowHotel, onShowRestaurant }: {
  /** The city's first day photo, for the stay card when no hotel has one (2026-12-06). */
  readonly cityPhoto: PlaceImage | null;
  readonly stays: readonly CityStay[];
  readonly food: readonly CityFood[];
  readonly tips: readonly CityTip[];
  readonly access: readonly AccessNote[];
  readonly city: string;
  readonly text: Copy;
  readonly locale: Locale;
  readonly onShowHotel: (hotel: HotelOption) => void;
  readonly onShowRestaurant: (restaurant: Restaurant) => void;
}): PlanModule[] {
  const modules: PlanModule[] = [];
  const stay = stays[0];
  if (stay) {
    modules.push({
      key: "stay", icon: <BedDouble size={15} />, label: text.modules.stay,
      // A city split where the days move on (迪庆: 香格里拉, then 德钦) has a stay for each part.
      summary: stays.length > 1 ? text.modules.staySegments(stays.length, stays.map((one) => stayPlace(one)).join(locale === "zh" ? "、" : ", "))
        : stay.status === "found" ? text.modules.stayFound(stays.reduce((sum, { nights }) => sum + nights, 0), stayPlace(stay))
          : stay.status === "none" ? text.modules.stayNone : text.modules.stayUnavailable,
      preview: stayPreview(stays, cityPhoto, locale),
      content: stays.map((one) => <PlanStayCard key={`${one.city}-${one.firstDay}`} stay={one} locale={locale} onShowOnMap={onShowHotel} />),
    });
  }
  const found = food.filter((one): one is Extract<CityFood, { status: "found" }> => one.status === "found");
  if (found.length > 0) {
    modules.push({
      key: "food", icon: <Utensils size={15} />, label: text.modules.food,
      summary: text.modules.foodSummary(found.reduce((sum, one) => sum + one.dishes.length, 0),
        found.reduce((sum, one) => sum + one.restaurants.length + one.mentioned.length, 0)),
      preview: foodPreview(found, locale),
      content: found.map((one) => <PlanFoodCard key={`${one.city}-${one.lastDay}`} food={one} locale={locale} onShowOnMap={onShowRestaurant} />),
    });
  }
  if (tips.length > 0 || access.length > 0) {
    modules.push({
      key: "tips", icon: <Lightbulb size={15} />, label: text.modules.tips,
      summary: [tips.length ? text.modules.tipCount(tips.length) : null, access.length ? text.modules.accessCount(access.length) : null]
        .filter(Boolean).join(" · "),
      preview: { image: null, teaser: tips[0] ? `${tips[0].name}${locale === "zh" ? "：" : ": "}${tips[0].advice}` : access[0] ? `${access[0].from} → ${access[0].to}${access[0].modes.length ? ` · ${access[0].modes.join(" / ")}` : ""}` : "" },
      content: <PlanTipsCard city={city} tips={tips} access={access} locale={locale} />,
    });
  }
  return modules;
}

/** A stay block's preview card: the hotel the plan leads with, its photo and its reference rate. */
function stayPreview(stays: readonly CityStay[], cityPhoto: PlaceImage | null, locale: Locale): PlanModule["preview"] {
  const city = cityPhoto ? { url: cityPhoto.url, credit: cityPhoto.credit ?? null } : null;
  const found = stays.find((one): one is Extract<CityStay, { status: "found" }> => one.status === "found");
  const pick = found ? found.recommended ?? found.tiers.find(({ tier }) => tier === "comfort") ?? found.tiers[0] ?? null : null;
  if (!pick) return { image: city, teaser: "" };
  const { hotel, detail } = pick;
  const url = hotel.image ?? detail?.images[0] ?? null;
  const price = hotel.pricePerNight
    ? locale === "zh" ? `约 ¥${Math.round(hotel.pricePerNight.amount)} 起/晚` : `from about ¥${Math.round(hotel.pricePerNight.amount)} a night`
    : null;
  return { image: url ? { url, credit: null } : city, teaser: [hotel.name, price].filter(Boolean).join(" · ") };
}

/** A food block's preview card: a dish photo from the catalog where one has it, and the dishes by name. */
function foodPreview(found: readonly Extract<CityFood, { status: "found" }>[], locale: Locale): PlanModule["preview"] {
  const dishes = found.flatMap(({ dishes: list }) => list);
  const pictured = dishes.find((dish) => dish.evidence === null && dish.photo);
  const photo = pictured && pictured.evidence === null ? pictured.photo ?? null : null;
  const names = dishes.slice(0, 4).map(({ name }) => name);
  const places = found.flatMap(({ restaurants }) => restaurants).slice(0, 1).map(({ name }) => name);
  return {
    image: photo ? { url: photo.url, credit: `${photo.author} · ${photo.license}` } : null,
    teaser: [names.join(locale === "zh" ? " · " : ", "), ...places].filter(Boolean).join(locale === "zh" ? "；" : "; "),
  };
}

/** Where a stay is, in a word: the guides' area when it was searched there, else the stop or city. */
function stayPlace(stay: CityStay): string {
  return stay.near.area?.name ?? stay.near.name;
}

/** The day the city run containing this day begins, where its chip row sits. */
function cityStartOf(days: readonly PlanDay[], index: number): number {
  let start = index;
  while (start > 0 && days[start - 1].city === days[index].city && days[start - 1].province === days[index].province) start -= 1;
  return days[start].day;
}

/** Tonight's stay for a day: the stay whose nights include it, by place, with the day its city's chips sit on. */
function tonightOf(day: PlanDay, stays: readonly CityStay[], cityStart: number): { place: string; cityStart: number } | null {
  const stay = stays.find((one) => one.province === day.province && one.city === day.city
    && day.day >= one.firstDay && day.day < one.firstDay + one.nights);
  return stay ? { place: stayPlace(stay), cityStart } : null;
}

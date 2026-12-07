"use client";

import { Check, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";

import { useLocale } from "@/components/i18n/locale-context";
import type { Locale } from "@/domain/locale/locale";
import type { PlanActivity, PlanQuestion, PlanStage, QuestionStep } from "@/domain/plan/plan-progress";
import type { TripFact } from "@/domain/plan/trip-facts";
import type { PlanTool } from "@/domain/plan/step-plan";

import type { ProgressView, StageView } from "./plan-progress-view";
import styles from "./plan-run-activity.module.css";

const join = (locale: Locale, items: readonly string[]) => items.join(locale === "zh" ? "、" : ", ");

/** A few names, then how many more, so a long search fits on one line. */
function names(locale: Locale, items: readonly string[]): string {
  const shown = items.slice(0, 4);
  const rest = items.length - shown.length;
  return join(locale, shown) + (rest > 0 ? (locale === "zh" ? ` 等 ${items.length} 个` : ` +${rest}`) : "");
}

const copy = {
  en: {
    title: "Meri is planning",
    done: "Plan ready",
    showLog: "How it was made",
    hideLog: "Hide",
    stopped: "Planning stopped",
    waiting: "Waiting for your answer",
    answered: (question: string, choice: string | null) => `${question} → ${choice ?? "left to Meri"}`,
    factsAnswered: (facts: readonly TripFact[]) => facts.length
      ? `Added ${facts.map((fact) => ({ dates: "dates", origin: "starting point", transport: "way of travelling" })[fact]).join(", ")}`
      : "Planned without extra trip details",
    stages: {
      scope: "Read the trip", research: "Research spots", map: "Locate on Tianditu", planner: "Meri's plan", route: "Plan the route", transfers: "Between cities",
      days: "Choose each day's spots", verify: "Check opening and booking", drive: "Getting around", outfit: "Dress for the weather", stays: "Places to stay", food: "Where to eat", photos: "Pick day photos", save: "Save the plan",
    } satisfies Record<PlanStage, string>,
    summary: (stage: PlanStage, s: Readonly<Record<string, number>>): string => {
      switch (stage) {
        case "scope": return `${s.cities} ${s.cities === 1 ? "city" : "cities"}`;
        case "research": return `${s.cards} cards · ${s.sourced} sourced` + (s.catalog ? ` · ${s.catalog} from Meri's notes` : "") + ` · ${s.searches} searches`;
        case "map": return `located ${s.located}/${s.checked} · ${s.lookups} lookups`;
        case "planner": return `${s.steps} ${s.steps === 1 ? "step" : "steps"}` + (s.replans ? ` · adjusted ${s.replans} ${s.replans === 1 ? "time" : "times"}` : "")
          + (s.fixed ? " · fixed order" : "");
        case "route": return `${s.cities} ${s.cities === 1 ? "city" : "cities"} · ${s.days} ${s.days === 1 ? "day" : "days"}`;
        case "days": return `${s.stops} stops over ${s.days} ${s.days === 1 ? "day" : "days"}` + (s.conflicts ? ` · ${s.conflicts} to resolve` : "");
        case "verify": return `checked ${s.checked}/${s.stops}` + (s.reservations ? ` · ${s.reservations} need booking` : "")
          + (s.moved ? ` · ${s.moved} moved` : "") + (s.closed ? ` · ${s.closed} closed` : "");
        case "transfers": return `${s.estimated}/${s.legs} ${s.legs === 1 ? "leg" : "legs"} estimated` + (s.lookups ? ` · ${s.lookups} lookups` : "");
        case "drive": return `${s.legs} ${s.legs === 1 ? "leg" : "legs"}` + (s.lookups ? ` · ${s.lookups} lookups` : "")
          + (s.fitted ? ` · ${s.fitted} ${s.fitted === 1 ? "day" : "days"} fitted to the tickets` : "");
        case "outfit": return `${s.days} ${s.days === 1 ? "day" : "days"} dressed` + (s.extras ? ` · ${s.extras} extras from Meri` : "")
          + (s.no_dates ? " · no travel dates" : s.beyond ? " · dates past the forecast" : s.no_weather ? " · weather not found" : "");
        case "stays": return `${s.found}/${s.cities} ${s.cities === 1 ? "city" : "cities"} with hotels` + (s.picks ? ` · ${s.picks} picked for you` : "");
        case "food": return `${s.dishes} dishes · ${s.restaurants} restaurants on the map` + (s.mentioned ? ` · ${s.mentioned} from articles` : "");
        case "photos": return `${s.photos} ${s.photos === 1 ? "photo" : "photos"}`;
        case "save": return `version ${s.version}`;
      }
    },
    activity: (activity: PlanActivity, locale: Locale): string => {
      switch (activity.kind) {
        case "nominating": return `${activity.city} · picking the spots it's known for`;
        case "catalog": return `${activity.city} · ${activity.spots} ${activity.spots === 1 ? "spot" : "spots"} from Meri's notes`;
        case "searching": return `${activity.city} · searching ${names(locale, activity.names)} (${activity.done}/${activity.total})`;
        case "reviewing": return `${activity.city} · reading ${activity.sources} results, one more search if needed`;
        case "extracting": return `${activity.city} · quoting sources from ${activity.sources} results`;
        case "locating": return `${activity.spot} · ${activity.done}/${activity.total}`;
        case "forecasting": return `${activity.city} · weather at ${activity.points} ${activity.points === 1 ? "place" : "places"}`;
        case "routing": return `${activity.cities} ${activity.cities === 1 ? "city" : "cities"}, ${activity.days} days` + (activity.attempt > 1 ? ` · attempt ${activity.attempt}` : "");
        case "drafting": return `${activity.city} · day ${activity.days.join(", ")}` + (activity.attempt > 1 ? ` · attempt ${activity.attempt}` : "");
        case "verifying": return `${activity.spot} · ${activity.done}/${activity.total}`;
        case "driving": return `${activity.from} → ${activity.to} · ${activity.done}/${activity.total}`;
        case "trains": return `trains ${activity.from} → ${activity.to} · search ${activity.done}`;
        case "flights": return `flights ${activity.from} → ${activity.to} · search ${activity.done}`;
        case "hotels": return `${activity.city} · hotels near ${activity.near} (${activity.done}/${activity.total})`;
        case "food": return `${activity.city} · local food (${activity.done}/${activity.total})`;
        case "repairing": return `re-planning day ${activity.days.join(", ")} · round ${activity.round}`;
        case "step_planning": return (activity.version === 0 ? "writing the step list" : `adjusting the plan (${activity.version})`)
          + (activity.attempt > 1 ? ` · attempt ${activity.attempt}` : "");
      }
    },
    verifyDetail: (rounds: number) => rounds === 0 ? "Nothing closed on its day." : `${rounds} repair ${rounds === 1 ? "round" : "rounds"}.`,
    city: (city: string, cards: number, sourced: number, searches: number, catalog: number) =>
      `${city} · ${cards} cards, ${sourced} sourced` + (catalog ? `, ${catalog} from Meri's notes` : "") + `, ${searches} searches`,
    cityStatus: { ready: "", partial: " · incomplete", unavailable: " · nothing found", deferred: " · later" },
    mapDetail: (located: number, notLocated: number) => `${located} located, ${notLocated} not found on the map`,
    mapStopped: "A lookup failed, so the check stopped there with no retry.",
    routeAuto: "Days shared out automatically.",
    tools: {
      research_more: "research more", plan_route: "route", plan_days: "days", verify: "check", transport: "transport",
      drive: "getting around", outfits: "outfits", stays: "stays", food: "food",
    } satisfies Record<PlanTool, string>,
    planVersion: (version: number) => (version === 0 ? "First plan" : `Adjustment ${version}`),
    planTrigger: { step_failed: "a step failed", days_left_open: "days left open", still_closed: "stops still closed" },
    fixedOrder: "the fixed order",
    finishedLine: (stage: string) => `${stage} done`,
  },
  zh: {
    title: "Meri 正在规划",
    done: "计划已生成",
    showLog: "查看过程",
    hideLog: "收起",
    stopped: "规划中止",
    waiting: "等你回答",
    answered: (question: string, choice: string | null) => `${question} → ${choice ?? "交给 Meri 决定"}`,
    factsAnswered: (facts: readonly TripFact[]) => facts.length
      ? `补充了${facts.map((fact) => ({ dates: "出发日期", origin: "出发地", transport: "交通方式" })[fact]).join("、")}`
      : "先不补充，按大概来排",
    stages: {
      scope: "读取行程范围", research: "调研景点", map: "天地图定位", planner: "Meri 的计划", route: "规划路线", transfers: "查转场",
      days: "按天选景点", verify: "核实开放与预约", drive: "查交通", outfit: "搭配穿衣", stays: "找住处", food: "找吃的", photos: "配图", save: "保存计划",
    } satisfies Record<PlanStage, string>,
    summary: (stage: PlanStage, s: Readonly<Record<string, number>>): string => {
      switch (stage) {
        case "scope": return `${s.cities} 座城市`;
        case "research": return `${s.cards} 张卡 · ${s.sourced} 条有出处` + (s.catalog ? ` · ${s.catalog} 张来自 Meri 的整理` : "") + ` · ${s.searches} 次搜索`;
        case "map": return `定位 ${s.located}/${s.checked} · ${s.lookups} 次查询`;
        case "planner": return `${s.steps} 步` + (s.replans ? ` · 调整 ${s.replans} 次` : "") + (s.fixed ? " · 按固定顺序" : "");
        case "route": return `${s.cities} 座城市 · ${s.days} 天`;
        case "days": return `${s.days} 天 · ${s.stops} 个景点` + (s.conflicts ? ` · ${s.conflicts} 项待处理` : "");
        case "verify": return `核实 ${s.checked}/${s.stops}` + (s.reservations ? ` · ${s.reservations} 处需预约` : "")
          + (s.moved ? ` · ${s.moved} 处换日` : "") + (s.closed ? ` · ${s.closed} 处关闭` : "");
        case "transfers": return `估算 ${s.estimated}/${s.legs} 段` + (s.lookups ? ` · 查询 ${s.lookups} 次` : "");
        case "drive": return `${s.legs} 段路程` + (s.lookups ? ` · 查询 ${s.lookups} 次` : "") + (s.fitted ? ` · ${s.fitted} 天按车票时间调整` : "");
        case "outfit": return `${s.days} 天穿搭` + (s.extras ? ` · Meri 补充 ${s.extras} 样` : "")
          + (s.no_dates ? " · 没有出发日期" : s.beyond ? " · 日期超出预报范围" : s.no_weather ? " · 没查到天气" : "");
        case "stays": return `${s.found}/${s.cities} 座城找到住处` + (s.picks ? ` · 按偏好推荐 ${s.picks} 家` : "");
        case "food": return `${s.dishes} 道特色菜 · ${s.restaurants} 家已核实` + (s.mentioned ? ` · ${s.mentioned} 家来自文章` : "");
        case "photos": return `${s.photos} 张`;
        case "save": return `第 ${s.version} 版`;
      }
    },
    activity: (activity: PlanActivity, locale: Locale): string => {
      switch (activity.kind) {
        case "nominating": return `${activity.city} · 提名代表景点`;
        case "catalog": return `${activity.city} · 从 Meri 的整理取 ${activity.spots} 个景点`;
        case "searching": return `${activity.city} · 搜索 ${names(locale, activity.names)}（${activity.done}/${activity.total}）`;
        case "reviewing": return `${activity.city} · 检查 ${activity.sources} 条结果，必要时补查一次`;
        case "extracting": return `${activity.city} · 从 ${activity.sources} 条结果摘录出处`;
        case "locating": return `${activity.spot} · ${activity.done}/${activity.total}`;
        case "forecasting": return `${activity.city} · 查 ${activity.points} 处天气`;
        case "routing": return `${activity.cities} 座城市、${activity.days} 天` + (activity.attempt > 1 ? ` · 第 ${activity.attempt} 次` : "");
        case "drafting": return `${activity.city} · 第 ${activity.days.join("、")} 天` + (activity.attempt > 1 ? ` · 第 ${activity.attempt} 次` : "");
        case "verifying": return `${activity.spot} · ${activity.done}/${activity.total}`;
        case "driving": return `${activity.from} → ${activity.to} · ${activity.done}/${activity.total}`;
        case "trains": return `查车次 ${activity.from} → ${activity.to} · 第 ${activity.done} 次`;
        case "flights": return `查航班 ${activity.from} → ${activity.to} · 第 ${activity.done} 次`;
        case "hotels": return `${activity.city} · 查${activity.near}附近的酒店（${activity.done}/${activity.total}）`;
        case "food": return `${activity.city} · 查当地美食（${activity.done}/${activity.total}）`;
        case "repairing": return `重排第 ${activity.days.join("、")} 天 · 第 ${activity.round} 轮`;
        case "step_planning": return (activity.version === 0 ? "写步骤清单" : `第 ${activity.version} 次调整`)
          + (activity.attempt > 1 ? ` · 第 ${activity.attempt} 次` : "");
      }
    },
    verifyDetail: (rounds: number) => rounds === 0 ? "所有景点当天都能去。" : `修正了 ${rounds} 轮。`,
    city: (city: string, cards: number, sourced: number, searches: number, catalog: number) =>
      `${city} · ${cards} 张卡，${sourced} 条有出处` + (catalog ? `，${catalog} 张来自 Meri 的整理` : "") + `，${searches} 次搜索`,
    cityStatus: { ready: "", partial: " · 未全部完成", unavailable: " · 没有找到", deferred: " · 稍后" },
    mapDetail: (located: number, notLocated: number) => `已定位 ${located} 个，${notLocated} 个位置未核实`,
    mapStopped: "有一次查询失败，按规则在那里停止，没有重试。",
    routeAuto: "自动分配天数。",
    tools: {
      research_more: "补查", plan_route: "定路线", plan_days: "排每天", verify: "核实", transport: "查交通",
      drive: "开车路段", outfits: "穿什么", stays: "住哪里", food: "吃什么",
    } satisfies Record<PlanTool, string>,
    planVersion: (version: number) => (version === 0 ? "初版" : `第 ${version} 次调整`),
    planTrigger: { step_failed: "有一步失败", days_left_open: "有天没排满", still_closed: "仍有景点关闭" },
    fixedOrder: "固定顺序",
    finishedLine: (stage: string) => `${stage}完成`,
  },
} as const;

type Copy = (typeof copy)[Locale];

function formatMs(ms: number): string {
  if (ms < 1000) return `${(ms / 1000).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** A clock for the stage that is running, from the time the server says it started. */
function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  return now;
}

/**
 * The live activity of a plan run, like a terminal log: the running stage turns and
 * counts, with a line for what it is doing right now; finished stages fold into one ✓
 * line with their numbers and time, and open to show the details. Everything shown came
 * from a run event: there is no estimated progress.
 */
export function PlanRunActivity({ view }: { readonly view: ProgressView }) {
  const locale = useLocale();
  const text = copy[locale];
  const running = view.finished === null && view.question === null;
  const now = useNow(running);
  const [open, setOpen] = useState<PlanStage | null>(null);
  // A finished plan's log folds into its header line (2026-11-27 re-layout): it is history by then.
  const [expanded, setExpanded] = useState(false);
  const folded = view.finished?.status === "succeeded" && !expanded;
  // The clock counts Meri's work only: it stops while the run waits for an answer.
  const elapsed = view.finished ? view.finished.ms : view.startedAt === null
    ? 0
    : Math.max(0, (view.waitingSince ?? now) - view.startedAt - view.waitedMs);
  const lastDone = [...view.stages].reverse().find(({ status }) => status === "done");
  const title = view.finished !== null
    ? view.finished.status === "succeeded" ? text.done : text.stopped
    : view.question ? text.waiting : text.title;

  return (
    <section className={styles.feed} data-state={view.finished?.status ?? "running"} aria-label={title}>
      <header className={styles.head}>
        <span className={styles.title}>{view.finished?.status === "succeeded" ? "✓ " : ""}{title}</span>
        <span className={styles.clock}>{formatMs(elapsed)}</span>
        {view.finished?.status === "succeeded" ? (
          <button type="button" className={styles.foldToggle} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? text.hideLog : text.showLog}
          </button>
        ) : null}
      </header>
      {folded ? null : <ol className={styles.stages}>
        {/* Meri's plan runs only with PLANNER_MODE=plan-execute (P1); the workflow never starts it. */}
        {view.stages.filter((stage) => stage.stage !== "planner" || stage.status !== "pending").map((stage) => (
          <StageRow key={stage.stage} stage={stage} view={view} text={text} locale={locale} now={now}
            open={open === stage.stage} onToggle={() => setOpen(open === stage.stage ? null : stage.stage)} />
        ))}
      </ol>}
      <span className={styles.srOnly} role="status">{lastDone ? text.finishedLine(text.stages[lastDone.stage]) : ""}</span>
    </section>
  );
}

function StageRow({ stage, view, text, locale, now, open, onToggle }: {
  readonly stage: StageView;
  readonly view: ProgressView;
  readonly text: Copy;
  readonly locale: Locale;
  readonly now: number;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const label = text.stages[stage.stage];
  if (stage.status === "pending") {
    // A stage the run never reached stays dim, also after the run stopped.
    return (
      <li className={styles.row} data-status="pending">
        <span className={styles.mark} aria-hidden="true">○</span>
        <span className={styles.label}>{label}</span>
      </li>
    );
  }
  if (stage.status === "running") {
    const stopped = view.finished !== null;
    // Only the stage that asked waits; the check beside the transport question keeps working (W1).
    const waiting = !stopped && view.question !== null && stage.stage === askingStage(view.question);
    return (
      <li className={styles.row} data-status={stopped ? "stopped" : waiting ? "waiting" : "running"} aria-current={stopped ? undefined : "step"}>
        <span className={styles.mark} aria-hidden="true">{stopped ? "×" : waiting ? "?" : <span className={styles.spinner}>✻</span>}</span>
        <span className={styles.label}>{label}{waiting ? <span className={styles.waitingTag}>{text.waiting}</span> : null}</span>
        {stopped || waiting || stage.startedAt === null
          ? null
          : <span className={styles.time}>{formatMs(Math.max(0, now - stage.startedAt))}</span>}
        {stage.activities.length > 0 ? (
          <ul className={styles.activity}>
            {stage.activities.map((activity) => {
              const line = text.activity(activity, locale);
              // Keyed by the line itself, so each real change replays the colour cue.
              return <li key={("city" in activity ? activity.city : activity.kind) + line}>{line}</li>;
            })}
          </ul>
        ) : null}
      </li>
    );
  }

  const details = stageDetails(stage.stage, view, text);
  return (
    <li className={styles.row} data-status="done" data-open={open}>
      <span className={styles.mark} aria-hidden="true"><Check size={13} strokeWidth={3} /></span>
      {details.length > 0 ? (
        <button type="button" className={styles.toggle} aria-expanded={open} onClick={onToggle}>
          <span className={styles.label}>{label}</span>
          <span className={styles.summary}>{text.summary(stage.stage, stage.summary)}</span>
          <ChevronRight aria-hidden="true" size={13} className={styles.chevron} />
        </button>
      ) : (
        <span className={styles.toggle}>
          <span className={styles.label}>{label}</span>
          <span className={styles.summary}>{text.summary(stage.stage, stage.summary)}</span>
        </span>
      )}
      <span className={styles.time}>{stage.ms === null ? "" : formatMs(stage.ms)}</span>
      {open && details.length > 0 ? (
        <ul className={styles.details}>{details.map((line) => <li key={line}>{line}</li>)}</ul>
      ) : null}
    </li>
  );
}

/** What a finished stage opens to show, from the events it sent. */
function stageDetails(stage: PlanStage, view: ProgressView, text: Copy): string[] {
  if (stage === "research") {
    return view.cities.map(({ city, cards, sourced, searches, status, ms, catalog }) =>
      `${text.city(city, cards, sourced, searches, catalog ?? 0)}${text.cityStatus[status]} · ${formatMs(ms)}`);
  }
  if (stage === "planner") {
    // Each list the run followed: which phases ran together (∥), and why it changed.
    return view.plans.map(({ version, source, reason, trigger, about, phases }) => {
      const steps = phases.map((phase) => phase.map(({ tool, city }) => `${text.tools[tool]}${city ? ` ${city}` : ""}`).join(" ∥ ")).join(" → ");
      const why = trigger ? `${text.planTrigger[trigger]}${about.length ? `（${about.join("、")}）` : ""}` : "";
      return `${text.planVersion(version)}${why ? ` · ${why}` : ""}：${steps}${source === "fixed" ? ` · ${text.fixedOrder}` : reason ? ` · ${reason}` : ""}`;
    });
  }
  if (stage === "map" && view.map) {
    return [text.mapDetail(view.map.located, view.map.notLocated), ...(view.map.status === "stopped" ? [text.mapStopped] : [])];
  }
  if (stage === "verify") {
    const verify = view.stages.find(({ stage: item }) => item === "verify");
    return verify?.status === "done" ? [text.verifyDetail(verify.summary.rounds ?? 0)] : [];
  }
  const answered = (step: QuestionStep) => view.answers.filter((answer) => answer.step === step)
    .map(({ question, choice }) => text.answered(question, choice));
  if (stage === "transfers") return answered("transfer-legs");
  if (stage === "scope") {
    return view.answers.filter(({ step }) => step === "trip-facts").map(({ facts }) => text.factsAnswered(facts ?? []));
  }
  if (stage === "route" && view.route) {
    return [
      ...answered("plan-route"),
      ...view.route.cities.map(({ city, days, reason }) => `${city} · ${days}${reason ? ` · ${reason}` : ""}`),
      ...view.route.omitted.map(({ city, reason }) => `${city} ×${reason ? ` · ${reason}` : ""}`),
      ...(view.route.source === "fallback" ? [text.routeAuto] : []),
    ];
  }
  return [];
}

const questionCopy = {
  en: {
    eyebrow: "A quick question first", skip: "You decide", failed: "That didn’t go through. Try again.",
    received: "Got it. Meri goes on as soon as the current check is done.",
    own: "Or tell Meri what you’d like", ownPlaceholder: "e.g. less time in Dali, an extra day in Shangri-La", send: "Send",
  },
  zh: {
    eyebrow: "Meri 想先问一句", skip: "你来定", failed: "没有发送成功，请再试一次。",
    received: "收到了，手上的核实一完成就接着排。",
    own: "或者告诉 Meri 你的想法", ownPlaceholder: "例：大理少待，香格里拉多一天", send: "发送",
  },
} as const;

/** An option's label, null to let Meri decide, or the traveller's own words (1.2018). */
/** The stage whose step asked: the route, or the transport legs (1.2112). */
export function askingStage(question: Pick<PlanQuestion, "step">): PlanStage {
  if (question.step === "trip-facts") return "scope";
  return question.step === "transfer-legs" ? "transfers" : "route";
}

export type QuestionAnswer = { readonly choice: string | null } | { readonly text: string };

/**
 * The question a run waits on. Choosing an option, letting Meri decide, or writing their own
 * answer resumes the run; the answer is kept as a preference. Shown again after a refresh until
 * answered. The transport question (1.2112) takes options only, so it has no box for words.
 */
export function PlanQuestionCard({ question, onAnswer, dialog = false }: {
  readonly question: PlanQuestion;
  readonly onAnswer: (answer: QuestionAnswer) => Promise<void>;
  /** Shown as a pop-up over the plan page (2026-12-07): larger text and buttons. */
  readonly dialog?: boolean;
}) {
  const locale = useLocale();
  const text = questionCopy[locale];
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  // Answered while the run still works: the card stays until the run takes the answer (W1).
  const [received, setReceived] = useState(false);
  const [own, setOwn] = useState("");
  const send = (answer: QuestionAnswer) => {
    setSending(true);
    setFailed(false);
    onAnswer(answer).then(() => setReceived(true), () => {
      setFailed(true);
      setSending(false);
    });
  };
  const choose = (choice: string | null) => send({ choice });
  return (
    <section className={styles.question} data-dialog={dialog || undefined} aria-labelledby={`question-${question.id}`}>
      <span className={styles.questionEyebrow}>{text.eyebrow}</span>
      <p className={styles.questionText} id={`question-${question.id}`}>{question.text}</p>
      <div className={styles.options}>
        {question.options.map(({ label }) => (
          <button key={label} type="button" className={styles.option} disabled={sending} onClick={() => choose(label)}>{label}</button>
        ))}
        <button type="button" className={styles.option} data-skip="true" disabled={sending} onClick={() => choose(null)}>{text.skip}</button>
      </div>
      {question.step === "transfer-legs" ? null : <form
        className={styles.ownAnswer}
        onSubmit={(event) => {
          event.preventDefault();
          if (own.trim()) send({ text: own.trim() });
        }}
      >
        <label className={styles.ownLabel} htmlFor={`own-${question.id}`}>{text.own}</label>
        <div className={styles.ownRow}>
          <input
            id={`own-${question.id}`}
            className={styles.ownInput}
            value={own}
            maxLength={160}
            placeholder={text.ownPlaceholder}
            disabled={sending}
            onChange={(event) => setOwn(event.target.value)}
          />
          <button type="submit" className={styles.ownSend} disabled={sending || !own.trim()}>{text.send}</button>
        </div>
      </form>}
      {failed ? <p className={styles.questionError} role="alert">{text.failed}</p> : null}
      {received ? <p className={styles.ownLabel} role="status">{text.received}</p> : null}
    </section>
  );
}

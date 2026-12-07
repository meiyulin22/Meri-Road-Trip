"use client";

import { ArrowLeft, Eye } from "lucide-react";
import Image from "next/image";
import Link from "next/link";

import { useLocale, useMessages } from "@/components/i18n/locale-context";
import preferenceStyles from "@/components/preferences/preference-memory.module.css";
import type { PlanVersion } from "@/domain/plan/plan-run";
import { parseExactDays } from "@/domain/trip-state/trip-dates";

import { SamplePdfExportHeading } from "./pdf-export/sample-export-button";
import { ReadOnlyPlan } from "./plan-draft-section";
import { PlanFacts } from "./plan-handoff-page";
import handoffStyles from "./plan-handoff-page.module.css";
import type { ProgressView } from "./plan-progress-view";
import styles from "./trip-plan.module.css";

const copy = {
  en: {
    eyebrow: "SAMPLE TRIP",
    made: (date: string) => `A real plan Meri made on ${date}. View only: nothing here can be changed or planned again.`,
    log: "Open “How it was made” to see each step: the research, Meri's plan and how it changed, the checks and the questions.",
    endDate: "End date",
    itinerary: "Itinerary",
    preferences: "What the traveller asked for",
    none: "No preferences: Meri planned with its defaults.",
  },
  zh: {
    eyebrow: "示范行程",
    made: (date: string) => `这是 Meri 在 ${date} 真实生成的计划，只能查看，不能修改或重新生成。`,
    log: "展开「查看过程」可以看到每一步：调研、Meri 的计划和调整、核实、提问。",
    endDate: "结束日期",
    itinerary: "行程安排",
    preferences: "旅行者的偏好",
    none: "没有偏好，Meri 按默认方式规划。",
  },
} as const;

/**
 * A sample trip (C1): a real saved plan, read-only, for every visitor. The facts and preferences it
 * was made from, the run's log folded under its header, then the plan itself.
 */
export function SamplePlanPage({ slug, version, progress }: {
  readonly slug: string;
  readonly version: PlanVersion;
  readonly progress: ProgressView | null;
}) {
  const locale = useLocale();
  const words = useMessages();
  const text = copy[locale];
  const state = version.tripState;
  const name = state.name.state === "missing" ? text.eyebrow : state.name.value;
  const made = version.createdAt.slice(0, 10);
  return (
    <div className={styles.page}>
      <div className={styles.background} aria-hidden="true" />
      <div className={styles.sheet}>
        <header className={styles.topBar}>
          <Link className={styles.brandLockup} href="/" aria-label="Meri">
            <Image src="/brand/meri-home-mountain.webp" width={52} height={40} alt="" />
            <span>Meri</span>
          </Link>
          <Link className={styles.backLink} href="/" aria-label={words.plan.backToHome}>
            <ArrowLeft aria-hidden="true" size={16} />
            <span>{words.plan.backToHome}</span>
          </Link>
        </header>
        <main className={styles.heading}>
          <p className={styles.eyebrow}><Eye aria-hidden="true" size={13} /> {text.eyebrow}</p>
          <h1>{name}</h1>
          <p className={styles.overview}>{text.made(made)} {progress ? text.log : ""}</p>
          <PlanFacts state={state} words={words} endDateLabel={text.endDate} dayCount={parseExactDays(state.duration)} addDates={null} />
          <section className={preferenceStyles.memories} aria-labelledby="sample-preferences-heading">
            <div className={preferenceStyles.header}><h2 id="sample-preferences-heading">{text.preferences}</h2></div>
            {version.preferences.length === 0 ? <p className={preferenceStyles.hint}>{text.none}</p> : (
              <ul className={preferenceStyles.chips}>
                {version.preferences.map((preference) => (
                  <li key={preference.id} title={words.plan.youSaid(preference.quote)}>{preference.label}</li>
                ))}
              </ul>
            )}
          </section>
          <div className={handoffStyles.itinerary}>
            <section className={handoffStyles.itineraryHeading} aria-labelledby="plan-itinerary-heading">
              <SamplePdfExportHeading title={text.itinerary} slug={slug} locale={locale} />
              <ReadOnlyPlan plan={version.plan} progress={progress}
                transport={state.transportPreference.state === "known" ? state.transportPreference.value : null} />
            </section>
          </div>
        </main>
      </div>
    </div>
  );
}

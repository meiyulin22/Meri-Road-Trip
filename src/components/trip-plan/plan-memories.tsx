"use client";

import { Info } from "lucide-react";
import { useEffect, useState } from "react";

import { useLocale } from "@/components/i18n/locale-context";
import { PreferenceMemory } from "@/components/preferences/preference-memory";
import memoryStyles from "@/components/preferences/preference-memory.module.css";
import type { PlanHandoff } from "@/domain/plan/plan-handoff";
import type { PlanPreference } from "@/domain/plan/trip-preference";

import { listPreferences } from "./plan-preferences-model";

const copy = {
  en: {
    unavailable: "Meri couldn’t read your preferences from the conversation. You can add them here.",
    empty: "Nothing yet. Tell Meri your pace, how much walking suits you, who’s coming along, or anything to avoid.",
    pending: "New preferences don’t change the days below. Meri will use them the next time you adjust the plan.",
  },
  zh: {
    unavailable: "这次没能从对话里提取偏好，可以在这里自己添加。",
    empty: "还没有记下偏好。可以告诉 Meri 你的节奏、能走多少路、和谁同行，或者不想去什么地方。",
    pending: "新加的偏好不会改动下面的行程，下次调整行程时 Meri 会用上。",
  },
} as const;

/**
 * What Meri remembers for this trip, on the plan page: the shared list (U1) with the plan's own
 * notes. Each preference shows a short label; hovering shows the traveller's own words, which are
 * what the planner reads. Ones added after the handoff wait for the next change to the plan and
 * never re-plan the current days on their own.
 */
export function PlanMemories({ tripId, handoff, refreshKey = 0 }: {
  readonly tripId: string;
  readonly handoff: PlanHandoff;
  /** Changes when the plan saved a preference itself, such as an answer to its question. */
  readonly refreshKey?: number;
}) {
  const locale = useLocale();
  const text = copy[locale];
  const [preferences, setPreferences] = useState<readonly PlanPreference[]>(handoff.preferences);
  // An answer to the plan's own question shaped the plan too, though it came after the handoff.
  const usedByPlan = new Set([
    ...handoff.preferences.map(({ id }) => id),
    ...preferences.filter(({ source }) => source === "question").map(({ id }) => id),
  ]);

  // The saved list can be newer than the handoff: preferences added before a refresh.
  useEffect(() => {
    let active = true;
    listPreferences(tripId).then((saved) => { if (active) setPreferences(saved); }).catch(() => {});
    return () => { active = false; };
  }, [refreshKey, tripId]);

  const waiting = preferences.some(({ id }) => !usedByPlan.has(id));
  return (
    <PreferenceMemory
      tripId={tripId}
      source="plan_page"
      headingId="plan-preferences-heading"
      preferences={preferences}
      onPreferencesChange={setPreferences}
      empty={handoff.preferenceStatus === "unavailable" ? text.unavailable : text.empty}
      notes={waiting ? <p className={memoryStyles.note}><Info aria-hidden="true" size={13} />{text.pending}</p> : null}
    />
  );
}

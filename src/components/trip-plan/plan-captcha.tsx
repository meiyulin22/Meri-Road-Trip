"use client";

import type {} from "altcha/types/react";
import { ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { Locale } from "@/domain/locale/locale";

import draftStyles from "./plan-draft.module.css";

const copy = {
  en: {
    title: "One more check before this plan",
    body: "This network already made a plan today. Tick the box below — your browser does a second of work, no puzzles — and the plan starts by itself.",
    failed: "That check did not go through. Please tick the box again.",
  },
  zh: {
    title: "生成前再确认一下",
    body: "这个网络今天已经生成过一次计划。勾一下下面的框（浏览器自己算一两秒，不用找图），计划会自动开始。",
    failed: "刚才的验证没有通过，请再勾一次。",
  },
} as const;

/**
 * The ALTCHA check before an address's second new plan of a Beijing day (2026-12-07). The widget is
 * loaded only here, solves a proof-of-work challenge from /api/captcha/challenge, and hands the
 * payload back; the plan page then starts the run with it.
 */
export function PlanCaptcha({ locale, failed, onSolved }: {
  readonly locale: Locale;
  /** The last payload was refused: say so above the box. */
  readonly failed: boolean;
  readonly onSolved: (payload: string) => void;
}) {
  const text = copy[locale];
  const widget = useRef<HTMLElement>(null);
  const [loaded, setLoaded] = useState(false);
  const solved = useRef(onSolved);
  useEffect(() => { solved.current = onSolved; }, [onSolved]);

  useEffect(() => {
    let active = true;
    // A web component: imported in the browser only, with its own translations.
    void import("altcha/i18n").then(() => { if (active) setLoaded(true); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const element = widget.current;
    if (!loaded || !element) return;
    const verified = (event: Event) => {
      const payload = (event as CustomEvent<{ payload?: string }>).detail?.payload;
      if (payload) solved.current(payload);
    };
    element.addEventListener("verified", verified);
    return () => element.removeEventListener("verified", verified);
  }, [loaded]);

  // A pop-up over the plan page (merlin, 2026-12-07): the check must be the first thing seen.
  return (
    <div className={draftStyles.captchaBackdrop}>
      <section className={draftStyles.captchaDialog} role="dialog" aria-modal="true" aria-labelledby="plan-captcha-title"
        data-tone={failed ? "warn" : undefined}>
        <ShieldCheck aria-hidden="true" size={34} className={draftStyles.captchaIcon} />
        <h2 id="plan-captcha-title" className={draftStyles.captchaTitle}>{text.title}</h2>
        <p className={draftStyles.captchaBody}>{failed ? text.failed : text.body}</p>
        {loaded ? (
          <altcha-widget ref={widget} challenge="/api/captcha/challenge" language={locale === "zh" ? "zh-cn" : "en"}
            auto="off" configuration={JSON.stringify({ hideFooter: true, hideLogo: true })} />
        ) : <div className={draftStyles.captchaPlaceholder} aria-hidden="true" />}
      </section>
    </div>
  );
}

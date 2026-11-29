"use client";

import { MessageCirclePlus } from "lucide-react";

import { useLocale } from "@/components/i18n/locale-context";

import { preferencePromptLead, preferencePrompts } from "./preference-prompts-model";
import styles from "./trip-workspace.module.css";

/** The prompts under Meri's newest plain reply; see preference-prompts-model for why a tap only starts a sentence. */
export function PreferencePromptChips({ onStart }: { readonly onStart: (sentence: string) => void }) {
  const locale = useLocale();
  return (
    <div className={styles.missingFields} data-region="preference-prompts">
      <div className={styles.missingFieldChips}>
        <span>{preferencePromptLead[locale]}</span>
        {preferencePrompts[locale].map(({ label, start }) => (
          <button key={label} type="button" onClick={() => onStart(start)}>
            <MessageCirclePlus aria-hidden="true" size={14} />
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

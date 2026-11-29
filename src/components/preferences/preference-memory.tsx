"use client";

import { Plus, X } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";

import { addPreference, type AddPreferenceOptions, removePreference } from "@/components/trip-plan/plan-preferences-model";
import { useLocale, useMessages } from "@/components/i18n/locale-context";
import { maxPreferenceQuoteLength, type PlanPreference } from "@/domain/plan/trip-preference";

import { openSuggestions } from "./preference-suggestions";
import styles from "./preference-memory.module.css";

const copy = {
  zh: {
    saving: "保存中…",
    failed: "没能保存，请再试一次。",
    inputLabel: "想让 Meri 记住的事",
    remember: "记下",
    suggestionsLead: "也可以点一下添加：",
    add: (text: string) => `添加「${text}」`,
  },
  en: {
    saving: "Saving…",
    failed: "Couldn’t save that. Try again.",
    inputLabel: "Something for Meri to remember",
    remember: "Remember",
    suggestionsLead: "Or tap to add:",
    add: (text: string) => `Add “${text}”`,
  },
} as const;

/** Added on the plan page or in the Workspace, rather than taken from the conversation. */
export const addedByHand = ({ source }: PlanPreference) => source === "plan_page" || source === "workspace";

/**
 * What Meri remembers for a trip, shared by the Workspace and the plan page (U1). Remembered
 * preferences are solid chips that can be removed; below them the traveller writes their own words;
 * below that, common ones are offered dashed with a plus, apart from the remembered, and only a tap
 * saves one. The parent holds the list, so the chat can see whether any is remembered.
 */
export function PreferenceMemory({ tripId, source, headingId, preferences, onPreferencesChange, empty, notes }: {
  readonly tripId: string;
  readonly source: NonNullable<AddPreferenceOptions["source"]>;
  readonly headingId: string;
  readonly preferences: readonly PlanPreference[];
  readonly onPreferencesChange: (update: (current: readonly PlanPreference[]) => readonly PlanPreference[]) => void;
  /** Said when nothing is remembered yet. */
  readonly empty: ReactNode;
  /** Said under the chips, such as the plan page's "new ones wait for the next change". */
  readonly notes?: ReactNode;
}) {
  const locale = useLocale();
  const words = useMessages();
  const text = copy[locale];
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState<"idle" | "saving" | "failed">("idle");
  const suggestions = openSuggestions(preferences, locale);

  async function add(value: string, options: AddPreferenceOptions) {
    if (status === "saving") return;
    setStatus("saving");
    try {
      const added = await addPreference(tripId, value, { ...options, source });
      onPreferencesChange((current) => (current.some(({ id }) => id === added.id) ? current : [...current, added]));
      setStatus("idle");
      return true;
    } catch {
      setStatus("failed");
      return false;
    }
  }

  async function remove(id: string) {
    let before: readonly PlanPreference[] = [];
    onPreferencesChange((current) => {
      before = current;
      return current.filter((preference) => preference.id !== id);
    });
    try {
      await removePreference(tripId, id);
    } catch {
      onPreferencesChange(() => before);
      setStatus("failed");
    }
  }

  return (
    <section className={styles.memories} aria-labelledby={headingId}>
      <div className={styles.header}>
        <h2 id={headingId}>{words.plan.memoriesTitle}</h2>
      </div>

      {preferences.length === 0 ? (
        <p className={styles.hint}>{empty}</p>
      ) : (
        <ul className={styles.chips}>
          {preferences.map((preference) => (
            <li key={preference.id} data-added={addedByHand(preference)}
              title={addedByHand(preference) ? words.plan.addedByYou : words.plan.youSaid(preference.quote)}>
              {preference.label}
              <button type="button" aria-label={words.plan.forget(preference.label)} onClick={() => void remove(preference.id)}>
                <X aria-hidden="true" size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {status === "failed" ? <p className={styles.note} role="alert">{text.failed}</p> : null}
      {notes}

      <form className={styles.inputRow} onSubmit={(event: FormEvent) => {
        event.preventDefault();
        const value = draft.trim();
        if (!value) return;
        void add(value, {}).then((saved) => { if (saved) setDraft(""); });
      }}>
        <input aria-label={text.inputLabel} value={draft} maxLength={maxPreferenceQuoteLength}
          placeholder={words.plan.preferencePlaceholder} onChange={(event) => setDraft(event.target.value)} />
        <button type="submit" disabled={!draft.trim() || status === "saving"}>{status === "saving" ? text.saving : text.remember}</button>
      </form>

      {suggestions.length > 0 ? (
        <div className={styles.suggestions}>
          <span>{text.suggestionsLead}</span>
          {suggestions.map((suggestion) => (
            <button key={suggestion.text} type="button" aria-label={text.add(suggestion.text)} disabled={status === "saving"}
              onClick={() => void add(suggestion.text, { kind: suggestion.kind, ...(suggestion.pace ? { pace: suggestion.pace } : {}) })}>
              <Plus aria-hidden="true" size={12} />{suggestion.text}
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

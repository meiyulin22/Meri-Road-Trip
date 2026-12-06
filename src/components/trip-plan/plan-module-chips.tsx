"use client";

import { ChevronDown } from "lucide-react";
import Image from "next/image";
import { type ReactNode, useState } from "react";

import styles from "./plan-module-chips.module.css";

/** A photo on a block's preview card, with its author where the licence asks for one. */
export type PlanModuleImage = { readonly url: string; readonly credit: string | null };

/** One block of a city (2026-11-27 re-layout): a card with a one-line summary that opens its content. */
export type PlanModule = {
  readonly key: string;
  readonly icon: ReactNode;
  readonly label: string;
  readonly summary: string;
  /**
   * What the card shows of its content before it is opened (2026-12-06, merlin: the chips were too easy
   * to miss): a photo where the block has one, and a line or two to make the reader curious.
   */
  readonly preview: { readonly image: PlanModuleImage | null; readonly teaser: string };
  readonly content: ReactNode;
};

/**
 * A city's blocks as a row of preview cards, scrolling sideways where they do not fit; all closed at
 * first so the days follow the city heading at once; one opens at a time, its content below the row.
 */
export function PlanModuleChips({ modules, label, id, openKey: controlledKey, onOpenKeyChange, openLabel, closeLabel }: {
  readonly modules: readonly PlanModule[];
  readonly label: string;
  /** The word on a closed card's button, and on an open one's. */
  readonly openLabel: string;
  readonly closeLabel: string;
  /** For a link elsewhere on the page to scroll to this row (a day's 「今晚住」). */
  readonly id?: string;
  /** Given with onOpenKeyChange, the page decides which block is open; otherwise the row does. */
  readonly openKey?: string | null;
  readonly onOpenKeyChange?: (key: string | null) => void;
}) {
  const [ownKey, setOwnKey] = useState<string | null>(null);
  const controlled = onOpenKeyChange !== undefined;
  const openKey = controlled ? controlledKey ?? null : ownKey;
  const setOpenKey = controlled ? onOpenKeyChange : setOwnKey;
  if (modules.length === 0) return null;
  const opened = modules.find(({ key }) => key === openKey) ?? null;
  return (
    <div className={styles.modules} id={id}>
      <div className={styles.cards} role="group" aria-label={label}>
        {modules.map((module) => {
          const open = openKey === module.key;
          return (
            <button key={module.key} type="button" className={styles.card} data-module={module.key} aria-expanded={open}
              onClick={() => setOpenKey(open ? null : module.key)}>
              <span className={styles.media}>
                {module.preview.image ? (
                  <>
                    <Image src={module.preview.image.url} alt="" fill sizes="240px" />
                    {module.preview.image.credit ? <span className={styles.credit}>{module.preview.image.credit}</span> : null}
                  </>
                ) : <span className={styles.mediaIcon} aria-hidden="true">{module.icon}</span>}
              </span>
              <span className={styles.body}>
                <span className={styles.title}>
                  <span className={styles.icon} aria-hidden="true">{module.icon}</span>
                  <span className={styles.label}>{module.label}</span>
                </span>
                <span className={styles.summary}>{module.summary}</span>
                {module.preview.teaser ? <span className={styles.teaser}>{module.preview.teaser}</span> : null}
                <span className={styles.more}>
                  {open ? closeLabel : openLabel}
                  <ChevronDown aria-hidden="true" size={13} className={styles.chevron} />
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {opened ? <div className={styles.content}>{opened.content}</div> : null}
    </div>
  );
}

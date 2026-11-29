"use client";

import { ArrowLeft, ArrowRight } from "lucide-react";
import { motion, useMotionValue, useReducedMotion, useSpring } from "motion/react";
import Image from "next/image";
import Link from "next/link";
import { useRef, useState, type MouseEvent, type PointerEvent } from "react";

import { useMessages } from "@/components/i18n/locale-context";
import type { Messages } from "@/components/i18n/messages";
import type { SampleTripCard } from "@/capabilities/samples/sample-trips";
import type { PlaceImage } from "@/domain/location/place-image";
import type { JourneySummary } from "@/platform/persistence/journey-summary-repository";

import {
  journeyCardTitle,
  recentJourneyIndexAfterStep,
  shouldOpenJourneyCard,
  visibleRecentJourneys,
} from "./recent-journeys-model";
import { RecentJourneyActions } from "./recent-journey-actions";
import styles from "./recent-journeys.module.css";

type RecentJourneysProps = {
  journeys: readonly JourneySummary[];
  /** Cover photos by Journey ID; a Journey without one keeps the illustration. */
  covers?: Readonly<Record<string, PlaceImage>>;
  /** The sample trips (C1): read-only plans every visitor can open. */
  samples?: readonly SampleTripCard[];
};

/** One card: the visitor's own Journey, or a sample trip that opens read-only and cannot be deleted. */
type HomeCard = { readonly journey: JourneySummary; readonly cover?: PlaceImage; readonly sampleSlug: string | null };
type Tab = "mine" | "samples";

/**
 * Below the composer: the visitor's own Journeys, and the sample trips (C1, 2026-11-29). With both,
 * two tabs, the visitor's own first; with only samples, they alone under their own heading.
 */
export function RecentJourneys({ journeys, covers = {}, samples = [] }: RecentJourneysProps) {
  const text = useMessages().recentJourneys;
  const [deletedIds, setDeletedIds] = useState<readonly string[]>([]);
  const [chosen, setChosen] = useState<Tab>("mine");
  const visibleJourneys = visibleRecentJourneys(journeys, deletedIds);

  if (visibleJourneys.length === 0 && samples.length === 0) {
    return null;
  }

  function handleDeleted(tripId: string) {
    setDeletedIds((current) => [...current, tripId]);
  }

  const tab: Tab = visibleJourneys.length === 0 ? "samples" : samples.length === 0 ? "mine" : chosen;
  const cards: HomeCard[] = tab === "mine"
    ? visibleJourneys.map((journey) => ({ journey, cover: covers[journey.id], sampleSlug: null }))
    : samples.map(({ slug, cover, ...journey }) => ({ journey, cover: cover ?? undefined, sampleSlug: slug }));
  const showTabs = visibleJourneys.length > 0 && samples.length > 0;

  return (
    <section aria-labelledby={showTabs ? undefined : "recent-journeys-title"} aria-label={showTabs ? text.tabs : undefined}
      className={styles.section} data-region="recent-journeys">
      <div className={styles.headingRow}>
        {showTabs ? (
          <div className={styles.tabs} role="tablist" aria-label={text.tabs}>
            {(["mine", "samples"] as const).map((item) => (
              <button key={item} type="button" role="tab" id={`home-tab-${item}`} aria-selected={tab === item}
                aria-controls="home-journey-cards" className={styles.tab} onClick={() => setChosen(item)}>
                {item === "mine" ? text.title : text.samplesTitle}
              </button>
            ))}
          </div>
        ) : (
          <h2 id="recent-journeys-title">{tab === "mine" ? text.title : text.samplesTitle}</h2>
        )}
      </div>
      <div id="home-journey-cards" role={showTabs ? "tabpanel" : undefined} aria-labelledby={showTabs ? `home-tab-${tab}` : undefined}>
        {cards.length === 1 ? (
          <div className={styles.single}>
            <JourneyCard card={cards[0]} isActive onDeleted={handleDeleted} />
          </div>
        ) : (
          <JourneyCarousel key={tab} cards={cards} onDeleted={handleDeleted} />
        )}
      </div>
    </section>
  );
}

function JourneyCarousel({
  cards,
  onDeleted,
}: { readonly cards: readonly HomeCard[]; readonly onDeleted: (tripId: string) => void }) {
  const journeys = cards.map(({ journey }) => journey);
  const text = useMessages().recentJourneys;
  const [selectedId, setSelectedId] = useState(journeys[0].id);
  const selectedIndex = Math.max(0, journeys.findIndex((journey) => journey.id === selectedId));
  const pointerStart = useRef<{ x: number; y: number } | null>(null);
  const gestureWasDragged = useRef(false);

  function selectStep(step: -1 | 1) {
    setSelectedId(journeys[recentJourneyIndexAfterStep(journeys.length, selectedIndex, step)].id);
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    pointerStart.current = null;
    gestureWasDragged.current = false;
    if (event.button !== 0 || (event.target as HTMLElement).closest("button, [role='dialog']")) return;
    pointerStart.current = { x: event.clientX, y: event.clientY };
  }

  function handlePointerUp(event: PointerEvent<HTMLDivElement>) {
    const start = pointerStart.current;
    pointerStart.current = null;
    if (!start || !gestureWasDragged.current) return;
    const distance = event.clientX - start.x;
    if (Math.abs(distance) >= 40) selectStep(distance < 0 ? 1 : -1);
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    const start = pointerStart.current;
    if (start && Math.abs(event.clientX - start.x) > 8 &&
      Math.abs(event.clientX - start.x) > Math.abs(event.clientY - start.y)) {
      gestureWasDragged.current = true;
    }
  }

  function suppressDragClick(event: MouseEvent<HTMLDivElement>) {
    if (event.detail > 0 && gestureWasDragged.current) {
      event.preventDefault();
      event.stopPropagation();
      gestureWasDragged.current = false;
    }
  }

  return (
    <>
      <div className={styles.carouselRow}>
        <div
          aria-label={text.choose}
          aria-roledescription="carousel"
          className={styles.viewport}
          role="group"
          onClickCapture={suppressDragClick}
          onPointerDownCapture={handlePointerDown}
          onPointerMoveCapture={handlePointerMove}
          onPointerUpCapture={handlePointerUp}
          onPointerCancel={() => { pointerStart.current = null; }}
          onPointerLeave={() => { pointerStart.current = null; }}
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            selectStep(event.key === "ArrowLeft" ? -1 : 1);
          }}
          tabIndex={0}
        >
          {/* Adapted from Aceternity's Carousel: centered translated track and perspective slides. */}
          <ul className={styles.track} style={{
            transform: `translateX(calc(50% - var(--slide-width) / 2 - ${selectedIndex} * (var(--slide-width) + 1rem)))`,
          }}>
            {cards.map((card, index) => (
              <li className={styles.slide} data-active={index === selectedIndex} key={card.journey.id}>
                <JourneyCard
                  card={card}
                  isActive={index === selectedIndex}
                  onDeleted={onDeleted}
                  onClick={(event) => {
                    if (!shouldOpenJourneyCard(selectedIndex, index, gestureWasDragged.current)) {
                      event.preventDefault();
                      setSelectedId(card.journey.id);
                    }
                  }}
                />
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className={styles.controls}>
        <button
          aria-label={text.previous}
          className={styles.arrow}
          onClick={() => selectStep(-1)}
          type="button"
        >
          <ArrowLeft aria-hidden="true" size={20} strokeWidth={1.8} />
        </button>
        <JourneyPagination
          count={journeys.length}
          onSelect={(index) => setSelectedId(journeys[index].id)}
          selectedIndex={selectedIndex}
        />
        <button
          aria-label={text.next}
          className={styles.arrow}
          onClick={() => selectStep(1)}
          type="button"
        >
          <ArrowRight aria-hidden="true" size={20} strokeWidth={1.8} />
        </button>
      </div>
    </>
  );
}

function JourneyCard({
  card,
  isActive,
  onClick,
  onDeleted,
}: {
  card: HomeCard;
  isActive: boolean;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  onDeleted: (tripId: string) => void;
}) {
  const { journey, cover, sampleSlug } = card;
  const text = useMessages().recentJourneys;
  const title = journeyCardTitle(journey);
  const reduceMotion = useReducedMotion();
  const pointerX = useMotionValue(0);
  const pointerY = useMotionValue(0);
  const x = useSpring(pointerX, { stiffness: 180, damping: 25 });
  const y = useSpring(pointerY, { stiffness: 180, damping: 25 });

  function resetParallax() {
    pointerX.set(0);
    pointerY.set(0);
  }

  return (
    <div className={styles.cardShell} data-active={isActive}
      onPointerMove={(event) => {
        if (!isActive || reduceMotion || event.pointerType !== "mouse" || event.buttons !== 0) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        pointerX.set((event.clientX - bounds.left - bounds.width / 2) / 30);
        pointerY.set((event.clientY - bounds.top - bounds.height / 2) / 30);
      }}
      onPointerLeave={resetParallax}
      onPointerDown={resetParallax}
    >
      <Link
        aria-label={isActive ? text.open(journey.name) : text.select(journey.name)}
        className={styles.card}
        href={sampleSlug ? `/samples/${encodeURIComponent(sampleSlug)}` : `/trips/${encodeURIComponent(journey.id)}`}
        draggable={false}
        onClick={onClick}
        tabIndex={isActive ? 0 : -1}
      >
        <motion.div aria-hidden="true" className={styles.cover}
          style={{ x: isActive && !reduceMotion ? x : 0, y: isActive && !reduceMotion ? y : 0 }}>
          {/* The Journey's first place, as its Workspace title shows it; without one, the illustration stays. */}
          {cover ? <Image alt="" className={styles.coverPhoto} fill key={cover.url} sizes="(max-width: 600px) 80vw, 15rem" src={cover.url} /> : null}
        </motion.div>
        <div className={styles.cardDetails}>
          {sampleSlug ? <span className={styles.sampleBadge}>{text.sampleBadge}</span> : null}
          <span className={styles.destination}>{title ?? text.destinationNotSet}</span>
          <span className={styles.name}>{journey.name}</span>
          <span className={styles.dates}>{formatDateRange(journey, text)}</span>
          <span className={styles.openLabel}>{sampleSlug ? text.sampleOpen : text.continueJourney}<ArrowRight aria-hidden="true" size={16} /></span>
        </div>
      </Link>
      {isActive && !sampleSlug ? <RecentJourneyActions name={journey.name} onDeleted={onDeleted} tripId={journey.id} /> : null}
    </div>
  );
}

function JourneyPagination({
  count,
  onSelect,
  selectedIndex,
}: {
  count: number;
  onSelect: (index: number) => void;
  selectedIndex: number;
}) {
  const text = useMessages().recentJourneys;
  return (
    <div aria-label={text.choose} className={styles.pagination} role="group">
      {Array.from({ length: count }, (_, index) => (
        <button
          aria-label={text.goTo(index + 1, count)}
          aria-current={index === selectedIndex ? "true" : undefined}
          className={styles.pageButton}
          key={index}
          onClick={() => onSelect(index)}
          type="button"
        >
          <span className={styles.pageMark} />
        </button>
      ))}
    </div>
  );
}

function formatDateRange(journey: JourneySummary, text: Messages["recentJourneys"]): string {
  if (journey.startDate && journey.endDate) {
    return journey.startDate === journey.endDate
      ? journey.startDate
      : `${journey.startDate} — ${journey.endDate}`;
  }
  if (journey.startDate) return text.from(journey.startDate);
  if (journey.endDate) return text.until(journey.endDate);
  return text.flexibleDates;
}

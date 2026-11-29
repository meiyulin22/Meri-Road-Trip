/**
 * Prompts for what Meri could know about the traveller (U1). A tap only starts their sentence in the
 * box ("我有忌口：") for them to finish and send: a preference must be the traveller's own words, so
 * Meri never sends one for them, and nothing is saved until they do.
 */
export const preferencePrompts = {
  zh: [
    { label: "有忌口", start: "我有忌口：" },
    { label: "同行有老人或小孩", start: "同行的有：" },
    { label: "节奏想轻松", start: "节奏上我想：" },
    { label: "最想看什么", start: "我最想看：" },
  ],
  en: [
    { label: "Food I don't eat", start: "I don't eat " },
    { label: "Older parents or kids along", start: "Travelling with " },
    { label: "A relaxed pace", start: "For the pace, I'd like " },
    { label: "What I most want to see", start: "Most of all I want to see " },
  ],
} as const;

export const preferencePromptLead = { zh: "也可以说说你自己：", en: "Or tell Meri about you:" } as const;

/**
 * Whether the traveller already answered one: a sentence they sent starts as a prompt does. The chat
 * saves it as a preference only at Generate plan, so without this the prompts would come back after
 * every reply.
 */
export function usedPreferencePrompt(sentTexts: readonly string[]): boolean {
  const starts = [...preferencePrompts.zh, ...preferencePrompts.en].map(({ start }) => start.trim());
  return sentTexts.some((sent) => starts.some((start) => sent.trim().startsWith(start)));
}

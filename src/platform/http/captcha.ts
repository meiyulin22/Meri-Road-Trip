import { CappedMap, createChallenge, randomInt } from "altcha-lib";
import { deriveKey } from "altcha-lib/algorithms/pbkdf2";
import { deriveHmacKeySecret, verify } from "altcha-lib/frameworks/shared";

/**
 * The self-hosted ALTCHA captcha on Generate plan (agreed 2026-12-07): an address's first new run of a
 * Beijing day needs none, the next ones need a solved challenge. ALTCHA is proof of work: the browser
 * spends about a second hashing, nothing is sent to a third party, and the server checks the answer
 * with its own secret, ALTCHA_HMAC_KEY. Without the secret the captcha is off.
 */
export type Captcha = {
  /** A new challenge for the widget to solve. */
  readonly challenge: () => Promise<unknown>;
  /** Whether a solved payload is genuine, unexpired and not used before; a payload passes once. */
  readonly verify: (payload: string) => Promise<boolean>;
};

/** A challenge stays solvable this long: the widget fetches a fresh one when it expires. */
const challengeLifetimeMs = 10 * 60 * 1_000;

export function createCaptcha(secret: string, now: () => number = Date.now): Captcha {
  // Used payloads, remembered past their expiry; the oldest drop out first.
  const used = new CappedMap<string, boolean>({ maxSize: 10_000 });
  const keySecret = deriveHmacKeySecret(secret);
  return {
    async challenge() {
      return createChallenge({
        algorithm: "PBKDF2/SHA-256",
        // ALTCHA's sample is 5,000 to 10,000 tries; half that keeps a phone's wait near a second or two.
        cost: 5_000,
        counter: randomInt(5_000, 2_000),
        deriveKey,
        hmacSignatureSecret: secret,
        hmacKeySignatureSecret: await keySecret,
        expiresAt: new Date(now() + challengeLifetimeMs),
      });
    },
    async verify(payload) {
      const result = await verify(payload, deriveKey, secret, await keySecret, used);
      return result.error === null;
    },
  };
}

const globals = globalThis as typeof globalThis & { meriCaptcha?: Captcha | null };

/** The site's captcha, or null when ALTCHA_HMAC_KEY is unset. Kept across hot reloads with its used payloads. */
export function siteCaptcha(env: NodeJS.ProcessEnv = process.env): Captcha | null {
  if (globals.meriCaptcha !== undefined) return globals.meriCaptcha;
  const secret = env.ALTCHA_HMAC_KEY?.trim();
  globals.meriCaptcha = secret ? createCaptcha(secret) : null;
  return globals.meriCaptcha;
}

/** The header the plan page sends a solved payload in, beside the handoff it posts. */
export const captchaHeader = "x-meri-captcha";

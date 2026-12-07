import { siteCaptcha } from "@/platform/http/captcha";
import { clientAddress } from "@/platform/http/client-address";
import { createRateLimiter } from "@/platform/http/rate-limiter";
import { tooManyRequests } from "@/platform/http/visitor-limits";

// Each challenge costs the server one key derivation: 60 an address an hour is plenty for a person.
const globals = globalThis as typeof globalThis & { meriCaptchaChallenges?: ReturnType<typeof createRateLimiter> };
const challenges = (globals.meriCaptchaChallenges ??= createRateLimiter({ limit: 60, windowMs: 60 * 60 * 1_000 }));

/** A new ALTCHA challenge for the Generate plan captcha; 404 while the captcha is off. */
export async function GET(request: Request): Promise<Response> {
  const captcha = siteCaptcha();
  if (!captcha) return Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });
  if (!challenges.allow(clientAddress(request))) return tooManyRequests();
  return Response.json(await captcha.challenge(), { headers: { "Cache-Control": "no-store" } });
}

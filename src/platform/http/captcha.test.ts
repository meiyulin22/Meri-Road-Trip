import assert from "node:assert/strict";
import test from "node:test";

import { solveChallenge, type Challenge } from "altcha-lib";
import { deriveKey } from "altcha-lib/algorithms/pbkdf2";

import { createCaptcha } from "./captcha";

async function solved(challenge: Challenge): Promise<string> {
  const solution = await solveChallenge({ challenge, deriveKey });
  assert.ok(solution);
  return btoa(JSON.stringify({ challenge, solution }));
}

test("a solved challenge passes once, and only with the secret that signed it", async () => {
  const captcha = createCaptcha("test-secret");
  const challenge = (await captcha.challenge()) as Challenge;
  const payload = await solved(challenge);
  assert.equal(await createCaptcha("other-secret").verify(payload), false);
  assert.equal(await captcha.verify(payload), true);
  // The same payload again: refused.
  assert.equal(await captcha.verify(payload), false);
  assert.equal(await captcha.verify("not a payload"), false);
});

test("an expired challenge does not pass", async () => {
  const captcha = createCaptcha("test-secret", () => Date.now() - 11 * 60 * 1_000);
  const payload = await solved((await captcha.challenge()) as Challenge);
  assert.equal(await captcha.verify(payload), false);
});

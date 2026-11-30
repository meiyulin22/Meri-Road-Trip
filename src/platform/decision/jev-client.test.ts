import assert from "node:assert/strict";
import test from "node:test";

import type { DecisionQuestion } from "@/domain/decision/typed-decision";
import { createDailyBudget } from "@/platform/http/daily-budget";

import { createJevClient } from "./jev-client";

const questions: Record<string, DecisionQuestion> = {
  pick: { type: "choice", instructions: "选一个", criteria: { a: { mode: "火车" }, b: { mode: "飞机" } } },
  ask: { type: "noul", instructions: "要问吗？" },
};

const answered = {
  model: "bocha-jev-v1",
  answers: {
    pick: { type: "choice", choice: "b", probabilities: { a: 0.1, b: 0.9 }, confidence: 0.9 },
    ask: { type: "noul", noul: 0.2 },
  },
  usage: { input_tokens: 321, output_tokens: 0 },
};

function client(respond: (url: string, init: RequestInit) => Response | Promise<Response>, budget: null | ReturnType<typeof createDailyBudget> = null) {
  const sent: { url: string; init: RequestInit }[] = [];
  const jev = createJevClient({
    provider: "bocha-jev", baseUrl: "https://jev.test/", apiKey: "sk-test", model: "bocha-jev-v1", budget,
    fetcher: async (url, init) => {
      sent.push({ url: String(url), init: init ?? {} });
      return respond(String(url), init ?? {});
    },
  });
  return { jev, sent };
}

test("one POST to /v1/systemone with the key in the header; answers and tokens come back", async () => {
  const { jev, sent } = client(() => Response.json(answered));
  const result = await jev.decide({ preferences: ["想白天到"] }, questions);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.inputTokens, 321);
  assert.deepEqual(result.answers.get("pick"), answered.answers.pick);
  assert.deepEqual(result.answers.get("ask"), { type: "noul", noul: 0.2 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, "https://jev.test/v1/systemone");
  assert.equal((sent[0].init.headers as Record<string, string>).Authorization, "Bearer sk-test");
  assert.deepEqual(JSON.parse(String(sent[0].init.body)), { model: "bocha-jev-v1", state: { preferences: ["想白天到"] }, questions });
});

test("an answer that names no candidate, misses a question or has the wrong type is invalid", async () => {
  const unknownChoice = { ...answered, answers: { ...answered.answers, pick: { ...answered.answers.pick, choice: "c" } } };
  const missing = { ...answered, answers: { pick: answered.answers.pick } };
  const wrongType = { ...answered, answers: { ...answered.answers, ask: answered.answers.pick } };
  for (const body of [unknownChoice, missing, wrongType, { nothing: true }]) {
    const { jev } = client(() => Response.json(body));
    assert.deepEqual(await jev.decide({}, questions), { ok: false, reason: "invalid_response" });
  }
  const { jev } = client(() => new Response("not json", { status: 200 }));
  assert.deepEqual(await jev.decide({}, questions), { ok: false, reason: "invalid_response" });
});

test("a refusal is not retried: rate limits and busy answers say so, others are HTTP errors", async () => {
  for (const status of [429, 503, 529]) {
    const { jev, sent } = client(() => new Response("busy", { status }));
    assert.deepEqual(await jev.decide({}, questions), { ok: false, reason: "rate_limited", status });
    assert.equal(sent.length, 1);
  }
  const { jev } = client(() => new Response(JSON.stringify({ detail: "invalid API key" }), { status: 401 }));
  assert.deepEqual(await jev.decide({}, questions), { ok: false, reason: "http_error", status: 401 });
});

test("a timeout and a network failure are told apart", async () => {
  const slow = createJevClient({
    provider: "bocha-jev", baseUrl: "https://jev.test", apiKey: "k", model: "m", budget: null, timeoutMs: 10,
    fetcher: (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    }),
  });
  assert.deepEqual(await slow.decide({}, questions), { ok: false, reason: "timeout" });
  const { jev } = client(() => { throw new TypeError("fetch failed"); });
  assert.deepEqual(await jev.decide({}, questions), { ok: false, reason: "network_error" });
});

test("past the daily limit nothing is sent", async () => {
  const budget = createDailyBudget({ intervalMs: 0, dailyUnits: 1, pauseMs: 0 }, {
    file: null, gate: { run: (task) => task(), pause: () => {} }, label: { provider: "Jev", units: (count) => `${count}` },
  });
  const { jev, sent } = client(() => Response.json(answered), budget);
  assert.equal((await jev.decide({}, questions)).ok, true);
  assert.deepEqual(await jev.decide({}, questions), { ok: false, reason: "daily_limit" });
  assert.equal(sent.length, 1);
});

test("a score answer must stay within its question's levels", async () => {
  const scoreQuestions: Record<string, DecisionQuestion> = { fit: { type: "score", instructions: "多符合？", criteria: ["低", "中", "高"] } };
  const scored = (score: number) => ({ model: "m", answers: { fit: { type: "score", score, probabilities: { "0": 0.1, "1": 0.2, "2": 0.7 }, legend: { "0": "低" }, confidence: 0.7 } } });
  const ok = await client(() => Response.json(scored(1.6))).jev.decide({}, scoreQuestions);
  assert.equal(ok.ok && ok.answers.get("fit")?.type, "score");
  assert.deepEqual(await client(() => Response.json(scored(2.5))).jev.decide({}, scoreQuestions), { ok: false, reason: "invalid_response" });
});

test("a refusal is logged by its field paths and messages, never by the input it echoes", async () => {
  const { refusalDetail } = await import("./jev-client");
  assert.equal(refusalDetail(JSON.stringify({ detail: [{ loc: ["body", "questions", "s3", "instructions"], msg: "too long", input: "私人偏好原话" }] })),
    "body.questions.s3.instructions: too long");
  assert.equal(refusalDetail(JSON.stringify({ message: "questions must be at most 32" })), "questions must be at most 32");
  assert.equal(refusalDetail("<html>bad gateway</html>"), "not JSON, 24 characters");
  assert.equal(refusalDetail(JSON.stringify({ error: { message: "invalid criteria", type: "invalid_request" } })), "invalid criteria");
  assert.equal(refusalDetail(JSON.stringify({ code: 422, data: { field: "私人偏好原话" } })), "keys: code,data");
});

test("a request past Jev's expanded size goes as several, side by side, with answers and tokens joined (2026-11-30)", async () => {
  const levels = ["低", "中", "高"];
  const many = Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`s${index}`,
    { type: "score" as const, instructions: "景".repeat(1_500), criteria: levels }]));
  const { jev, sent } = client((_url, init) => {
    const asked = Object.keys((JSON.parse(String(init.body)) as { questions: Record<string, unknown> }).questions);
    return Response.json({ model: "bocha-jev-v1", answers: Object.fromEntries(asked.map((id) => [id, { type: "score", score: 1, probabilities: { 0: 0.1, 1: 0.8, 2: 0.1 }, confidence: 0.8 }])),
      usage: { input_tokens: 100 } });
  });
  const result = await jev.decide({ preferences: [] }, many);
  assert.ok(sent.length > 1);
  assert.equal(result.ok && result.answers.size, 12);
  assert.equal(result.ok && result.inputTokens, 100 * sent.length);

  const { jev: single, sent: none } = client(() => Response.json(answered));
  assert.deepEqual(await single.decide({}, { big: { type: "noul", instructions: "长".repeat(20_000) } }), { ok: false, reason: "too_large" });
  assert.equal(none.length, 0);
});

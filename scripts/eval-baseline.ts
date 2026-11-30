/**
 * The baseline for the evaluation (E, 2026-11-30): the same trips asked of Kimi in one go, with no
 * tools, the way a traveller would ask a chat model. Code then checks what it can for free: the
 * days add up and every city is in, the spots the traveller named are scheduled, and every train
 * the answer names exists on that day at that time, asked of 12306. Each opening or booking claim
 * it makes comes with no source; Meri's facts each carry a quote or say 待核实.
 *
 *   RAIL_PROVIDER=12306 node --env-file=.env.local --import tsx scripts/eval-baseline.ts 02 04 10
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { generateText, Output } from "ai";
import { z } from "zod";

import { planGenerationDependencies } from "@/agents";
import { shortPlaceName } from "@/domain/location/short-place-name";
import { createDecidingModelFromEnvironment } from "@/platform/llm/moonshot-chat-model";

import { type EvalCase, evalCaseSchema } from "./eval-plan-score";

const answerSchema = z.object({
  days: z.array(z.object({
    day: z.number().int(), date: z.string(), city: z.string(),
    stops: z.array(z.object({ name: z.string(), time: z.string(), openingHours: z.string(), needsBooking: z.boolean() })),
  })),
  trains: z.array(z.object({ from: z.string(), to: z.string(), date: z.string(), trainCode: z.string(), departs: z.string(), arrives: z.string() })),
});

const minutes = (clock: string) => {
  const match = /(\d{1,2}):(\d{2})/u.exec(clock);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

async function kimiFen(): Promise<number> {
  try {
    return (JSON.parse(await readFile(".cache/kimi-spend.json", "utf8")) as { count?: number }).count ?? 0;
  } catch {
    return 0;
  }
}

async function main() {
  const filters = process.argv.slice(2);
  const files = (await readdir("evals/plan/cases")).filter((file) => file.endsWith(".json")).sort();
  const cases: EvalCase[] = (await Promise.all(files.map(async (file) => evalCaseSchema.parse(JSON.parse(await readFile(join("evals/plan/cases", file), "utf8"))))))
    .filter(({ id }) => filters.length === 0 || filters[0] === "--recheck" || filters.some((filter) => id.startsWith(filter)));
  const searchTrains = planGenerationDependencies().transport.searchTrains;
  // --recheck: the saved answers checked again, with no model call.
  const recheck = filters[0] === "--recheck" ? (JSON.parse(await readFile(filters[1], "utf8")) as { caseId: string; answer: z.infer<typeof answerSchema> }[]) : null;
  if (!searchTrains) throw new Error("Set RAIL_PROVIDER=12306 so trains can be checked for free.");
  const reports = [];
  for (const evalCase of cases) {
    const cities = evalCase.areas.flatMap(({ cities: list }) => list.map(({ city }) => city));
    const named = evalCase.areas.flatMap(({ cities: list }) => list.flatMap(({ spots }) => spots));
    const before = await kimiFen();
    const startedAt = performance.now();
    const saved = recheck?.find(({ caseId }) => caseId === evalCase.id)?.answer;
    if (recheck && !saved) continue;
    const { output } = saved ? { output: saved } : await generateText({
      model: createDecidingModelFromEnvironment(),
      maxRetries: 0,
      output: Output.object({ name: "trip_plan", schema: answerSchema }),
      system: "你是旅行规划助手。按用户的要求写一份完整的逐日行程：每天的城市、景点、几点去、开放时间、是否需要预约；城市之间坐哪趟火车（车次、出发和到达时间）。只返回 JSON。",
      prompt: `${evalCase.startDate} 出发，${evalCase.days} 天，去 ${cities.join("、")}${named.length ? `，一定要去 ${named.join("、")}` : ""}。`
        + `偏好：${evalCase.preferences.map(({ quote }) => quote).join("；") || "无"}。`,
    });
    const seconds = Math.round((performance.now() - startedAt) / 1000);
    // Days: the count, and every city in.
    const dayProblems = [
      ...(output.days.length !== evalCase.days ? [`${output.days.length} 天，应为 ${evalCase.days} 天`] : []),
      ...cities.filter((city) => !output.days.some((day) => shortPlaceName(day.city).includes(shortPlaceName(city)) || day.city.includes(shortPlaceName(city))))
        .map((city) => `没有安排 ${city}`),
    ];
    const scheduled = output.days.flatMap(({ stops }) => stops.map(({ name }) => name));
    const missingNamed = named.filter((spot) => !scheduled.some((name) => name.includes(spot)));
    // Trains: each one asked of 12306 on its day, all day.
    const trains = [];
    // Kimi writes stations (丽江站, 西安北站) and notes after the code (C373（参考车次…）): the bare code, and the
    // trip's own city for each end, as Meri itself asks 12306.
    const cityOf = (station: string) => {
      const city = [...cities, "香格里拉市"].find((name) => station.includes(shortPlaceName(name)));
      return city ? shortPlaceName(city) : station.replace(/(?:东|西|南|北)?站$/u, "");
    };
    for (const train of output.trains) {
      const code = /[GDCZTKYSL]\d{1,4}/u.exec(train.trainCode)?.[0] ?? train.trainCode;
      const answer = await searchTrains({ fromCity: cityOf(train.from), toCity: cityOf(train.to), date: train.date, earliestHour: 0, latestHour: 24 });
      const found = answer.status === "found" ? answer.trains.options.find((option) => option.code === code) : undefined;
      const said = minutes(train.departs);
      const verdict = answer.status !== "found" && answer.status !== "none" ? `没查成（${answer.status}）`
        : !found ? "这天没有这趟车"
          : said !== null && Math.abs((minutes(found.departs) ?? 0) - said) > 15 ? `时刻不对（实际 ${found.departs} 出发）` : "对";
      trains.push({ ...train, trainCode: code, verdict });
    }
    const facts = output.days.reduce((sum, { stops }) => sum + stops.length * 2, 0);
    const report = {
      caseId: evalCase.id, seconds, kimiFen: Math.round((await kimiFen()) - before),
      days: output.days.length, stops: scheduled.length, dayProblems, missingNamed, trains,
      unsourcedFacts: facts,
    };
    reports.push({ ...report, answer: output });
    process.stderr.write(`${evalCase.id} | ${seconds}s | kimi ¥${(report.kimiFen / 100).toFixed(2)} | days ${report.days} ${dayProblems.join("；") || "ok"}`
      + ` | named missing ${missingNamed.join("、") || "-"} | trains ${trains.map(({ trainCode, verdict }) => `${trainCode}:${verdict}`).join("、") || "none"}`
      + ` | facts without source ${facts}\n`);
  }
  await mkdir("evals/plan/results", { recursive: true });
  const file = `evals/plan/results/${new Date().toISOString().slice(0, 10)}-baseline.json`;
  await writeFile(file, `${JSON.stringify(reports, null, 2)}\n`);
  process.stderr.write(`Saved ${file}\n`);
}

void main().catch((error: unknown) => {
  process.stderr.write(`Baseline failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}).finally(() => process.exit());

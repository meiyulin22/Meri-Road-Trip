import assert from "node:assert/strict";
import test from "node:test";

import { type DecisionQuestion, expandedSize, splitBySize } from "./typed-decision";

const levels = ["完全不符合", "不太符合", "一般", "比较符合", "非常符合"];
const score = (note: string): DecisionQuestion => ({ type: "score", instructions: note, criteria: levels });

test("a question's expanded size counts the context, the question and its options once per option", () => {
  const question = score("一处湖边古镇。");
  assert.equal(expandedSize(10, question), 5 * (10 + 7 + JSON.stringify(levels).length));
  assert.equal(expandedSize(10, { type: "noul", instructions: "冲突吗？" }), 2 * (10 + 4));
  const hotels = Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`h${index}`, { name: `酒店${index}`, tags: ["近地铁"] }]));
  // Twenty hotels each expanded with the whole list: why a stay went past Jev's limit (2026-11-30).
  assert.ok(expandedSize(200, { type: "choice", instructions: "挑一家", criteria: hotels }) > 20 * 600);
});

test("questions are grouped under the limit in order; a request that fits stays one group", () => {
  const short = Object.fromEntries(Array.from({ length: 32 }, (_, index) => [`s${index + 1}`, score(`景点${index + 1}：一处湖边古镇。`)]));
  // 32 short scores passed Jev live: one group.
  assert.equal(splitBySize({ preferences: ["喜欢拍照"] }, short)?.length, 1);
  const long = Object.fromEntries(Array.from({ length: 32 }, (_, index) => [`s${index + 1}`, score(`景点${index + 1}：${"湖光山色，古镇老街，适合拍照。".repeat(10)}`)]));
  const groups = splitBySize({ preferences: ["喜欢拍照"] }, long);
  assert.ok(groups && groups.length > 1);
  assert.deepEqual(groups?.flatMap((group) => Object.keys(group)), Object.keys(long));
  // One question alone past the limit cannot be split.
  assert.equal(splitBySize({}, { big: score("长".repeat(10_000)) }), null);
});

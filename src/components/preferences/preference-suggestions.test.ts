import assert from "node:assert/strict";
import test from "node:test";

import { openSuggestions, preferenceSuggestions } from "./preference-suggestions";

test("every suggestion knows its kind; the pace one says relaxed", () => {
  assert.ok(preferenceSuggestions.every(({ kind }) => kind.length > 0));
  assert.deepEqual(preferenceSuggestions.filter(({ kind }) => kind === "pace").map(({ pace }) => pace), ["relaxed"]);
  assert.deepEqual(preferenceSuggestions.filter(({ kind }) => kind === "diet").map(({ zh }) => zh), ["吃素", "不吃辣", "不吃牛肉", "不吃海鲜"]);
});

test("what is already remembered is not offered again, in either locale's words", () => {
  const offered = openSuggestions([{ quote: "不吃辣" }, { quote: " 带 老人" }], "zh").map(({ text }) => text);
  assert.ok(!offered.includes("不吃辣") && !offered.includes("带老人"));
  assert.ok(offered.includes("不吃牛肉"));
  assert.equal(openSuggestions([], "en")[0].text, "Travelling with older parents");
});

import assert from "node:assert/strict";
import { test } from "node:test";

import { createAssetUrl } from "./asset-url";

test("without a CDN origin the path stays on this site", () => {
  assert.equal(createAssetUrl("", "")("/companion/red-panda/look.webp"), "/companion/red-panda/look.webp");
});

test("a CDN origin and version prefix the path and add ?v=", () => {
  const url = createAssetUrl("https://static.example.com/", "abc1234");
  assert.equal(url("/brand/logo.webp"), "https://static.example.com/brand/logo.webp?v=abc1234");
});

test("a version alone still busts caches on this site", () => {
  assert.equal(createAssetUrl("", "abc1234")("/brand/logo.webp"), "/brand/logo.webp?v=abc1234");
});

test("paths that are not root-relative are refused", () => {
  const url = createAssetUrl("https://static.example.com", "");
  assert.throws(() => url("brand/logo.webp"));
  assert.throws(() => url("//evil.example/logo.webp"));
  assert.throws(() => url("https://evil.example/logo.webp"));
});

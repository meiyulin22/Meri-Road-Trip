import assert from "node:assert/strict";
import test from "node:test";

import { bundleProblems, mediaFilesOf, sampleBundleSchema } from "./samples-bundle";

const trip = "3d17d2c7-fd9b-4748-b751-3a76a9a920be";
const run = "6c0f0c1e-2c51-4f0b-9a0e-3d7f2d1c9b11";
const bundle = sampleBundleSchema.parse({
  format: 1,
  sample: { slug: "yunnan-three-cities", position: 1 },
  trip: { id: trip, ownerGuestId: run, status: "planning" },
  tripState: { tripId: trip, state: {} },
  run: { id: run, tripId: trip, status: "succeeded" },
  events: [{ runId: run, seq: 1, at: "2026-11-30T08:00:00.000Z" }, { runId: run, seq: 2, at: "2026-11-30T08:00:01.000Z" }],
  version: { id: "9a1b2c3d-1111-4222-8333-444455556666", tripId: trip, runId: run },
});

test("a bundle whose rows belong together can be imported", () => {
  assert.deepEqual(bundleProblems(bundle), []);
});

test("rows of another trip or run, or events out of order, stop the import", () => {
  const other = "11111111-2222-4333-8444-555566667777";
  assert.deepEqual(bundleProblems({ ...bundle, version: { ...bundle.version, runId: other } }), ["the plan version was made by another run"]);
  assert.deepEqual(bundleProblems({ ...bundle, events: [...bundle.events].reverse() }), ["the events are not numbered 1, 2, 3… in order"]);
  assert.deepEqual(bundleProblems({ ...bundle, tripState: { ...bundle.tripState, tripId: other } }), ["the trip state belongs to another trip"]);
  assert.throws(() => sampleBundleSchema.parse({ ...bundle, sample: { slug: "Yunnan Trip", position: 1 } }));
});

test("the photos a bundle takes from the media directory are found once each; catalog photos ship with the code", () => {
  const text = JSON.stringify({ a: "/media/place-photos/pixabay-123.jpg", b: "/media/place-photos/pixabay-123.jpg",
    c: "/media/place-photos/wikimedia-9.webp", d: "/photos/catalog/spot_dali_santa.avif", e: "/media/place-photos/../secret" });
  assert.deepEqual(mediaFilesOf(text), ["pixabay-123.jpg", "wikimedia-9.webp"]);
});

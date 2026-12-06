import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { createSamplePdfHandler, samplePdfFilename } from "./sample-pdf";

const pdf = Buffer.from("%PDF-1.7 sample");

async function withCache(run: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "meri-sample-pdf-"));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("a sample is printed once and later downloads read the kept file", async () => {
  await withCache(async (cacheDir) => {
    let prints = 0;
    const handle = createSamplePdfHandler({
      findSample: async () => ({ version: 3, title: "大理慢游" }),
      print: async () => { prints += 1; return pdf; },
      cacheDir,
    });
    const first = await handle("dali-slow");
    assert.equal(first.status, 200);
    assert.equal(first.headers.get("Content-Type"), "application/pdf");
    assert.match(first.headers.get("Content-Disposition") ?? "", /filename\*=UTF-8''Meri-%E5%A4%A7%E7%90%86%E6%85%A2%E6%B8%B8-v3\.pdf/);
    assert.deepEqual(Buffer.from(await first.arrayBuffer()), pdf);
    const second = await handle("dali-slow");
    assert.deepEqual(Buffer.from(await second.arrayBuffer()), pdf);
    assert.equal(prints, 1);
    assert.deepEqual(await readdir(cacheDir), ["dali-slow-v3.pdf"]);
  });
});

test("two visitors asking at once share one print", async () => {
  await withCache(async (cacheDir) => {
    let prints = 0;
    const handle = createSamplePdfHandler({
      findSample: async () => ({ version: 1, title: "x" }),
      print: async () => { prints += 1; await new Promise((resolve) => setTimeout(resolve, 20)); return pdf; },
      cacheDir,
    });
    const [a, b] = await Promise.all([handle("one"), handle("one")]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(prints, 1);
  });
});

test("an unknown or malformed sample is not found and prints nothing", async () => {
  await withCache(async (cacheDir) => {
    let prints = 0;
    const handle = createSamplePdfHandler({
      findSample: async () => null,
      print: async () => { prints += 1; return pdf; },
      cacheDir,
    });
    assert.equal((await handle("missing")).status, 404);
    assert.equal((await handle("../etc")).status, 404);
    assert.equal(prints, 0);
  });
});

test("a failed print is reported and nothing is kept, so the next click tries again", async () => {
  await withCache(async (cacheDir) => {
    let prints = 0;
    const handle = createSamplePdfHandler({
      findSample: async () => ({ version: 2, title: "x" }),
      print: async () => { prints += 1; if (prints === 1) throw new Error("browser gone"); return pdf; },
      cacheDir,
    });
    const failed = await handle("retry");
    assert.equal(failed.status, 500);
    assert.deepEqual(await failed.json(), { error: { code: "failed" } });
    assert.equal((await handle("retry")).status, 200);
    assert.equal(prints, 2);
  });
});

test("the file name keeps letters and drops unsafe characters", () => {
  assert.equal(samplePdfFilename("川西 / 稻城:亚丁", 4), "Meri-川西 稻城 亚丁-v4.pdf");
  assert.equal(samplePdfFilename("   ", 1), "Meri-v1.pdf");
});

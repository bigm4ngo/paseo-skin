import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const root = mkdtempSync(join(tmpdir(), "paseo-skin-test-"));
process.env.PASEO_SKINS_DIR = root;
const skin = (dir: string, manifest: unknown, files: Record<string, string> = {}) => {
  mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, dir, "skin.json"), typeof manifest === "string" ? manifest : JSON.stringify(manifest));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(root, dir, name), body);
};
skin("solo", { name: "Solo", background: { file: "bg.jpg" } }, { "bg.jpg": "0123456789" });
skin("pack/one", { name: "One", colors: { dark: { "bg-base": "#000" } } });
skin("pack/nameless", { author: "x" });
skin("pack/broken", "{not json");
skin("pack/missing", { name: "Missing", background: { file: "gone.mp4" } });
skin("pack/badcolour", { name: "Bad", colors: { dark: { "bg-base": "blurple" } } });
skin("pack/gif", { name: "Gif", background: { file: "x.bmp" } }, { "x.bmp": "" });

const { listSkins, skinFilePath } = await import("../server/library");
const { parseRange, startMediaServer } = await import("../server/media");

test("collections, validation messages and ids", async () => {
  const byId = Object.fromEntries((await listSkins()).map((s) => [s.id, s]));
  assert.deepEqual(Object.keys(byId).sort(), ["pack/badcolour", "pack/broken", "pack/gif", "pack/missing", "pack/nameless", "pack/one", "solo"]);
  assert.equal(byId.solo.error, null);
  assert.equal(byId.solo.group, null);
  assert.equal(byId["pack/one"].group, "pack");
  assert.equal(byId["pack/nameless"].error, "skin.json has no name");
  assert.equal(byId["pack/broken"].error, "skin.json could not be read");
  assert.equal(byId["pack/missing"].error, '"gone.mp4" not found');
  assert.equal(byId["pack/badcolour"].error, 'colors.dark["bg-base"] = "blurple" is not a colour');
  assert.match(byId["pack/gif"].error ?? "", /not a supported file/);
});

test("paths cannot leave a skin folder", () => {
  assert.equal(skinFilePath("solo", "../pack/one/skin.json"), null);
  assert.equal(skinFilePath("../etc", "passwd"), null);
  assert.equal(skinFilePath("a/b/c", "x"), null);
  assert.ok(skinFilePath("pack/one", "skin.json")?.endsWith("/pack/one/skin.json"));
});

test("byte ranges", () => {
  assert.deepEqual(parseRange("bytes=0-", 10), [0, 9]);
  assert.deepEqual(parseRange("bytes=2-4", 10), [2, 4]);
  assert.deepEqual(parseRange("bytes=-3", 10), [7, 9]);
  assert.deepEqual(parseRange("bytes=5-99", 10), [5, 9]);
  assert.equal(parseRange("bytes=10-", 10), null);
  assert.equal(parseRange("items=1-2", 10), undefined);
});

test("loopback server streams ranges behind its token", async () => {
  const server = await startMediaServer();
  try {
    assert.match(server.base, /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{36}$/);
    const ranged = await fetch(`${server.base}/solo/bg.jpg`, { headers: { range: "bytes=2-4" } });
    assert.equal(ranged.status, 206);
    assert.equal(ranged.headers.get("content-range"), "bytes 2-4/10");
    assert.equal(await ranged.text(), "234");
    assert.equal((await fetch(`${server.base}/ping`)).status, 200);
    assert.equal((await fetch(`${server.base}/pack/one/skin.json`)).status, 404, "manifests are not media");
    assert.equal((await fetch(`${server.base}/solo/..%2Fpack%2Fone%2Fskin.json`)).status, 404);
    assert.equal((await fetch(server.base.replace(/[0-9a-f]{36}$/, "0".repeat(36)) + "/solo/bg.jpg")).status, 404);
  } finally {
    await server.close();
  }
});

test("a loopback base that stopped answering is read again once", async () => {
  const { reachableBase } = await import("../shared/skins");
  const live = new Set(["http://127.0.0.1:2/new"]);
  const ping = async (base: string) => live.has(base);
  const asked: boolean[] = [];
  const base = (answers: Array<string | null>) => async (fresh: boolean) => {
    asked.push(fresh);
    return fresh ? answers[1] : answers[0];
  };
  assert.equal(await reachableBase(base(["http://127.0.0.1:2/new", null]), ping), "http://127.0.0.1:2/new");
  assert.deepEqual(asked.splice(0), [false], "a live base is not re-read");
  assert.equal(await reachableBase(base(["http://127.0.0.1:1/old", "http://127.0.0.1:2/new"]), ping), "http://127.0.0.1:2/new");
  assert.deepEqual(asked.splice(0), [false, true]);
  assert.equal(await reachableBase(base(["http://127.0.0.1:1/old", "http://127.0.0.1:1/old"]), ping), null, "remote client: give up");
  assert.equal(await reachableBase(base([null, null]), ping), null);
});

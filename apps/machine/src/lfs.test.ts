import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  finishing,
  matches,
  onTestFinished,
} from "@lictory/machine/test/check.test-helper";
import { Mirror } from "@lictory/machine/git";
import {
  fetchObjects,
  LfsHost,
  NoLfs,
  objectPath,
  pack,
  sendObjects,
} from "@lictory/machine/lfs";
import { OBJECTS, readPointer } from "@lictory/machine/pointer";
import {
  folder,
  git,
  repository,
  serve,
} from "@lictory/machine/test/host.test-helper";
import { largeFiles, pointerTo } from "@lictory/machine/test/lfs.test-helper";
import { run } from "@lictory/machine/proc";

finishing();

const signal = new AbortController().signal;
const credential = {
  username: "shift",
  password: randomBytes(12).toString("hex"),
};
async function open() {
  const store = await largeFiles();
  const served = await serve(folder(), credential, undefined, store.answer);
  const host = new LfsHost(served.url, async () => credential, signal);
  return { store, host, url: served.url };
}

void test("objects arrive whole, once, and never with our credential at the storage", async () => {
  const { store, host } = await open();
  const wanted = [
    randomBytes(300_000),
    "",
    ...Array.from({ length: 130 }, (_, i) => `file ${i}`),
  ].map((content) => store.add(content));
  const dir = folder();
  assert.partialDeepStrictEqual(await fetchObjects(host, wanted, dir), {
    problem: null,
  });
  for (const { oid } of wanted)
    assert.equal(
      pointerTo(readFileSync(join(dir, OBJECTS, objectPath(oid)))).oid,
      oid,
    );
  assert.deepEqual(store.asked, ["download", "download"]);
  for (const { headers } of store.seen)
    assert.equal(headers.authorization, undefined);
  // They are here for the next attempt.
  assert.equal((await fetchObjects(host, wanted, dir)).there.length, 132);
  assert.equal(store.asked.length, 2);

  const out = folder();
  await run(["tar", "-xf", "-", "-C", out], {
    stdin: await buffer(pack(join(dir, OBJECTS), wanted.slice(0, 3), signal)),
    env: { PATH: process.env.PATH! },
  });
  assert.equal(
    readdirSync(out, { recursive: true, withFileTypes: true }).filter((f) =>
      f.isFile(),
    ).length,
    3,
  );
});

void test("content that is not what its pointer says stays out, in both directions", async () => {
  const { store, host } = await open();
  const good = store.add("the content");
  store.files.set(good.oid, Buffer.from("the kontent"));
  const other = store.add("other");
  const dir = folder();
  const found = await fetchObjects(host, [good, other], dir);
  matches(found, {
    there: [{ oid: other.oid }],
    problem: /^/,
  });
  assert.equal(existsSync(join(dir, OBJECTS, objectPath(good.oid))), false);

  const mine = pointerTo(randomBytes(200_000));
  for (const content of [
    randomBytes(200_000),
    randomBytes(200_001),
    randomBytes(10),
  ])
    await assert.rejects(
      sendObjects(host, [mine], async () =>
        Readable.from([content.subarray(0, 5), content.subarray(5)]),
      ),
    );
  assert.equal(store.files.has(mine.oid), false);
});

void test("a host cannot send this machine to its own cloud's metadata", async () => {
  const object = pointerTo("large");
  const moved = createServer((_, res) =>
    res
      .writeHead(302, { location: "http://169.254.169.254/latest/meta-data" })
      .end(),
  ).listen(0, "127.0.0.1");
  await once(moved, "listening");
  onTestFinished(() => void moved.close());
  const here = `http://127.0.0.1:${(moved.address() as AddressInfo).port}`;
  const dir = folder();
  for (const [host, href] of [
    [here, "http://169.254.169.254/latest/meta-data"],
    [here, `${here}/file`],
    // What listens on this machine is nobody's storage, unless the repository is here as well.
    ["https://1.1.1.1/acme/demo.git", `${here}/file`],
  ])
    await assert.rejects(
      new LfsHost(host!, async () => null, AbortSignal.timeout(5000)).download(
        object,
        { href: href!, header: {} },
        join(dir, "to"),
        join(dir, "part"),
      ),
      /never goes/,
    );
});

void test("only what the host lacks is sent, and what is nowhere is named", async () => {
  const { store, host } = await open();
  const known = store.add("known");
  const content = randomBytes(3_000_000);
  const [fresh, lost] = [pointerTo(content), pointerTo("lost")];
  const { missing } = await sendObjects(
    host,
    [known, fresh, lost],
    async ({ oid }) => (oid === fresh.oid ? Readable.from([content]) : null),
  );
  assert.partialDeepStrictEqual(missing, [{ oid: lost.oid }]);
  assert.equal(store.files.get(fresh.oid)?.equals(content), true);
  assert.deepEqual(store.verified, [fresh.oid]);
  assert.equal(store.seen.filter((s) => s.method === "PUT").length, 1);
});

void test("what the host does not have, and a host without large files, is a reason and no crash", async () => {
  const { store, host } = await open();
  const here = store.add("here");
  const found = await fetchObjects(
    host,
    [here, pointerTo("elsewhere")],
    folder(),
  );
  assert.partialDeepStrictEqual(found.there, [{ oid: here.oid }]);
  assert.ok(found.problem);
  const plain = await serve(folder(), credential);
  const none = new LfsHost(plain.url, async () => credential, signal);
  await assert.rejects(none.ask("download", [here]), NoLfs);
});

void test("pointers are found in a commit and in new history, and nothing that only looks like one", async () => {
  const repo = repository();
  const [one, two, three] = [
    pointerTo("one"),
    pointerTo("two"),
    pointerTo("three"),
  ];
  writeFileSync(
    join(repo.seed, ".gitattributes"),
    "*.bin filter=lfs diff=lfs merge=lfs -text\n",
  );
  // No filter here, so git keeps the text as it is.
  git(repo.seed, "config", "filter.lfs.required", "false");
  const base = repo.commit("main", "one.bin", one.text);
  repo.commit("work", "two.bin", two.text, base);
  repo.commit("work", "two.bin", three.text, "work");
  const head = repo.commit(
    "work",
    "notes.md",
    `About pointers:\n${pointerTo("four").text}`,
    "work",
  );
  const mirror = new Mirror(join(folder(), "copy.git"));
  await mirror.fetch(
    { url: repo.url, credential: null },
    [{ from: "refs/heads/work", to: "refs/x/work" }],
    head,
    signal,
  );
  const oids = async (known?: string[]) =>
    (await mirror.pointers(head, known)).map((p) => p.oid).toSorted();
  assert.deepEqual(await oids(), [one.oid, three.oid].toSorted());
  // Two is gone from the files but in the history that gets pushed.
  assert.deepEqual(await oids([base]), [two.oid, three.oid].toSorted());
  assert.deepEqual(await oids([head]), []);
  assert.equal(readPointer(`${one.text}more`), null);
});

void test("a file with a pointer's text is only that where nothing says Git LFS", async () => {
  const repo = repository();
  const base = repo.has("refs/heads/main");
  git(repo.seed, "config", "filter.lfs.required", "false");
  const example = repo.commit("main", "pointer.example", pointerTo("one").text);
  repo.commit("main", ".gitattributes", "*.bin filter=lfs\n");
  const added = repo.commit("main", "two.bin", pointerTo("two").text);
  // Whoever has these commits still needs the file, though nothing says so any more.
  const removed = repo.commit("main", ".gitattributes", "");
  const mirror = new Mirror(join(folder(), "copy.git"));
  const from = "refs/heads/main";
  await mirror.fetch(
    { url: repo.url, credential: null },
    [{ from, to: "refs/x/a" }],
    base,
    signal,
  );
  assert.deepEqual(await mirror.pointers(example, [base]), []);
  assert.deepEqual(await mirror.pointers(removed, [added]), []);
  const oids = (await mirror.pointers(removed, [example])).map((p) => p.oid);
  assert.deepEqual(oids, [pointerTo("two").oid]);
});

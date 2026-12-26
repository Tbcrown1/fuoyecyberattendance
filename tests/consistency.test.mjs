// Catches the frontend and backend drifting apart.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";

const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const scripts = Object.fromEntries(await Promise.all(
  (await readdir(new URL("../public/js/", import.meta.url))).map(async name => [name, await read(`public/js/${name}`)])
));
const html = await read("public/index.html");
const backend = await read("functions/src/index.ts");

test("every element the scripts look up exists in the page", () => {
  for (const [name, source] of Object.entries(scripts)) {
    for (const [, id] of source.matchAll(/(?:\$|getElementById)\("([A-Za-z0-9]+)"\)/g)) {
      assert.ok(html.includes(`id="${id}"`), `${name} uses missing #${id}`);
    }
  }
});

test("every function the site calls exists and requires App Check", () => {
  const called = new Set(Object.values(scripts).flatMap(source =>
    [...source.matchAll(/httpsCallable\(functions, "(\w+)"/g)].map(match => match[1])));
  assert.ok(called.size >= 9);
  for (const name of called) {
    assert.match(backend, new RegExp(`export const ${name} = onCall\\(\\s*\\{[^}]*enforceAppCheck: true`), name);
  }
});

test("the retention period is the same in the code and the policy", async () => {
  const days = backend.match(/RETENTION_DAYS = (\d+)/)[1];
  assert.equal(scripts["admin.js"].match(/RETENTION_DAYS = (\d+)/)[1], days);
  assert.ok(scripts["legal.js"].includes(`${days} days`));
  assert.ok(html.includes(`${days} days`));
});

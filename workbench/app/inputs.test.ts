import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterAll, expect, it } from "vitest";
import { fixtureHashes } from "./inputs.ts";
import { cacheKey } from "./match.ts";

const root = `${mkdtempSync(`${tmpdir()}/mw-inputs-`)}/`;
afterAll(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(`${root}capture/fixtures`, { recursive: true });
const write = (path: string, text: string) => writeFileSync(`${root}${path}`, text);

it("changes the organization cache key when a capture's markup changes", () => {
	const list = [{ id: "a", file: "a.html" }];
	write("capture/fixtures/a.html", "<p>a</p>");
	const key = () => cacheKey(["same selectors", "same list", fixtureHashes(root, list)]);
	const before = key();
	expect(key()).toBe(before);
	write("capture/fixtures/a.html", "<p>b</p>");
	expect(key()).not.toBe(before);
});

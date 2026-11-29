import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { type Page, placement, problem } from "./pages.ts";
import { type Captured, readPages } from "./plugin.ts";

const index = JSON.parse(readFileSync("capture/fixtures.json", "utf8")) as { fixtures: Captured[] };
const captures = new Map(index.fixtures.map((f) => [f.id, f]));

it("reads every component page on disk without a problem", () => {
	const { pages, problems } = readPages(captures);
	expect(problems).toEqual([]);
	expect(pages.map((p) => p.id)).toEqual(["buttons", "icon-buttons"]);
	// Every picture has an id of its own on its page, so its address names one place.
	for (const page of pages) {
		const paths = page.kinds.flatMap((k) => [k.id, ...k.variations.map((v) => `${k.id}/${v.id}`)]);
		expect(new Set(paths).size, page.id).toBe(paths.length);
	}
});

const page: Page = {
	id: "buttons",
	title: "Buttons",
	section: "global",
	kinds: [
		{
			id: "button",
			place: "button/settings",
			name: "Button",
			selector: "button",
			fixture: "a",
			toggles: [{ label: "Disabled", attr: ["disabled", ""] }],
			where: { view: "Settings", region: "right" },
			variations: [
				{
					id: "footer",
					place: "button/footer",
					name: "In a dialog",
					selector: ".modal button",
					fixture: "b",
					pick: "button",
					where: { view: "A dialog", region: "bottom" },
				},
			],
		},
	],
};

it("finds the place a picture's address names", () => {
	expect(placement([page], "buttons", "button")?.fixture).toBe("a");
	expect(placement([page], "buttons", "button", "footer")?.pick).toBe("button");
	expect(placement([page], "buttons", "button", "nope")).toBeUndefined();
	expect(placement([page], "buttons", "nope")).toBeUndefined();
});

it("refuses page data it cannot draw, and says why", () => {
	const known = new Set(["a", "b"]);
	expect(problem(page, known)).toBeUndefined();
	expect(problem(page, new Set(["a"]))).toBe('buttons/button/footer: there is no capture "b"');
	expect(problem({ ...page, id: "Bad Id" }, known)).toMatch(/needs an id/);
	const noWhere = structuredClone(page);
	Reflect.deleteProperty(noWhere.kinds[0] ?? {}, "where");
	expect(problem(noWhere, known)).toMatch(/where needs a view and a region/);
	const badToggle = structuredClone(page);
	(badToggle.kinds[0] as { toggles: unknown[] }).toggles = [{ label: "x" }];
	expect(problem(badToggle, known)).toMatch(/toggle needs/);
});

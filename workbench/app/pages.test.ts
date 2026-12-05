import { expect, it } from "vitest";
import { readCaptures } from "./captures.ts";
import { type Page, problem, shown } from "./pages.ts";
import { readPages } from "./plugin.ts";

const captures = readCaptures(`${process.cwd()}/`);

it("reads every component page on disk without a problem", () => {
	const { pages, problems } = readPages(captures);
	expect(problems).toEqual([]);
	expect(pages.map((p) => p.id)).toEqual(["buttons"]);
	for (const page of pages) {
		// States are named as CSS names them, and nothing else.
		for (const state of page.types.flatMap((t) => t.states)) {
			expect(state.term, state.term).toMatch(/^(:[a-z-]+|\.[\w-]+|\[[\w-]+(="?[^"\]]*"?)?\])$/);
		}
		// Every row is a place of its own.
		expect(new Set(page.places.map((p) => p.id)).size).toBe(page.places.length);
		// Every demo's items are places of the page (or its generic kinds), and none is in two demos.
		const ids = new Set([...page.places.map((p) => p.id), ...page.types.map((t) => t.id)]);
		const shownIn = (page.demos ?? []).flatMap((d) => d.items.map((i) => i.place));
		for (const item of shownIn) expect(ids.has(item), item).toBe(true);
		expect(new Set(shownIn).size).toBe(shownIn.length);
	}
});

const page: Page = {
	id: "buttons",
	title: "Buttons",
	section: "global",
	types: [
		{
			id: "button.plain",
			name: "Button",
			selector: "button",
			fixture: "a",
			states: [
				{ term: ":hover", hold: "hover" },
				{ term: ":disabled", attr: ["disabled", ""] },
				{ term: ".is-active", class: "is-active" },
			],
		},
	],
	places: [
		{
			id: "button/dialog-cancel",
			name: "Cancel in a dialog",
			selector: ".modal button",
			fixture: "b",
			pick: "button",
			area: "Dialogs",
			also: [{ place: "button/other", name: "Other", where: { view: "x", region: "y" } }],
			where: { view: "A dialog", region: "bottom" },
		},
	],
};

it("finds what a picture's address names", () => {
	expect(shown([page], "buttons", "type", "button.plain")?.fixture).toBe("a");
	expect(shown([page], "buttons", "place", "button/dialog-cancel")?.pick).toBe("button");
	expect(shown([page], "buttons", "place", "button/nope")).toBeUndefined();
	expect(shown([page], "buttons", "other", "button.plain")).toBeUndefined();
	expect(shown([page], "nope", "type", "button.plain")).toBeUndefined();
});

it("refuses page data it cannot draw, and says why", () => {
	const known = new Set(["a", "b"]);
	expect(problem(page, known)).toBeUndefined();
	expect(problem(page, new Set(["a"]))).toBe(
		'buttons, place button/dialog-cancel: there is no capture "b"',
	);
	expect(problem({ ...page, id: "Bad Id" }, known)).toMatch(/needs an id/);
	const edit = (change: (p: Page) => void) => {
		const copy = structuredClone(page);
		change(copy);
		return problem(copy, known);
	};
	expect(edit((p) => Reflect.deleteProperty(p.places[0] ?? {}, "area"))).toMatch(
		/part of Obsidian/,
	);
	expect(edit((p) => Reflect.deleteProperty(p.places[0] ?? {}, "where"))).toMatch(/view it is on/);
	// A place no capture shows yet is still a row: it has no live element, that is all.
	expect(edit((p) => Reflect.deleteProperty(p.places[0] ?? {}, "fixture"))).toBeUndefined();
	expect(
		edit((p) => p.places.push(structuredClone(p.places[0]) as Page["places"][number])),
	).toMatch(/listed twice/);
	// A state needs its CSS name and exactly one way to hold it.
	expect(edit((p) => p.types[0]?.states.push({ term: ":focus" }))).toMatch(/state needs/);
	expect(
		edit((p) => p.types[0]?.states.push({ term: ":focus", hold: "focus", class: "x" })),
	).toMatch(/state needs/);
	expect(edit((p) => Reflect.deleteProperty(p.places[0]?.also?.[0] ?? {}, "name"))).toMatch(
		/also changes/,
	);
});

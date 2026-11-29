// Turns the Obsidian SME's component inventory into the workbench's component pages, and checks
// that there is a screenshot of every place the pages name.
//
//   bun run workbench:pages [inventory.json] [--where <folder with index.json>] [--all]
//   bun run workbench:pages -- --check    nothing is written: says whether a deploy may go ahead
//   bun run workbench:pages -- --draft    writes although something is still to fix
//
// The inventory lists each component's forms and states and every place it appears in Obsidian,
// with the place's name, the part of Obsidian it is in, the selector to copy, the way there, the
// other places that selector matches, and the capture that shows it. Every name on a page is
// taken from the inventory as written: nothing is described, compared, grouped by look or
// renamed here.
//
// The screenshots are the capture agent's (`bun run capture:where` in the capture worktree),
// listed in an index by place id. They are large, so they are not in the repository: the
// workbench reads them from a folder (WORKBENCH_WHERE, see where.ts), and a server gets a copy
// of that folder when the workbench is deployed.
//
// Nothing is dropped quietly. A place with no name or no part of Obsidian, a place a selector
// also changes that the inventory does not know, a place with no screenshot, or screenshots made
// from another version of the inventory: each stops the run with the full list, before anything
// is written, so it is fixed and not hidden. --check is the same test before a deploy, and also
// fails when the pages on disk are not the ones this inventory gives. --draft writes anyway, for
// trying a change while the lists are being fixed; a draft is never deployed.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Also, Page, Place, State, Type, Where } from "./pages.ts";
import { readIndex, shots, WHERE_FOLDER } from "./where.ts";

const args = process.argv.slice(2);
// Only the pages listed below are written. --all also writes a page for every other component
// in the inventory: for when a design has been agreed and is rolled out to everything.
const ALL = args.includes("--all");
const DRAFT = args.includes("--draft");
const CHECK = args.includes("--check");
const whereAt = args.indexOf("--where");
const WHERE = whereAt >= 0 ? (args[whereAt + 1] ?? "") : WHERE_FOLDER;
const SOURCE =
	args.find((a, i) => !a.startsWith("--") && (whereAt < 0 || i !== whereAt + 1)) ??
	`${process.env.HOME}/Holocron/Other/Obsidian/LLM/wiki/Obsidian SME Knowledge/workbench-components.json`;
const ROOT = new URL("../../", import.meta.url).pathname;
const APP = import.meta.dirname;

// Which components share a page, and where the page sits in the sidebar. With --all, a
// component not listed here gets a page of its own under Global.
const PAGES: { id: string; section: string; components: string[] }[] = [
	{ id: "buttons", section: "global", components: ["button", "text-icon-button", "icon-button"] },
];

interface Variation {
	id: string;
	name?: string;
	selector: string;
	view: string;
	/** The part of Obsidian the place is in, and the part of that part. */
	area?: string;
	subarea?: string;
	steps?: string[];
	region: string;
	form?: string | null;
	platform?: string | null;
	/** Other places the selector matches: "place" in this component, or "component/place". */
	alsoChanges?: string[];
	sharesElementsWith?: string[];
	example?: { fixture?: string | null; match?: number | null; box?: number[] | null } | null;
}
interface Form {
	id: string;
	name: string;
	/** The selector that styles every element of this form, when the inventory gives it. */
	selector?: string;
	/** Obsidian's markup for it: its first element's tag and classes tell the form apart. */
	markup?: string;
}
interface Component {
	id: string;
	name: string;
	/** The name the inventory gives a set of components that belong on one page. */
	group?: string;
	base: string;
	forms: Form[];
	stateModel: { state: string; kind: string; selector: string }[];
	variations: Variation[];
}
interface Inventory {
	components: Component[];
}

const source = readFileSync(SOURCE);
const inventory = JSON.parse(source.toString("utf8")) as Inventory;
const index = readIndex(WHERE);
const pictures = shots(index);
const captures = new Set(
	(
		JSON.parse(readFileSync(`${ROOT}capture/fixtures.json`, "utf8")) as {
			fixtures: { id: string }[];
		}
	).fixtures.map((f) => f.id),
);
const byId = new Map(inventory.components.map((c) => [c.id, c]));
/** Every place in the inventory, by its id: "button/dialog-cancel". */
const everyPlace = new Map(
	inventory.components.flatMap((c) =>
		c.variations.map((v) => [`${c.id}/${v.id}`, v] as [string, Variation]),
	),
);

const listed = new Set(PAGES.flatMap((p) => p.components));
const pages = [
	...PAGES,
	...inventory.components
		.filter((c) => ALL && !listed.has(c.id))
		.map((c) => ({ id: c.id, section: "global", components: [c.id] })),
];

// What stops the run, and what is only worth knowing.
const wrong: string[] = [];
const notes: string[] = [];
// Places whose screenshot the pages need.
const pictured = new Set<string>();

// The screenshots must have been made from this very inventory file.
const sha256 = createHash("sha256").update(source).digest("hex");
if (index.inventory?.sha256 !== sha256) {
	wrong.push(
		`The screenshots were made from another version of the inventory (${index.inventory?.generated ?? "none recorded"}, ${index.inventory?.sha256?.slice(0, 12) ?? "no hash"}); this file is ${sha256.slice(0, 12)}.`,
	);
}

const captured = (v: Variation) => captures.has(v.example?.fixture ?? "");
const phone = (v: Variation) =>
	v.platform === "mobile" || (v.example?.fixture ?? "").startsWith("mobile.");
const where = (v: Variation): Where => ({
	view: v.view,
	...((v.steps ?? []).length > 0 ? { steps: v.steps } : {}),
	region: v.region,
});

/** The tag and classes of a form's own element, read from its markup. */
function root(markup: string | undefined): { tag: string; classes: string[] } {
	const open = /^\s*<([a-z0-9-]+)([^>]*)>/i.exec(markup ?? "");
	const classes = /\bclass="([^"]*)"/.exec(open?.[2] ?? "")?.[1]?.split(/\s+/) ?? [];
	return { tag: (open?.[1] ?? "").toLowerCase(), classes: classes.filter(Boolean) };
}

/** The part of a state's selector that is the state itself: what it adds to the component. */
function added(base: string, selector: string) {
	const first = (selector.split(",")[0] ?? "").trim();
	// The element itself: the first compound, before anything inside it is named.
	const compound = first.split(/[\s>+~]/)[0] ?? "";
	const own = new Set([...base.matchAll(/\.([\w-]+)/g)].map((m) => m[1]));
	return {
		pseudo: [...compound.matchAll(/:(hover|active|focus-visible|focus-within|focus)(?![\w-])/g)]
			.map((m) => m[1])
			.at(-1),
		attr: /\[([\w-]+)(?:=['"]?([^'"\]]*)['"]?)?\]/.exec(compound),
		class: [...compound.matchAll(/\.([\w-]+)/g)]
			.map((m) => m[1] ?? "")
			.filter((c) => !own.has(c))
			.at(-1),
	};
}

/**
 * A component's states, each under the name CSS gives it: ":hover", ":disabled", ".is-active".
 * `typed` are the classes that make a type of their own (a main-action button): not states.
 */
function states(c: Component, typed: Set<string>): State[] {
	const out: State[] = [];
	for (const s of c.stateModel) {
		if (/phone|mobile/.test(s.state)) continue;
		const a = added(c.base, s.selector);
		let state: State | undefined;
		if (s.kind === "pseudo-class" && a.pseudo) state = { term: `:${a.pseudo}`, hold: a.pseudo };
		else if (a.attr) {
			const [, name = "", value = ""] = a.attr;
			// On a real button the attribute is what CSS calls :disabled.
			state = {
				term: name === "disabled" ? ":disabled" : value ? `[${name}="${value}"]` : `[${name}]`,
				attr: [name, value],
			};
		} else if (a.class && !typed.has(a.class)) state = { term: `.${a.class}`, class: a.class };
		if (state && !out.some((o) => o.term === state?.term)) out.push(state);
	}
	return out;
}

/** The generic types of one component: one per form that is a kind of its own. */
function types(c: Component): Type[] {
	const base = root(c.forms[0]?.markup);
	// What each form adds to the plain one: the classes that tell it apart.
	const extras = (f: Form) => {
		const r = root(f.markup);
		return { tag: r.tag, classes: r.classes.filter((cl) => !base.classes.includes(cl)) };
	};
	// Classes the component's states are made of: a form that is only a state is not a type.
	const stateClasses = new Set(
		c.stateModel.flatMap((s) =>
			s.kind === "pseudo-class" ? [] : (added(c.base, s.selector).class ?? []),
		),
	);
	const kinds = c.forms.filter((f, i) => {
		const e = extras(f);
		const own = e.classes.filter(
			(cl) => !stateClasses.has(cl) || /^mod-(cta|destructive|warning|pill)$/.test(cl),
		);
		return i === 0 || f.selector !== undefined || own.length > 0 || e.tag !== base.tag;
	});
	const typed = new Set(kinds.flatMap((f) => extras(f).classes));
	// The start of the component's selector, before anything it rules out: "button", ".x".
	const head = c.base.replace(/:not\([^)]*\)/g, "");
	const out: Type[] = [];
	for (const f of kinds) {
		const e = extras(f);
		const example = c.variations.find((v) => v.form === f.id && captured(v) && !phone(v));
		if (!example) {
			notes.push(
				`${c.id}, the "${f.name}" type is not shown at the top: no desktop capture has it.`,
			);
			continue;
		}
		const tagged = e.tag && e.tag !== base.tag && !head.startsWith(e.tag) ? e.tag : "";
		out.push({
			id: `${c.id}.${f.id}`,
			name: c.forms.indexOf(f) === 0 ? c.name : f.name,
			selector:
				f.selector ??
				(e.classes.length === 0 && !tagged
					? c.base
					: `${tagged}${head}${e.classes.map((cl) => `.${cl}`).join("")}`),
			fixture: example.example?.fixture ?? "",
			pick: example.selector,
			...(example.example?.match ? { match: example.example.match } : {}),
			states: states(c, typed),
		});
	}
	return out;
}

function places(c: Component): Place[] {
	for (const v of c.variations.filter((v) => !captured(v))) {
		notes.push(`${c.id}/${v.id} ("${v.name}") has no row: no capture shows it.`);
	}
	return c.variations.filter(captured).map((v): Place => {
		const id = `${c.id}/${v.id}`;
		if (!v.name) wrong.push(`${id} has no name.`);
		if (!v.area && !DRAFT)
			wrong.push(`${id} ("${v.name}") does not say which part of Obsidian it is in (area).`);
		pictured.add(id);
		const also = (v.alsoChanges ?? v.sharesElementsWith ?? []).flatMap((other): Also[] => {
			const otherId = other.includes("/") ? other : `${c.id}/${other}`;
			const found = everyPlace.get(otherId);
			if (!found?.name) {
				wrong.push(`${id} also changes "${otherId}", which the inventory does not name.`);
				return [];
			}
			pictured.add(otherId);
			return [{ place: otherId, name: found.name, where: where(found) }];
		});
		const box = v.example?.box;
		return {
			id,
			name: v.name ?? "",
			selector: v.selector,
			fixture: v.example?.fixture ?? "",
			pick: v.selector,
			...(v.example?.match ? { match: v.example.match } : {}),
			// Until the inventory names the part of Obsidian, a draft lists by the start of the view.
			area: v.area ?? (v.view.split(/[,(]/)[0] ?? v.view).trim(),
			...(v.subarea ? { subarea: v.subarea } : {}),
			...(phone(v) ? { phone: true } : {}),
			...(Array.isArray(box) && box.length === 4
				? { size: [box[2] ?? 0, box[3] ?? 0] as [number, number] }
				: {}),
			...(also.length > 0 ? { also } : {}),
			where: where(v),
		};
	});
}

const written: [file: string, page: Page][] = [];
for (const p of pages) {
	const components = p.components.flatMap((id) => byId.get(id) ?? []);
	if (components.length === 0) continue;
	// The page's title is the inventory's: the name its components share, or the one component's.
	const group = components[0]?.group;
	const title =
		components.length > 1 && group && components.every((c) => c.group === group)
			? group
			: (components[0]?.name ?? p.id);
	// The rows keep the inventory's order within each part of Obsidian, and the parts keep the
	// order in which the inventory first names them.
	const all = components.flatMap(places);
	const order = [...new Set(all.map((x) => x.area))];
	written.push([
		`${APP}/pages/${p.id}.json`,
		{
			id: p.id,
			title,
			section: p.section,
			types: components.flatMap(types),
			places: all.toSorted((a, b) => order.indexOf(a.area) - order.indexOf(b.area)),
		},
	]);
}
for (const id of pictured) {
	const shot = pictures[id];
	if (!shot || !existsSync(`${WHERE}/${shot.file}`)) {
		wrong.push(`${id} ("${everyPlace.get(id)?.name}") has no screenshot.`);
	}
}

if (wrong.length > 0) {
	const list = `(${wrong.length}):\n  ${wrong.join("\n  ")}`;
	if (!DRAFT) {
		console.error(`Nothing was written. To fix first ${list}`);
		process.exit(1);
	}
	console.error(`DRAFT, not for deploy. Still to fix ${list}\n`);
}
for (const [file, page] of written) {
	const text = `${JSON.stringify(page, null, "\t")}\n`;
	if (CHECK) {
		if (!existsSync(file) || readFileSync(file, "utf8") !== text) {
			console.error(`${file} is not what this inventory gives. Run bun run workbench:pages.`);
			process.exit(1);
		}
		continue;
	}
	writeFileSync(file, text);
	console.log(
		`${page.id} ("${page.title}"): ${page.types.length} types, ${page.places.length} rows in ${new Set(page.places.map((x) => x.area)).size} parts of Obsidian.`,
	);
}
if (wrong.length === 0) {
	console.log(`All ${pictured.size} places the pages name have their screenshot in ${WHERE}.`);
}
const waiting = inventory.components.filter((c) => !listed.has(c.id)).length;
if (!ALL && waiting > 0) {
	console.log(`${waiting} more components are in the inventory, not written (--all).`);
}
if (notes.length > 0) console.log(`\nWorth knowing:\n  ${notes.join("\n  ")}`);

// Turns the Obsidian SME's component inventory into the workbench's component pages, and checks
// that there is a screenshot of every place the pages name.
//
//   bun run workbench:pages [inventory.json] [--where <folder with index.json>] [--all]
//   bun run workbench:pages -- --check    nothing is written: says whether a deploy may go ahead
//   bun run workbench:pages -- --draft    writes although something is still to fix
//
// The inventory lists each component's states and every place it appears in Obsidian, with the
// place's name, the selector to copy, the way there, the other places that selector matches,
// and the capture that shows it. Every word on a page is taken from the inventory as written:
// nothing is described, compared, grouped by look or renamed here.
//
// The screenshots are the capture agent's (`bun run capture:where` in the capture worktree),
// listed in an index by place id. They are large, so they are not in the repository: the
// workbench reads them from a folder (WORKBENCH_WHERE, see where.ts), and a server gets a copy
// of that folder when the workbench is deployed.
//
// Nothing is dropped quietly. A place a selector also changes that has no name, a place with no
// screenshot, or screenshots made from another version of the inventory: each stops the run
// with the full list, before anything is written, so it is fixed and not hidden. --check is the
// same test before a deploy, and also fails when the pages on disk are not the ones this
// inventory gives. --draft writes anyway, for trying a change while the lists are being fixed;
// a draft is never deployed.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Also, Kind, Page, Placement, Toggle, Where } from "./pages.ts";
import { WHERE_FOLDER } from "./where.ts";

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
	{ id: "buttons", section: "global", components: ["button", "text-icon-button"] },
	{ id: "icon-buttons", section: "global", components: ["icon-button"] },
];

interface Variation {
	id: string;
	name?: string;
	selector: string;
	view: string;
	/** The part of Obsidian the place is in. */
	area?: string;
	steps?: string[];
	region: string;
	form?: string | null;
	platform?: string | null;
	/** Other places the selector matches: "place" in this component, or "component/place". */
	alsoChanges?: string[];
	sharesElementsWith?: string[];
	example?: { fixture?: string | null; match?: number | null } | null;
}
interface Component {
	id: string;
	name: string;
	/** The name the inventory gives a set of components that belong on one page. */
	group?: string;
	base: string;
	forms: { id: string }[];
	stateModel: { state: string; kind: string; selector: string }[];
	variations: Variation[];
}
interface Inventory {
	components: Component[];
}
interface PictureIndex {
	/** The inventory the screenshots were made from: the hash of that file's bytes. */
	inventory?: { sha256?: string; generated?: string };
	pictures: Record<string, { placement: string; file: string }>;
}

const source = readFileSync(SOURCE);
const inventory = JSON.parse(source.toString("utf8")) as Inventory;
const index = JSON.parse(readFileSync(`${WHERE}/index.json`, "utf8")) as PictureIndex;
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
/** The screenshot of each place, by the place's id: an example that changes cannot lose one. */
const pictureOf = new Map(Object.values(index.pictures).map((p) => [p.placement, p.file]));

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
const where = (v: Variation): Where => ({
	view: v.view,
	...((v.steps ?? []).length > 0 ? { steps: v.steps } : {}),
	region: v.region,
});

/** A state Obsidian sets with a class or an attribute, as a switch: read from its selector. */
function toggle(base: string, state: { state: string; selector: string }): Toggle | undefined {
	const label = state.state.charAt(0).toUpperCase() + state.state.slice(1);
	const first = (state.selector.split(",")[0] ?? "").trim();
	const attr = /\[([\w-]+)(?:=['"]?([^'"\]]*)['"]?)?\]/.exec(first);
	if (attr) return { label, attr: [attr[1] ?? "", attr[2] ?? ""] };
	const own = new Set([...base.matchAll(/\.([\w-]+)/g)].map((m) => m[1]));
	// The class on the element itself: the first compound, before anything inside it is named.
	const compound = first.split(/[\s>+~]/)[0] ?? "";
	const added = [...compound.matchAll(/\.([\w-]+)/g)].map((m) => m[1]).filter((c) => !own.has(c));
	const last = added.at(-1);
	return last ? { label, class: last } : undefined;
}

function kind(c: Component): Kind {
	const phone = (v: Variation) =>
		v.platform === "mobile" || (v.example?.fixture ?? "").startsWith("mobile.");
	const shown = c.variations.filter(captured);
	for (const v of c.variations.filter((v) => !captured(v))) {
		notes.push(`${c.id}/${v.id} ("${v.name}") has no entry: no capture shows it.`);
	}
	const place = (v: Variation): Placement => {
		const id = `${c.id}/${v.id}`;
		if (!v.name) wrong.push(`${id} has no name.`);
		pictured.add(id);
		const also = (v.alsoChanges ?? v.sharesElementsWith ?? []).flatMap((other): Also[] => {
			const otherId = other.includes("/") ? other : `${c.id}/${other}`;
			const found = everyPlace.get(otherId);
			if (!found?.name) {
				wrong.push(`${id} also changes "${otherId}", which has no name in the inventory.`);
				return [];
			}
			pictured.add(otherId);
			return [{ place: otherId, name: found.name, where: where(found) }];
		});
		return {
			id: v.id,
			place: id,
			name: v.name ?? "",
			selector: v.selector,
			fixture: v.example?.fixture ?? "",
			pick: v.selector,
			...(v.example?.match ? { match: v.example.match } : {}),
			// The heading it is listed under: the inventory's own area.
			...(v.area ? { area: v.area } : {}),
			...(phone(v) ? { phone: true } : {}),
			...(also.length > 0 ? { also } : {}),
			where: where(v),
		};
	};
	// The component itself, at the top: its plain form in a desktop capture.
	const canonical =
		shown.find((v) => v.form === c.forms[0]?.id && !phone(v)) ?? shown.find((v) => !phone(v));
	if (!canonical) throw new Error(`${c.id}: no place of it is in a desktop capture.`);
	const first = place(canonical);
	return {
		id: c.id,
		place: first.place,
		name: c.name,
		selector: c.base,
		fixture: first.fixture,
		pick: first.pick,
		...(first.match ? { match: first.match } : {}),
		where: first.where,
		toggles: c.stateModel
			.filter((s) => s.kind !== "pseudo-class" && !/phone/.test(s.state))
			.flatMap((s) => toggle(c.base, s) ?? []),
		variations: shown.map(place),
	};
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
	written.push([
		`${APP}/pages/${p.id}.json`,
		{ id: p.id, title, section: p.section, kinds: components.map(kind) },
	]);
}
for (const id of pictured) {
	const file = pictureOf.get(id);
	if (!file || !existsSync(`${WHERE}/${file}`)) {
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
	const places = page.kinds.reduce((n, k) => n + k.variations.length, 0);
	console.log(`${page.id} ("${page.title}"): ${page.kinds.length} kinds, ${places} places.`);
}
if (wrong.length === 0) {
	console.log(`All ${pictured.size} places the pages name have their screenshot in ${WHERE}.`);
}
const waiting = inventory.components.filter((c) => !listed.has(c.id)).length;
if (!ALL && waiting > 0) {
	console.log(`${waiting} more components are in the inventory, not written (--all).`);
}
if (notes.length > 0) console.log(`\nWorth knowing:\n  ${notes.join("\n  ")}`);

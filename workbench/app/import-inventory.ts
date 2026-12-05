// Turns the Obsidian SME's component inventory into the workbench's component pages, and checks
// that there is a screenshot of every place the pages name.
//
//   bun run workbench:pages [inventory.json] [--where <folder with index.json>] [--all]
//   bun run workbench:pages -- --check    nothing is written: says whether a deploy may go ahead
//   bun run workbench:pages -- --draft    writes although something is still to fix
//   bun run workbench:pages -- --rebuilt <folder>    first takes the SME's rebuilt pages from
//       that folder (fixtures.json and fixtures-extra.json, with fixtures/), in place of the
//       ones under workbench/app/rebuilt/
//
// The inventory lists, for a component: the parts of Obsidian it appears in, in the order of the
// app (`areas`); its generic types with the selector for each and its states in CSS terms
// (`types`); and every place it appears (`variations`), with the place's name, where it is, the
// selector to copy, the other places that selector matches, and the capture that shows it.
// Every name on a page is taken from the inventory as written: nothing is described, compared,
// grouped by look or renamed here.
//
// The screenshots are the capture agent's (`bun run capture:where` in the capture worktree),
// listed in an index by place id. They are large, so they are not in the repository: the
// workbench reads them from a folder (WORKBENCH_WHERE, see where.ts), and a server gets a copy
// of that folder when the workbench is deployed.
//
// Nothing is dropped quietly. A place the inventory does not name, a place a selector also
// changes that the inventory does not know, a place with no screenshot, or screenshots made
// from another version of the inventory: each stops the run with the full list, before anything
// is written, so it is fixed and not hidden. --check is the same test before a deploy, and also
// fails when the pages on disk are not the ones this inventory gives. --draft writes anyway, for
// trying a change while the lists are being fixed; a draft is never deployed.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readCaptures, readRebuilt } from "./captures.ts";
import type { Also, Demo, Graft, Page, Place, State, Type, Where } from "./pages.ts";
import { readIndex, readNoPicture, shots, WHERE_FOLDER } from "./where.ts";

const args = process.argv.slice(2);
// Only the pages listed below are written. --all also writes a page for every other component
// of the same shape in the inventory: for when a design has been agreed and is rolled out.
const ALL = args.includes("--all");
const DRAFT = args.includes("--draft");
const CHECK = args.includes("--check");
const whereAt = args.indexOf("--where");
const WHERE = whereAt >= 0 ? (args[whereAt + 1] ?? "") : WHERE_FOLDER;
const rebuiltAt = args.indexOf("--rebuilt");
const SOURCE =
	args.find(
		(a, i) =>
			!a.startsWith("--") &&
			(whereAt < 0 || i !== whereAt + 1) &&
			(rebuiltAt < 0 || i !== rebuiltAt + 1),
	) ??
	`${process.env.HOME}/Holocron/Other/Obsidian/LLM/wiki/Obsidian SME Knowledge/workbench-components.json`;
const ROOT = new URL("../../", import.meta.url).pathname;
const APP = import.meta.dirname;

// Which components share a page, and where the page sits in the sidebar. With --all, a
// component not listed here gets a page of its own under Global.
const PAGES: { id: string; section: string; components: string[] }[] = [
	{ id: "buttons", section: "global", components: ["button"] },
];

interface Variation {
	id: string;
	/** The place's full name, and its short one for under a heading. */
	name?: string;
	label?: string;
	selector: string;
	/** The part of Obsidian the place is in, and the part of that part. */
	area?: string;
	subArea?: string;
	/** The id of its type. */
	type?: string;
	/** The panel, dialog or window the steps end at (older entries: `view`). */
	screen?: string;
	view?: string;
	steps?: string[];
	region?: string | null;
	platform?: string | null;
	/** Other places the selector matches: "place" in this component, or "component/place". */
	alsoChanges?: string[];
	/** The same, but only when Settings is open inside the main window. */
	alsoChangesInMainWindow?: string[];
	example?: { fixture?: string | null; match?: number | null; box?: number[] | null } | null;
}
interface Component {
	id: string;
	name: string;
	/** The name the inventory gives the page its components belong on. */
	group?: string;
	/** The parts of Obsidian, in the order of the app, each with its own parts in order. */
	areas?: { area: string; subAreas?: string[] }[];
	/** The generic types shown at the top of the page, with their states in CSS terms. */
	types?: {
		id: string;
		name: string;
		selector: string;
		/** The type's own markup, as Obsidian writes it. */
		markup?: string;
		states?: { state: string; selector?: string }[];
	}[];
	variations: Variation[];
}
interface Inventory {
	version?: string;
	/**
	 * A hash of the places (their ids, selectors, examples and what else they change), computed
	 * as `placesHashOf` says. The screenshots are matched to the inventory by it, so a change of
	 * wording in the inventory does not make good screenshots stale.
	 */
	placesHash?: string;
	components: Component[];
}

// The SME's rebuilt pages are handed over as a folder: its two lists are joined into one, and
// only the files they name are taken. What was under workbench/app/rebuilt/ is replaced whole.
if (rebuiltAt >= 0 && !CHECK) {
	const from = args[rebuiltAt + 1] ?? "";
	type List = {
		inventory?: unknown;
		fixtures: { id: string; file: string }[];
		places: Record<string, unknown>;
	};
	const lists = ["fixtures.json", "fixtures-extra.json"]
		.filter((name) => existsSync(`${from}/${name}`))
		.map((name) => JSON.parse(readFileSync(`${from}/${name}`, "utf8")) as List);
	if (lists.length === 0) throw new Error(`${from} has no fixtures.json.`);
	const joined: List = {
		inventory: lists[0]?.inventory,
		fixtures: lists.flatMap((l) => l.fixtures),
		places: Object.assign({}, ...lists.map((l) => l.places)),
	};
	const versions = new Set(lists.map((l) => JSON.stringify(l.inventory)));
	const names = joined.fixtures.flatMap((f) => [f.id, f.file]);
	if (versions.size > 1 || new Set(names).size !== names.length) {
		throw new Error(`${from}: its lists are for different inventories, or name a page twice.`);
	}
	const to = `${APP}/rebuilt`;
	rmSync(to, { recursive: true, force: true });
	mkdirSync(`${to}/fixtures`, { recursive: true });
	for (const f of joined.fixtures) {
		if (!/^[\w.-]+$/.test(f.file))
			throw new Error(`${from}: "${f.file}" is not a plain file name.`);
		copyFileSync(`${from}/fixtures/${f.file}`, `${to}/fixtures/${f.file}`);
	}
	writeFileSync(`${to}/fixtures.json`, `${JSON.stringify(joined, null, "\t")}\n`);
	console.log(
		`Took ${joined.fixtures.length} rebuilt pages for ${Object.keys(joined.places).length} places from ${from}.`,
	);
}

const source = readFileSync(SOURCE);
const inventory = JSON.parse(source.toString("utf8")) as Inventory;
const index = readIndex(WHERE);
const pictures = shots(index);
// The places nothing can take a screenshot of: the capture agent's list, beside the pictures.
const noPicture = readNoPicture(WHERE);
const everyCapture = readCaptures(ROOT);
const captures = new Set(everyCapture.keys());
// The capture agent's extra set says which places each of its captures shows, and marks each
// place's own element in the capture (data-capture-place), so it is found whatever its selector.
// The rebuilt pages (captures.ts) are read the same way, after every live capture: they fill in
// only the places no live capture shows.
const rebuilt = readRebuilt(ROOT);
const extra = new Map<string, { fixture: string; pick: string }>();
const atRest = new Set<string>();
const fromMarkup = new Set<string>();
const marked = [...everyCapture.values()].filter((c) => c.places);
for (const capture of [...marked.filter((c) => !c.rebuilt), ...marked.filter((c) => c.rebuilt)]) {
	if (!capture.places) continue;
	const text = readFileSync(`${capture.dir}/${capture.file}`, "utf8");
	for (const place of capture.places) {
		// Marked in this very file (a place inside a nested editor frame is not, and is left out).
		const carries = new RegExp(`data-capture-place="(?:[^"]* )?${place}(?: [^"]*)?"`).test(text);
		// The first capture that carries the mark, unless a later one says it shows the place at rest.
		const shows = Boolean(capture.visible?.includes(place));
		const better = shows && !atRest.has(place) && (!capture.rebuilt || fromMarkup.has(place));
		if (carries && (!extra.has(place) || better)) {
			extra.set(place, { fixture: capture.id, pick: `[data-capture-place~="${place}"]` });
			if (shows) atRest.add(place);
			if (capture.rebuilt) fromMarkup.add(place);
		}
	}
}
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
		.filter((c) => ALL && !listed.has(c.id) && c.types && c.areas)
		.map((c) => ({ id: c.id, section: "global", components: [c.id] })),
];

// What stops the run, and what is only worth knowing.
const wrong: string[] = [];
const notes: string[] = [];
// Places whose screenshot the pages need.
const pictured = new Set<string>();

// The screenshots must have been made from these very places: the same places hash, or failing
// that the same file.
const sha256 = createHash("sha256").update(source).digest("hex");
const from = index.inventory;
const same =
	inventory.placesHash !== undefined
		? from?.placesHash === inventory.placesHash
		: from?.sha256 === sha256;
if (!same) {
	wrong.push(
		`The screenshots were made from other places (version ${from?.version ?? "not recorded"}, ${(from?.placesHash ?? from?.sha256)?.slice(0, 12) ?? "no hash"}); this inventory is version ${inventory.version ?? "not recorded"}, ${(inventory.placesHash ?? sha256).slice(0, 12)}.`,
	);
}

const captured = (v: Variation) => captures.has(v.example?.fixture ?? "");
/** Drawn live at all: from the capture the inventory names, or from the extra set. */
const live = (v: Variation) => captured(v) || extra.has(v.id);
const phone = (v: Variation) =>
	v.platform === "mobile" || (v.example?.fixture ?? "").startsWith("mobile.");
// The reason is shown after "No screenshot: ", so it starts in lower case.
const lower = (reason: string) => reason.charAt(0).toLowerCase() + reason.slice(1);
const where = (id: string, v: Variation): Where => ({
	view: v.screen ?? v.view ?? "",
	...((v.steps ?? []).length > 0 ? { steps: v.steps } : {}),
	...(v.region ? { region: v.region } : {}),
	...(noPicture.reasons[id] ? { noPicture: lower(noPicture.reasons[id] ?? "") } : {}),
});
/** What draws a place live: its capture and which match of its selector there, when captured. */
// A capture made for the place itself (the extra set) comes first: it shows the place as it is
// seen (the Slides arrows in the middle of a deck), where the inventory's capture may not.
const drawn = (v: Variation | undefined) =>
	v && extra.has(v.id)
		? extra.get(v.id)
		: v && captured(v)
			? {
					fixture: v.example?.fixture ?? "",
					pick: v.selector,
					...(v.example?.match ? { match: v.example.match } : {}),
				}
			: {};

/**
 * A state as the inventory names it, in CSS terms, with the way the page holds it on an example:
 * ":hover" with a mark the stylesheet answers to, ":disabled" and "[aria-disabled=true]" with the
 * attribute, ".is-active" with the class.
 */
function state(term: string): State | undefined {
	const pseudo = /^:(hover|active|focus-visible|focus-within|focus)$/.exec(term);
	if (pseudo) return { term, hold: pseudo[1] };
	if (term === ":disabled") return { term, attr: ["disabled", ""] };
	const attr = /^\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]$/.exec(term);
	if (attr) return { term, attr: [attr[1] ?? "", attr[2] ?? ""] };
	const cls = /^\.([\w-]+)$/.exec(term);
	if (cls) return { term, class: cls[1] };
	return undefined;
}

// The states every type shows, in plain CSS: ":disabled" only on an element that can be disabled.
const PLAIN = [":hover", ":active", ":focus-visible"];
const CAN_BE_DISABLED = ["button", "input", "select", "textarea"];
// Obsidian's own state classes, shown on the types the inventory lists them for. The inventory's
// other spellings of disabled ("[disabled]", "[aria-disabled=true]") and ".mobile-tap" are not
// shown: on the page they would only repeat ":disabled" and ":active".
const CLASSES = [".is-active", ".has-active-menu", ".mod-loading", ".is-disabled"];
const tag = (markup: string | undefined) =>
	/^\s*<([a-z0-9-]+)/i.exec(markup ?? "")?.[1]?.toLowerCase();

function types(c: Component): Type[] {
	if (!c.types) {
		wrong.push(`${c.id} does not list its types.`);
		return [];
	}
	// Shown by the first place of the type a desktop capture has, or failing that a phone one.
	const exampleOf = (id: string) => {
		const of = c.variations.filter((v) => v.type === id && captured(v));
		return of.find((v) => !phone(v)) ?? of[0];
	};
	return c.types.map((t): Type => {
		const example = exampleOf(t.id);
		// A type no capture shows is drawn from the inventory's own markup for it, put where an
		// element of the same kind sits in a capture (a button where a button is).
		const host = example
			? undefined
			: c.types
					?.filter((o) => tag(o.markup) === tag(t.markup))
					.map((o) => exampleOf(o.id))
					.find(Boolean);
		if (!example && !(host && t.markup)) {
			wrong.push(`${c.id}, type "${t.name}": no capture shows it and it has no markup to draw.`);
		} else if (!example) {
			notes.push(
				`${c.id}, type "${t.name}": no capture shows a place of it, so it is drawn from the inventory's markup (${t.markup}) where "${host?.name}" sits.`,
			);
		}
		const listed = new Set((t.states ?? []).map((s) => s.state));
		const terms = [
			...PLAIN,
			...(CAN_BE_DISABLED.includes(tag(t.markup) ?? "") ? [":disabled"] : []),
			...CLASSES.filter((cls) => listed.has(cls)),
		];
		return {
			id: `${c.id}.${t.id}`,
			name: t.name,
			selector: t.selector,
			...drawn(example ?? host),
			...(example ? { place: `${c.id}/${example.id}` } : {}),
			...(!example && host && t.markup ? { markup: t.markup } : {}),
			states: terms.flatMap((term) => state(term) ?? []),
		};
	});
}

function places(c: Component): Place[] {
	// The parts of Obsidian in the order of the app, and each one's own parts in order.
	const order = new Map(
		(c.areas ?? []).flatMap((a, i) => [
			[a.area, i * 1000] as [string, number],
			...(a.subAreas ?? []).map(
				(s, j) => [`${a.area}\n${s}`, i * 1000 + j + 1] as [string, number],
			),
		]),
	);
	const at = (v: Variation) =>
		order.get(`${v.area}\n${v.subArea}`) ?? order.get(v.area ?? "") ?? Number.MAX_SAFE_INTEGER;
	const all = c.variations.map((v): Place => {
		const id = `${c.id}/${v.id}`;
		if (!v.label && !v.name) wrong.push(`${id} has no name.`);
		if (!v.area) wrong.push(`${id} ("${v.name}") does not say which part of Obsidian it is in.`);
		else if (!order.has(v.area))
			wrong.push(`${id}: its part of Obsidian, "${v.area}", is not in the list of areas.`);
		if (!live(v)) notes.push(`${id} ("${v.name}") has no live element: no capture shows it.`);
		pictured.add(id);
		const others = (list: string[] | undefined) =>
			(list ?? []).flatMap((other): Also[] => {
				const otherId = other.includes("/") ? other : `${c.id}/${other}`;
				const found = everyPlace.get(otherId);
				if (!found?.name) {
					wrong.push(`${id} also changes "${otherId}", which the inventory does not name.`);
					return [];
				}
				pictured.add(otherId);
				return [{ place: otherId, name: found.name, where: where(otherId, found) }];
			});
		const also = others(v.alsoChanges);
		const alsoInMainWindow = others(v.alsoChangesInMainWindow);
		const box = v.example?.box;
		return {
			id,
			name: v.label ?? v.name ?? "",
			...(v.name && v.name !== v.label ? { title: v.name } : {}),
			selector: v.selector,
			...drawn(v),
			area: v.area ?? "",
			...(v.subArea && v.subArea !== v.area ? { subarea: v.subArea } : {}),
			...(phone(v) ? { phone: true } : {}),
			...(captured(v) && !extra.has(v.id) && Array.isArray(box) && box.length === 4
				? { size: [box[2] ?? 0, box[3] ?? 0] as [number, number] }
				: {}),
			...(also.length > 0 ? { also } : {}),
			...(alsoInMainWindow.length > 0 ? { alsoInMainWindow } : {}),
			where: where(id, v),
		};
	});
	const position = new Map(c.variations.map((v) => [`${c.id}/${v.id}`, at(v)]));
	return all.toSorted((a, b) => (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0));
}

/**
 * The parts of Obsidian a page shows whole (habitats/<page>.json): which container each part is,
 * and, where the captures of its places differ, which capture each demo of it is drawn from. A
 * part's places go to the demo drawn from their own capture; a place whose capture has no demo
 * gets one, with the part's container.
 */
interface Habitat {
	area: string;
	subarea?: string;
	container: string;
	trim?: string;
	style?: string;
	demos?: {
		fixture: string;
		container?: string;
		trim?: string;
		style?: string;
		grafts?: Graft[];
		/** Captures whose places are in this demo too, found by their selector. */
		also?: string[];
	}[];
}
function demos(id: string, all: Place[]): Demo[] {
	const file = `${APP}/habitats/${id}.json`;
	if (!existsSync(file)) return [];
	const out: Demo[] = [];
	for (const part of JSON.parse(readFileSync(file, "utf8")) as Habitat[]) {
		const here = all.filter(
			(p) => p.area === part.area && (p.subarea ?? "") === (part.subarea ?? ""),
		);
		const at = `${part.area}${part.subarea ? ` > ${part.subarea}` : ""}`;
		if (here.length === 0)
			wrong.push(`habitats/${id}.json: "${at}" has no places in the inventory.`);
		const listed = part.demos ?? [];
		const covered = new Set(
			listed.flatMap((d) => [
				d.fixture,
				...(d.also ?? []),
				...(d.grafts ?? []).flatMap((g) => g.fixture ?? []),
			]),
		);
		// A place whose capture no demo names gets a demo of its own capture.
		const own = [...new Set(here.map((p) => p.fixture ?? ""))].filter((f) => f && !covered.has(f));
		for (const d of [
			...listed,
			...own.map((fixture) => ({ fixture }) as NonNullable<Habitat["demos"]>[number]),
		]) {
			const items = here.flatMap((p): Demo["items"] => {
				const found = {
					place: p.id,
					pick: p.pick ?? p.selector,
					...(p.match ? { match: p.match } : {}),
				};
				if (p.fixture === d.fixture) return [found];
				const graft = (d.grafts ?? []).findIndex((g) => g.fixture === p.fixture);
				if (graft >= 0) return [{ ...found, graft }];
				if (d.also?.includes(p.fixture ?? ""))
					return [{ place: p.id, pick: p.selector, first: true }];
				return [];
			});
			if (items.length === 0) {
				wrong.push(`habitats/${id}.json: "${at}", the demo from ${d.fixture} has no places.`);
				continue;
			}
			const slug = at
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, "-")
				.replace(/^-|-$/g, "");
			out.push({
				id: `${slug}-${out.filter((o) => o.id.startsWith(`${slug}-`)).length + 1}`,
				area: part.area,
				...(part.subarea ? { subarea: part.subarea } : {}),
				fixture: d.fixture,
				container: d.container ?? part.container,
				...((d.trim ?? part.trim) ? { trim: d.trim ?? part.trim } : {}),
				...((d.style ?? part.style) ? { style: d.style ?? part.style } : {}),
				...(d.grafts ? { grafts: d.grafts } : {}),
				items,
			});
		}
		for (const p of here) {
			if (!p.fixture) wrong.push(`${p.id}: it is in "${at}" but no capture shows it.`);
		}
	}
	return out;
}

/**
 * The demos of the generic kinds of button, shown first on a page (habitats/<page>.defaults.json).
 * Each entry is one small demo: one kind where it normally sits, or several kinds together (the
 * plain, main-action and destructive buttons in one row of buttons). The first kind's capture is
 * the demo's own; the others are brought into it beside the first.
 */
interface Default {
	types: string[];
	container?: string;
	trim?: string;
	around?: number;
	style?: string;
}
const BESIDE = ":has(> [data-mw-item])";
// A kind shown on its own: what it sits in, made only as wide as what is in it.
const SNUG = `${BESIDE} { width: max-content !important; min-width: 0 !important; max-width: none !important; flex: none !important; }`;
function defaults(id: string, kinds: Type[]): Demo[] {
	const file = `${APP}/habitats/${id}.defaults.json`;
	if (!existsSync(file)) return [];
	const byKind = new Map(kinds.map((t) => [t.id, t]));
	const out: Demo[] = [];
	for (const entry of JSON.parse(readFileSync(file, "utf8")) as Default[]) {
		const [host, ...rest] = entry.types.map((t) => byKind.get(t));
		if (!host?.fixture || rest.some((t) => !t)) {
			wrong.push(
				`habitats/${id}.defaults.json: ${entry.types.join(", ")}: not all are kinds a capture shows.`,
			);
			continue;
		}
		const grafts: Graft[] = [];
		const items: Demo["items"] = [
			{
				place: host.id,
				pick: host.pick ?? host.selector,
				...(host.match ? { match: host.match } : {}),
			},
		];
		for (const t of rest as Type[]) {
			if (t.markup) {
				grafts.push({ markup: t.markup, into: BESIDE });
				items.push({ place: t.id, pick: "body > *", graft: grafts.length - 1 });
			} else {
				grafts.push({ fixture: t.fixture ?? "", into: BESIDE });
				items.push({
					place: t.id,
					pick: t.pick ?? t.selector,
					...(t.match ? { match: t.match } : {}),
					graft: grafts.length - 1,
				});
			}
		}
		out.push({
			id: `defaults-${out.length + 1}`,
			area: "Defaults",
			fixture: host.fixture,
			container: entry.container ?? BESIDE,
			...(entry.trim ? { trim: entry.trim } : {}),
			...(entry.around ? { around: entry.around } : {}),
			...((entry.style ?? (rest.length === 0 ? SNUG : "")) ? { style: entry.style ?? SNUG } : {}),
			...(grafts.length > 0 ? { grafts } : {}),
			types: true,
			items,
		});
	}
	return out;
}

const written: [file: string, page: Page][] = [];
for (const p of pages) {
	const components = p.components.flatMap((id) => byId.get(id) ?? []);
	if (components.length === 0) continue;
	// The page's title is the inventory's: the name its components share, or the one component's.
	const title = components[0]?.group ?? components[0]?.name ?? p.id;
	const all = components.flatMap(places);
	const kinds = components.flatMap(types);
	const shown = [...defaults(p.id, kinds), ...demos(p.id, all)];
	written.push([
		`${APP}/pages/${p.id}.json`,
		{
			id: p.id,
			title,
			section: p.section,
			types: kinds,
			places: all,
			...(shown.length > 0 ? { demos: shown } : {}),
		},
	]);
}
// A missing screenshot stops the run, except for the places on the capture agent's list of those
// nothing can take a screenshot of: they say why instead.
if (Object.keys(noPicture.reasons).length > 0 && noPicture.placesHash !== inventory.placesHash) {
	wrong.push("The list of places with no screenshot (no-picture.json) was made for other places.");
}
for (const id of Object.keys(noPicture.reasons)) {
	if (!everyPlace.has(id))
		wrong.push(`no-picture.json lists "${id}", which the inventory does not have.`);
}
for (const id of pictured) {
	const shot = pictures[id];
	if (!noPicture.reasons[id] && (!shot || !existsSync(`${WHERE}/${shot.file}`))) {
		wrong.push(`${id} ("${everyPlace.get(id)?.name}") has no screenshot.`);
	}
}
const agreedIds = Object.keys(rebuilt.places);
if (agreedIds.length > 0) {
	if (rebuilt.inventory?.placesHash !== inventory.placesHash) {
		wrong.push(
			`The rebuilt pages were made for other places (version ${rebuilt.inventory?.version ?? "not recorded"}); this inventory is version ${inventory.version ?? "not recorded"}.`,
		);
	}
	for (const id of agreedIds) {
		if (![...everyPlace.keys()].some((known) => known.endsWith(`/${id}`)))
			wrong.push(`The rebuilt pages list "${id}", which the inventory does not have.`);
	}
	const drawnFrom = agreedIds.filter((id) => fromMarkup.has(id));
	const live = agreedIds.filter((id) => extra.has(id) && !fromMarkup.has(id));
	const bare = agreedIds.filter((id) => !extra.has(id));
	notes.unshift(
		`${agreedIds.length} places have no live capture and a page rebuilt by the SME. ${drawnFrom.length} are drawn from that rebuilt markup: ${drawnFrom.join(", ") || "none"}.`,
	);
	if (live.length > 0)
		notes.unshift(`On that list but shown by a live capture, which is used: ${live.join(", ")}.`);
	if (bare.length > 0)
		notes.unshift(`On that list with no markup to draw, so no live button: ${bare.join(", ")}.`);
}

if (wrong.length > 0) {
	const shown =
		wrong.length > 60 ? [...wrong.slice(0, 60), `… and ${wrong.length - 60} more`] : wrong;
	const list = `(${wrong.length}):\n  ${shown.join("\n  ")}`;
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
	const live = page.places.filter((x) => x.fixture).length;
	console.log(
		`${page.id} ("${page.title}"): ${page.types.length} types (${page.types.filter((t) => t.fixture).length} with a live example), ${page.places.length} rows (${live} with a live element) in ${new Set(page.places.map((x) => x.area)).size} parts of Obsidian.`,
	);
}
if (wrong.length === 0) {
	const without = [...pictured].filter((id) => noPicture.reasons[id]).length;
	console.log(
		`Of the ${pictured.size} places the pages name, ${pictured.size - without} have their screenshot in ${WHERE} and ${without} are on the list of those with none.`,
	);
}
if (notes.length > 0) {
	const shown =
		notes.length > 12 ? [...notes.slice(0, 12), `… and ${notes.length - 12} more`] : notes;
	console.log(`\nWorth knowing (${notes.length}):\n  ${shown.join("\n  ")}`);
}

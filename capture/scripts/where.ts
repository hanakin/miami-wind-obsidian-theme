// "Where is it" pictures for the workbench: clean shots of Obsidian's own look (no theme, dark, device
// scale 2), and for each placement of a component the red ring to draw around exactly that element.
// Always the whole window (the whole screen on phone and tablet); Settings open in their own window.
// Places on the same screen share one image.
// Usage: bun run capture:where [--component <id>]... [--only <component/placement prefix>]... [--ids <JSON list of places>] [--live] [--input <workbench-components.json>] [--out <dir>] [--preview <dir>] [--plan]
//   [--pair <index.json> --theme <dir with theme.css and manifest.json>]
// --pair takes each place of a default-look index again, in the capture it was taken in, twice at the
// same moment: in the default look, then in the theme. Both go to <out>/<theme version>/; the
// theme's ring is the place's "theme" entry, and its crop fits both.
// Runs the scenes the fixtures come from in its own isolated Obsidian (CAPTURE_INSTANCE=where-app) and
// touches no fixture. Output: <out>/<Obsidian version>/ (default <work dir>/where): <screen>.png and
// index.json. Not committed. --preview also writes each place with its ring drawn, to check by eye.
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import optimise, { init as initOxipng } from "@jsquash/oxipng/optimise.js";
import { type CDPSession, chromium, type Page } from "playwright";
import type { AppInventory, CommandResult } from "./discover.ts";
import { closeExtraPages, pageFor, restoreLayout, snapshotLayout } from "./discover.ts";
import { install, makeCtx, resetUi } from "./engine.ts";
import { close, launch, leaveMobile, verifyIsolation, WORK } from "./obsidian.ts";
import { allScenes, CAPTURE } from "./plan.ts";
import { buttonScenes } from "./scenes-buttons.ts";
import type { ItemDef, Scene, Target } from "./types.ts";

const SCALE = 2;
const RED = "#ff0000";
/** The main window: big enough for every panel, small enough that a panel is not tiny in it. */
const WINDOW: [number, number] = [1400, 900];
const POPUPS = ".modal:not(.mod-settings), .menu, .popover, .prompt, .suggestion-container";
/** Notices close on a timer: put back any the look switch outlasted, as they were. */
const KEEP_NOTICES =
	"window.__notices = [...document.querySelectorAll('.notice')].map((n) => [n, n.parentElement, n.nextSibling, n.parentElement?.parentElement])";
const RESTORE_NOTICES =
	"for (const [n, parent, next, outer] of window.__notices ?? []) { if (parent && !parent.isConnected) outer?.appendChild(parent); if (!n.isConnected && parent?.isConnected) parent.insertBefore(n, next?.isConnected ? next : null); }";

/** What a place is shown in, to orient: the innermost dialog, popup, bar or pane around it. */
const CONTAINERS = [
	".modal",
	".prompt",
	".menu",
	".popover",
	".suggestion-container",
	".notice",
	".mobile-toolbar",
	".mobile-navbar",
	".workspace-tab-header-container",
	".titlebar",
	".status-bar",
	".workspace-ribbon",
	".workspace-drawer",
	".workspace-sidedock-vault-profile",
	".workspace-leaf",
	".community-modal",
].join(", ");
/** When that is most of the window: the part of it around the place, if there is one. */
const SECTIONS = [
	".view-header",
	".metadata-container",
	".bases-toolbar",
	".callout",
	"pre",
	"table",
	".cm-embed-block",
	".internal-embed",
	".canvas-node",
	".canvas-controls",
	".canvas-card-menu",
	".canvas-menu",
	".graph-controls",
	".pdf-toolbar",
	".document-search-container",
	".mobile-toolbar",
	".mobile-navbar",
	".tab-switcher-header, .mobile-tab-switcher-header",
	".modal-header",
	".vertical-tab-content-container",
	".vertical-tab-header",
	".community-modal-sidebar",
	".community-modal-details",
	".setting-item",
	".search-result",
	".tree-item",
	".nav-header",
	".workspace-drawer-header",
	".workspace-drawer-ribbon",
	".starter-screen .vault-list, .starter-screen .open-vault-options",
	".slides-container",
].join(", ");
/** The ring, in CSS px: red, with a thin white edge on both sides. */
const RING = { red: 2.5, edge: 0.5 };
const px = (v: number) => Math.round(v * SCALE);
/** In a page: an element's name and classes, states aside. */
const SIGNATURE =
	'const sig = (e) => e.localName + "." + [...e.classList].filter((c) => !/^(is|has)-|^mod-(hover|focus)|^(tappable|mobile-tap)$/.test(c)).sort().join(".");';
/** In a page: a note card's editor on a canvas is a frame, whose document has no .canvas-node-content. */
const IN_FRAME =
	'const inFrame = (sel) => sel.replace(/^\\.canvas-node-content(\\.markdown-embed)?/, ".mod-inside-iframe");';
/** In a page: every scroll position and the amount of text, to tell whether a shot still holds. */
const LAYOUT =
	"JSON.stringify([document.body.innerText.length, [...document.querySelectorAll('*')].filter((e) => e.scrollTop || e.scrollLeft).map((e) => [Math.round(e.scrollTop), Math.round(e.scrollLeft)])])";
const INPUT = join(
	homedir(),
	"Holocron/Other/Obsidian/LLM/wiki/Obsidian SME Knowledge/workbench-components.json",
);

const args = (name: string) =>
	process.argv.flatMap((a, i) => (process.argv[i - 1] === name ? [a] : []));
const input = args("--input")[0] ?? INPUT;
const components = args("--component").length ? args("--component") : ["button"];
const only = args("--only");
const outRoot = args("--out")[0] ?? join(WORK, "where");
const previewDir = args("--preview")[0];
const pairPath = args("--pair")[0];
const pair = pairPath
	? (JSON.parse(readFileSync(pairPath, "utf8")) as {
			places: Record<string, { capture: string; takenIn?: string; box: number[] }>;
		})
	: undefined;
const themeDir = args("--theme")[0];
const themeManifest = themeDir
	? (JSON.parse(readFileSync(join(themeDir, "manifest.json"), "utf8")) as {
			name: string;
			version: string;
		})
	: undefined;
const themeCss = themeDir ? readFileSync(join(themeDir, "theme.css"), "utf8") : "";
if (!!pair !== !!themeManifest) throw new Error("--pair and --theme go together");
/** Take places from the extra button scenes alone, where they have one. */
const liveOnly = process.argv.includes("--live");
const idsFile = args("--ids")[0];
const wantedIds = idsFile
	? new Set(JSON.parse(readFileSync(idsFile, "utf8")) as string[])
	: undefined;

interface Variation {
	id: string;
	selector: string;
	ownSelector?: boolean;
	alsoChanges?: string[];
	stableAlsoChanges?: string[];
	needsCapture?: string;
	example?: {
		fixture?: string | null;
		match?: number | null;
		box?: number[];
		viewport?: number[];
		label?: string;
		html?: string;
	};
	label?: string;
	area?: string;
	subArea?: string;
}
interface Placement {
	id: string;
	/** The example: querySelectorAll(selector)[match] in this capture. */
	capture: string;
	match: number;
	selector: string;
	label: string;
	/** The example's own opening tag: its name and classes must be the live element's. */
	tag: string;
	box: number[] | null;
	viewport: number[] | null;
	/** The selector matches no other place: its one match is the element, whatever its text says now. */
	own: boolean;
	/** Where the list says it is: "area > part". */
	on: string;
	/** Why the list says a picture has to come from the live app. */
	needs: string;
	/** Fixtures that show it, the list's own example first. */
	fixtures: string[];
	tried: Set<string>;
	/** Extra button scenes that show it: the element in each. */
	live: Map<string, Target | { within: Target }>;
}
interface Screen {
	file: string;
	/** The image's size in its own pixels. */
	size: number[];
	window: number[];
	bytes: number;
}
interface Picture {
	/** The clean image (screens), and the ring to draw on it, all in the image's own pixels. */
	screen: string;
	/** The middle of the ring's line: x, y, width, height, and its corner radius. */
	circle: number[];
	/** What to show around it: the whole panel, dialog, bar or page it is in, with a margin. */
	crop: number[];
	round: number;
	/** Space between the element's own paint and the ring, in image pixels (smaller where something is close). */
	clear: number;
	/** How many sampled points of the line still lie on something else: 0 unless nothing fits. */
	touches: number;
	/** The element's box. */
	box: number[];
	/** The example as the component list names it: querySelectorAll(selector)[match] in this capture. */
	capture: string;
	selector: string;
	match: number;
	label: string;
	/** The capture whose scene the picture was taken in, when it is not the example's. */
	takenIn?: string;
	/** In a paired run: the same place in the theme, taken at the same moment. */
	theme?: {
		screen: string;
		circle: number[];
		round: number;
		clear: number;
		touches: number;
		box: number[];
		label: string;
		/** A window no theme reaches (the vault chooser): the same look as without one. */
		unthemed?: true;
	};
	/** Set when the element only shows on hover and the picture holds that state. */
	revealedBy?: "hover";
}

await initOxipng(
	await WebAssembly.compile(
		readFileSync(
			Bun.resolveSync("@jsquash/oxipng/codec/pkg/squoosh_oxipng_bg.wasm", import.meta.dir),
		),
	),
);
const inputText = readFileSync(input, "utf8");
const file = JSON.parse(inputText) as {
	generated?: string;
	version?: string;
	hash?: string;
	placesHash?: string;
	components: { id: string; variations: Variation[] }[];
};
const unknown = components.filter((c) => !file.components.some((x) => x.id === c));
if (unknown.length) throw new Error(`not in ${input}: ${unknown.join(", ")}`);

const skipped: { id: string; reason: string }[] = [];
const todo: Placement[] = [];
const all = new Map<string, Variation>(
	file.components.flatMap((c) => c.variations.map((v) => [`${c.id}/${v.id}`, v] as const)),
);
// The wanted components' places, and every place their selectors also change.
const ids = new Set(
	file.components
		.filter((c) => components.includes(c.id))
		.flatMap((c) =>
			c.variations.flatMap((v) => [
				`${c.id}/${v.id}`,
				...[...(v.alsoChanges ?? []), ...(v.stableAlsoChanges ?? [])].map((a) =>
					a.includes("/") ? a : `${c.id}/${a}`,
				),
			]),
		),
);
for (const id of pair ? Object.keys(pair.places).sort() : [...ids].sort()) {
	if (only.length && !only.some((p) => id.startsWith(p))) continue;
	if (wantedIds && !wantedIds.has(id)) continue;
	const v = all.get(id);
	if (!v) throw new Error(`not in the list: ${id}`);
	todo.push({
		id,
		capture: v.example?.fixture ?? "",
		match: v.example?.match ?? 0,
		selector: v.selector,
		label: v.example?.label ?? "",
		tag: v.example?.html?.match(/^<[^>]+>/)?.[0] ?? "",
		box: v.example?.box ?? null,
		viewport: v.example?.viewport ?? null,
		own: v.ownSelector === true || !id.startsWith("button/"),
		on: `${v.area ?? ""} > ${v.subArea ?? ""}`,
		needs: v.needsCapture ?? "",
		fixtures: v.example?.fixture ? [v.example.fixture] : [],
		tried: new Set(),
		live: new Map(),
	});
}
await addFixtures();
// Where the extra set was captured, its list says which of the items show a place.
const buttonList = existsSync(`${CAPTURE}fixtures-buttons.json`)
	? (
			JSON.parse(readFileSync(`${CAPTURE}fixtures-buttons.json`, "utf8")) as {
				places: Record<string, string[]>;
			}
		).places
	: {};
for (const item of buttonScenes().flatMap((scene) => scene.items)) {
	const matching = item.auto ? new RegExp(item.auto) : undefined;
	for (const p of todo) {
		const id = p.id.replace("button/", "");
		const target = item.places?.[id];
		if (target === undefined && !matching?.test(id)) continue;
		if (target === undefined && buttonList[id] && !buttonList[id].includes(item.id)) continue;
		// Automatic ones look inside the item's target only.
		p.live.set(item.id, target ?? { within: item.target });
		p.fixtures.push(item.id);
	}
}

// Their own examples hold the export dialog loading, an edited formula, another popover and a footnote.
for (const p of todo)
	if (
		[
			"qc.gap.button-loading",
			"qc.gap.formula-status",
			"qc.bases.group-menu",
			"popover.footnote",
		].includes(p.capture) &&
		p.fixtures.length > 1
	)
		p.fixtures = p.fixtures.filter((f) => f !== p.capture);

// Paired: the very capture the default picture was taken in, nothing else.
if (pair)
	for (const p of todo) {
		const was = pair.places[p.id];
		p.fixtures = was ? [was.takenIn ?? was.capture] : [];
	}

if (liveOnly)
	for (const p of todo) if (p.live.size) p.fixtures = p.fixtures.filter((f) => p.live.has(f));

/** Captures of the same button that are not the screen the list names (pick checks the rest). */
function otherScreen(p: Placement, fixture: string): boolean {
	const any = (re: RegExp) => re.test(fixture);
	if (any(/^qc\.media\.|^qc\.gap\.formula-status$/)) return true;
	if (any(/^(inwindow|extra\.community)\./) && /^Settings >/.test(p.on)) return true;
	if (any(/\.settings-page$/) && /Settings window$/.test(p.on)) return true;
	return any(/^mobile\.\w+\.bases/) && !/ > .*(Base|base)/.test(p.on);
}

/** Every fixture that shows the place: its selector, tag and label on an element seen live. */
async function addFixtures(): Promise<void> {
	const entries = (
		JSON.parse(readFileSync(`${CAPTURE}fixtures.json`, "utf8")) as {
			fixtures: { id: string; file: string; variantOf?: string }[];
		}
	).fixtures.filter((f) => !f.variantOf);
	// Kept between runs: the answer only depends on the fixtures and on what is asked.
	const asks = todo.map((p) => [p.selector, p.label, p.tag, p.own] as const);
	const key = new Bun.CryptoHasher("sha256")
		.update(readFileSync(`${CAPTURE}fixtures.json`))
		.update(JSON.stringify(asks))
		.digest("hex")
		.slice(0, 20);
	const cache = join(WORK, "where-app-cache", `${key}.json`);
	let shows: number[][];
	if (existsSync(cache)) shows = JSON.parse(readFileSync(cache, "utf8")) as number[][];
	else {
		shows = await scan(
			entries.map((e) => e.file),
			asks,
		);
		mkdirSync(join(WORK, "where-app-cache"), { recursive: true });
		writeFileSync(cache, JSON.stringify(shows));
	}
	shows.forEach((hits, k) => {
		const id = entries[k]?.id ?? "";
		for (const i of hits) {
			const p = todo[i];
			// A selector other places share also matches their buttons, on other screens.
			if (p?.own && !p.fixtures.includes(id) && !otherScreen(p, id)) p.fixtures.push(id);
		}
	});
}

/** Per fixture file, which of the asked places it shows. */
async function scan(
	files: string[],
	asks: (readonly [string, string, string, boolean])[],
): Promise<number[][]> {
	// The classes a selector needs outside :not(), :is() and :has(): a page without one cannot match.
	const bare = (sel: string) => {
		let s = sel;
		for (let before = ""; before !== s; ) {
			before = s;
			s = s.replace(/:[a-z-]+\([^()]*\)/g, "");
		}
		return [...s.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1] ?? "");
	};
	const needs = asks.map(([sel]) => bare(sel));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.evaluate(`window.asks = ${JSON.stringify(asks)};`);
		const out: number[][] = [];
		for (const f of files) {
			const html = readFileSync(`${CAPTURE}fixtures/${f}`, "utf8");
			const words = new Set(html.match(/[_a-zA-Z][\w-]*/g) ?? []);
			const maybe = needs.flatMap((n, i) => (n.every((c) => words.has(c)) ? [i] : []));
			out.push(
				maybe.length
					? ((await page.evaluate(
							`((html, maybe) => {
								const d = new DOMParser().parseFromString(html, html.startsWith("<?xml") ? "application/xhtml+xml" : "text/html");
								const name = (e) => (e.getAttribute("aria-label") || e.textContent || "").trim();
								${SIGNATURE}
								const t = document.createElement("template");
								return maybe.filter((i) => {
									const [sel, label, tag, own] = window.asks[i];
									let list;
									try { list = d.querySelectorAll(sel); } catch { return false; }
									if (!list.length) return false;
									t.innerHTML = tag;
									const want = t.content.firstElementChild ? sig(t.content.firstElementChild) : "";
									return [...list].some((e) => e.hasAttribute("data-capture-seen") && !e.closest("[data-capture-placeholder]") && (!want || sig(e) === want) && (own || !label || name(e) === label || (label.length >= 40 && name(e).startsWith(label))));
								});
							})(${JSON.stringify(html)}, ${JSON.stringify(maybe)})`,
						)) as number[])
					: [],
			);
		}
		return out;
	} finally {
		await browser.close();
	}
}

const checklist = JSON.parse(readFileSync(`${CAPTURE}checklist.json`, "utf8")) as {
	inventory: AppInventory;
	commands: CommandResult[];
};
/** The last shot of the screen as it now is; a scroll, steps or a forced hover since drop it. */
const taken: { item?: string; page?: Page; shot?: Buffer; state?: string } = {};
const takenThemed: typeof taken = {};
const pictures: Record<string, Picture> = {};
const screens: Record<string, Screen> = {};
const errors = new Map<string, string[]>();
const fail = (p: Placement, fixture: string, why: string): void => {
	errors.set(p.id, [...(errors.get(p.id) ?? []), `${fixture}: ${why}`]);
};
let version = "";
let outDir = "";

// A fixture's pass and place in the scene list, so a stand-in is taken from the same kind of window.
const scenesFor = (layout: unknown): Scene[] => [
	...buttonScenes(),
	...allScenes(checklist.inventory, checklist.commands, () => layout),
];
const planned = scenesFor({});
const sceneOf = new Map(planned.flatMap((s) => s.items.map((i) => [i.id, s] as const)));
const kind = (s: Scene | undefined) => s?.mobile ?? "desktop";
for (const p of todo) {
	const home = kind(sceneOf.get(p.fixtures[0] ?? ""));
	// Scenes that need a window on the desktop are left out: nothing opens on the screen.
	p.fixtures = p.fixtures.filter((f) => {
		const s = sceneOf.get(f);
		return !!s && !s.windowed && !s.noPointer && kind(s) === home;
	});
}

if (process.argv.includes("--plan")) {
	for (const mode of ["desktop", "phone", "tablet"] as const) {
		const mine = todo.filter((p) => kind(sceneOf.get(p.fixtures[0] ?? "")) === mode);
		const c = cover(mine);
		const shown = new Set([...c.values()].flat());
		console.log(`${mode}: ${shown.size} of ${mine.length} places, in ${c.size} captures`);
	}
	const none = todo.filter((p) => !p.fixtures.length);
	console.log(`no capture: ${none.length}`);
	for (const p of none) console.log(`  ${p.id}: ${p.needs}`);
	process.exit(0);
}

for (const mode of ["desktop", "phone", "tablet"] as const) {
	const mine = todo.filter((p) => kind(sceneOf.get(p.fixtures[0] ?? "")) === mode);
	if (mine.length) await runPass(mode, mine);
}
for (const p of todo)
	if (!pictures[p.id])
		skipped.push({
			id: p.id,
			reason: [p.needs, ...(errors.get(p.id) ?? (p.fixtures.length ? [] : ["no capture shows it"]))]
				.filter(Boolean)
				.join("; "),
		});

if (!outDir) throw new Error("nothing was captured");
const indexPath = join(outDir, "index.json");
// A partial run (--only, --component) keeps the other places' pictures; a full one drops the
// pictures of places the component list no longer has.
const partial = only.length > 0 || !!wantedIds || args("--component").length > 0;
const before =
	partial && existsSync(indexPath)
		? (JSON.parse(readFileSync(indexPath, "utf8")) as {
				screens: typeof screens;
				places: typeof pictures;
				skipped: typeof skipped;
			})
		: { screens: {}, places: {}, skipped: [] };
const attempted = new Set([...todo.map((p) => p.id), ...skipped.map((s) => s.id)]);
const byId = <T>(o: Record<string, T>) =>
	Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
const places = byId({
	...Object.fromEntries(
		Object.entries(before.places)
			.filter(([id]) => !attempted.has(id) && all.has(id))
			.map(([id, p]) => [id, { ...p, selector: all.get(id)?.selector ?? p.selector }]),
	),
	...pictures,
});
const used = new Set(
	Object.values(places).flatMap((p) => [p.screen, ...(p.theme ? [p.theme.screen] : [])]),
);
const keptScreens = byId(
	Object.fromEntries(
		Object.entries({ ...before.screens, ...screens }).filter(([id]) => used.has(id)),
	),
);
const index = {
	schema: 2,
	obsidianVersion: version,
	look: themeManifest
		? `${themeManifest.name} ${themeManifest.version}, dark`
		: "default Obsidian: no theme, dark",
	...(themeManifest
		? {
				theme: {
					name: themeManifest.name,
					version: themeManifest.version,
					sha256: new Bun.CryptoHasher("sha256").update(themeCss).digest("hex"),
				},
				pairedWith: pairPath,
			}
		: {}),
	generated: new Date().toISOString(),
	/** The component list the pictures were taken from. */
	inventory: {
		file: input,
		version: file.version ?? null,
		hash: file.hash ?? null,
		/** What the pictures depend on: match them on this. */
		placesHash: file.placesHash ?? null,
		generated: file.generated ?? null,
		sha256: new Bun.CryptoHasher("sha256").update(inputText).digest("hex"),
	},
	deviceScale: SCALE,
	/** How to draw a place's ring on its screen, in image pixels. */
	ring: {
		shape: "rounded rectangle: circle is the middle of its line, round its corner radius",
		edge: { color: "#ffffff", width: px(RING.red + 2 * RING.edge) },
		line: { color: RED, width: px(RING.red) },
		order: "edge first, line over it; no fill",
		overflow: "it can reach past the image's edge by up to 24 px: do not clip it there",
	},
	screens: keptScreens,
	places,
	skipped: [
		...before.skipped.filter((s) => !attempted.has(s.id) && all.has(s.id)),
		...skipped,
	].sort((a, b) => a.id.localeCompare(b.id)),
};
writeFileSync(indexPath, `${JSON.stringify(index, null, "\t")}\n`);
const kept = new Set(Object.values(keptScreens).map((x) => x.file));
for (const name of readdirSync(outDir))
	if (name.endsWith(".png") && !kept.has(name)) rmSync(join(outDir, name));
const bytes = Object.values(keptScreens).reduce((n, x) => n + x.bytes, 0);
console.log(
	`${outDir}: ${Object.keys(places).length} places on ${Object.keys(keptScreens).length} screens, ${bytes} bytes`,
);
for (const [id, p] of Object.entries(places))
	if (p.touches) console.log(`  ring touches something: ${id} (${p.touches})`);
for (const s of index.skipped) console.log(`  skipped ${s.id}: ${s.reason}`);
// (The browser connections can keep the process alive.)
process.exit(0);

/** The fewest fixtures that show all of these places (each in one it was not tried in yet). */
function cover(places: Placement[]): Map<string, Placement[]> {
	const out = new Map<string, Placement[]>();
	let left = places;
	while (left.length) {
		const shows = new Map<string, Placement[]>();
		for (const p of left)
			for (const f of p.fixtures) if (!p.tried.has(f)) shows.set(f, [...(shows.get(f) ?? []), p]);
		// The list's own example breaks ties.
		const best = [...shows].sort(
			(a, b) =>
				b[1].length +
				b[1].filter((p) => p.capture === b[0]).length / 1e4 -
				(a[1].length + a[1].filter((p) => p.capture === a[0]).length / 1e4),
		)[0];
		if (!best) break;
		out.set(best[0], best[1]);
		const done = new Set(best[1]);
		left = left.filter((p) => !done.has(p));
	}
	return out;
}

async function runPass(mode: "desktop" | "phone" | "tablet", mine: Placement[]): Promise<void> {
	const session = await launch({
		scale: SCALE,
		size: WINDOW,
		...(mode === "desktop" ? {} : { noPointer: true, mobile: mode }),
	});
	try {
		console.log(verifyIsolation(session.pid).join("\n"));
		const main = session.page;
		await install(main);
		await resetUi(main);
		version = (await main.evaluate(
			'require("electron").ipcRenderer.sendSync("version")',
		)) as string;
		if (!themeManifest) {
			outDir = join(outRoot, version);
			mkdirSync(outDir, { recursive: true });
		}
		if (previewDir) mkdirSync(previewDir, { recursive: true });
		if (themeManifest) {
			outDir = join(outRoot, themeManifest.version);
			mkdirSync(outDir, { recursive: true });
			// The released theme, into the throwaway vault (in place of the one the launch copied).
			await main.evaluate(
				`(async () => { const a = app.vault.adapter, d = ".obsidian/themes/" + ${JSON.stringify(themeManifest.name)}; if (!(await a.exists(d))) await a.mkdir(d); await a.write(d + "/theme.css", ${JSON.stringify(themeCss)}); await a.write(d + "/manifest.json", ${JSON.stringify(readFileSync(join(themeDir ?? "", "manifest.json"), "utf8"))}); app.customCss.setTheme(""); await new Promise((r) => setTimeout(r, 500)); })()`,
			);
			await setLook(main, themeManifest.name);
			await setLook(main, "");
		} else await setLook(main, "");
		const layout = await snapshotLayout(main);
		const scenes = scenesFor(layout);
		// Scenes that show many places first, so they share screens; what one does not show is tried
		// in its others.
		for (let round = 0; round < 14; round++) {
			const wanted = cover(mine.filter((p) => !pictures[p.id]));
			if (!wanted.size) break;
			for (const [id, list] of wanted) for (const p of list) p.tried.add(id);
			for (const scene of scenes) {
				if (scene.windowed || scene.noPointer || kind(scene) !== mode) continue;
				if (!scene.items.some((i) => wanted.has(i.id))) continue;
				await restoreLayout(main, layout).catch(() => undefined);
				// A scene that left Settings open (or in the main window) must not stop the next ones.
				await main
					.evaluate(
						"(() => { app.setting?.close?.(); app.vault.setConfig('settingsPopoutWindow', true); })()",
					)
					.catch(() => undefined);
				await Bun.sleep(150);
				try {
					await runScene(scene, await pageFor(session, scene), main, wanted, round < 3);
				} catch (e) {
					const why = (e as Error).message.split("\n")[0] ?? "";
					for (const i of scene.items)
						for (const p of wanted.get(i.id) ?? [])
							if (!pictures[p.id]) fail(p, i.id, `scene ${scene.id}: ${why}`);
				} finally {
					if (scene.teardown) await scene.teardown(makeCtx(main)).catch(() => undefined);
					await closeExtraPages(session, main);
				}
				process.stdout.write(
					`\r${mode} round ${round + 1}: ${Object.keys(pictures).length} pictures `,
				);
			}
			process.stdout.write("\n");
		}
	} finally {
		if (mode !== "desktop") await leaveMobile(session);
		await close(session);
	}
}

/** Replays a scene up to its last wanted item (later items build on earlier ones) and shoots there. */
async function runScene(
	scene: Scene,
	page: Page,
	main: Page,
	wanted: Map<string, Placement[]>,
	strict: boolean,
): Promise<void> {
	await install(page);
	const cdp = await page.context().newCDPSession(page);
	await cdp.send("DOM.enable");
	await cdp.send("CSS.enable");
	try {
		await resetUi(page);
		await scene.setup(makeCtx(page));
		await Bun.sleep(300);
		const items = scene.items.filter((i) => !i.excluded);
		const last = items.findLastIndex((i) => wanted.has(i.id));
		for (const item of items.slice(0, last + 1)) {
			const here = wanted.get(item.id) ?? [];
			try {
				taken.item = undefined;
				await prepare(page, item);
				for (const p of here) await shoot(page, main, cdp, p, item.id, strict);
			} catch (e) {
				const why = (e as Error).message.split("\n")[0] ?? "";
				for (const p of here) if (!pictures[p.id]) fail(p, item.id, why);
			}
			await page.evaluate("cap.clean()").catch(() => undefined);
		}
	} finally {
		await resetUi(page).catch(() => undefined);
		await cdp.detach().catch(() => undefined);
	}
}

/** What captureItem does before its shot: pointer parked, the item's own steps, its target revealed. */
async function prepare(page: Page, item: ItemDef): Promise<void> {
	if (item.before) {
		const mid = (await page.evaluate("Math.round(innerWidth / 2)")) as number;
		await page.mouse.move(mid, 1);
		await item.before(makeCtx(page));
	}
	await page.evaluate(
		`(async () => { const el = await cap.locate(${JSON.stringify(item.target)}, ${!!item.pointer}); if (!el) return; window.__cap.target = el; await cap.reveal(el); if (!${!!item.pointer} && !el.closest(".menu, .popover, .prompt, .suggestion-container")) el.scrollIntoView({ block: "center", inline: "nearest" }); })()`,
	);
	await Bun.sleep(300);
}

interface Found {
	visible: boolean;
	/** Not partly under something (a scrolled pane's edge). */
	whole: boolean;
	why: string;
	box: [number, number, number, number];
	/** The open dialog, menu or popover it is in, if any. */
	popups: [number, number, number, number][];
	/** What it paints itself: its box when that shows, else its icon and text. */
	own: [number, number, number, number][];
	/** Its icon or text alone, for when its box reaches over its neighbors. */
	tight: [number, number, number, number][];
	/** What is drawn around it: icons, text, fields and filled buttons of others. */
	near: [number, number, number, number][];
	label: string;
	window: [number, number];
	/** The panel, dialog, bar or page it lives in. */
	container: [number, number, number, number];
}

/** Switches the look (a theme's name, or "" for none) and waits until every window has it. */
async function setLook(main: Page, name: string): Promise<void> {
	const has = async () => {
		const on = ((await main.evaluate("app.customCss.styleEl.textContent")) as string).trim();
		return name ? on === themeCss.trim() : !on;
	};
	if (await has()) return;
	// (A theme still loading can land after the switch back: checked again after a while.)
	for (let attempt = 0; attempt < 4; attempt++) {
		await main.evaluate(
			`(async () => { app.customCss.setTheme(${JSON.stringify(name)}); for (let i = 0; i < 50; i++) { await new Promise((r) => setTimeout(r, 100)); if (!!app.customCss.styleEl.textContent.trim() === ${!!name}) break; } await new Promise((r) => setTimeout(r, 700)); })()`,
		);
		if (await has()) return;
	}
	throw new Error(`the look did not switch to "${name}"`);
}

/** The ring moved in from the window's edges (its whole line shows), tighter if it has to be. */
function inside(ring: Ring, ww: number, wh: number): Ring {
	// (Half a pixel more: image pixels are rounded.)
	const half = RING.red / 2 + RING.edge + 0.5;
	const [x, y, w, h] = ring.box;
	const x0 = Math.max(x, half);
	const y0 = Math.max(y, half);
	const x1 = Math.min(x + w, ww - half);
	const y1 = Math.min(y + h, wh - half);
	const box: Box = [x0, y0, x1 - x0, y1 - y0];
	return { ...ring, box, round: Math.min(ring.round, box[2] / 2, box[3] / 2) };
}

/** A crop grown to hold the whole ring, line and edge, inside the window. */
function around(crop: Box, ring: Ring, ww: number, wh: number): Box {
	const half = RING.red / 2 + RING.edge;
	const [rx, ry, rw, rh] = ring.box;
	const x0 = Math.max(0, Math.min(crop[0], Math.floor(rx - half)));
	const y0 = Math.max(0, Math.min(crop[1], Math.floor(ry - half)));
	const x1 = Math.min(ww, Math.max(crop[0] + crop[2], Math.ceil(rx + rw + half)));
	const y1 = Math.min(wh, Math.max(crop[1] + crop[3], Math.ceil(ry + rh + half)));
	return [x0, y0, x1 - x0, y1 - y0];
}

/** The container with a margin, at least a size that orients, inside the window. */
function cropOf(f: Found): Box {
	const [ww, wh] = f.window;
	const margin = 16;
	const [minW, minH] = [Math.min(ww, 360), Math.min(wh, 240)];
	let [x, y, w, h] = f.container;
	x -= margin;
	y -= margin;
	w += 2 * margin;
	h += 2 * margin;
	if (w < minW) [x, w] = [x - (minW - w) / 2, minW];
	if (h < minH) [y, h] = [y - (minH - h) / 2, minH];
	// A long strip (a bar across the window) shows small: the part of it around the place, a third of
	// the window wide, inside the strip.
	if (w > 3 * h) {
		const part = Math.max(minW, ww / 3);
		const [bx, , bw] = f.box;
		const mid = bx + bw / 2;
		const left = Math.max(x, Math.min(mid - part / 2, x + w - part));
		[x, w] = [left, Math.min(part, w)];
	}
	const x0 = Math.max(0, Math.min(x, ww - w));
	const y0 = Math.max(0, Math.min(y, wh - h));
	const r = [x0, y0, Math.min(w, ww - x0), Math.min(h, wh - y0)];
	return r.map((v) => Math.round(v)) as Box;
}

/**
 * Exactly the named element: the selector's matches with the example's own tag, classes (state
 * classes aside) and label, then the one nearest to where the fixture had it, or the same match
 * number when that was off screen. Kept in window.__where for the steps that follow.
 */
async function pick(
	page: Page,
	p: Placement,
	strict: boolean,
	fixture: string,
): Promise<Found | null> {
	const live = p.live.get(fixture) ?? null;
	return (await page.evaluate(
		`((sel, label, tag, at, vp, nth, own, strict, live, on) => {
			const name = (e) => (e.getAttribute("aria-label") || e.textContent || "").trim();
			${SIGNATURE}
			${IN_FRAME}
			const t = document.createElement("template");
			t.innerHTML = tag;
			const want = t.content.firstElementChild ? sig(t.content.firstElementChild) : "";
			const shows = (x) => { if (!x.getClientRects().length) return 0; let o = 1; for (let a = x; a; a = a.parentElement) o *= Number(getComputedStyle(a).opacity); return o > 0.05 ? 2 : 1; };
			const list = live === null ? [...document.querySelectorAll(sel)].filter((e) => (!want || sig(e) === want) && (own || !label || name(e) === label || (label.length >= 40 && name(e).startsWith(label)))) : live?.within ? [...document.querySelectorAll(sel), ...[...(cap.find(live.within)?.querySelectorAll('iframe') ?? [])].flatMap((f) => { try { return [...f.contentDocument.querySelectorAll(inFrame(sel))]; } catch { return []; } })].filter((e) => e.ownerDocument !== document || cap.find(live.within)?.contains(e)).sort((a, b) => shows(b) - shows(a)) : live ? [cap.find(live)].filter(Boolean) : [...document.querySelectorAll(sel)].filter((e) => e.getClientRects().length);
			const inView = at && at[0] + at[2] > 0 && at[1] + at[3] > 0 && at[0] < vp[0] && at[1] < vp[1];
			const far = (e) => { const r = e.getBoundingClientRect(); return Math.hypot((r.x + r.width / 2) / innerWidth - (at[0] + at[2] / 2) / vp[0], (r.y + r.height / 2) / innerHeight - (at[1] + at[3] / 2) / vp[1]); };
			const shown = list.filter((e) => e.getClientRects().length);
			const tab = (x) => x.querySelector(".vertical-tab-nav-item.is-active")?.textContent.trim().toLowerCase();
			const there = (x) => {
				const [area, part] = on.split(" > ");
				if (/^(Left|Right) sidebar$/.test(area) && !x.closest(".mod-left-split, .mod-right-split, .popover, .menu, .suggestion-container")) return false;
				if (area !== "Pop-out window" && area !== "Settings" && x.closest(".workspace-window")) return false;
				if (/^Page preview/.test(part) && !x.closest(".hover-popover:not(.bases-new-item-popover)")) return false;
				const mode = part.includes("Live Preview") ? ".is-live-preview" : part.includes("Reading view") ? ".markdown-reading-view, .markdown-preview-view" : part === "Source mode" ? ".markdown-source-view:not(.is-live-preview)" : "";
				if (mode && !x.closest(mode)) return false;
				if (part.includes("Reading view") && x.closest(".markdown-source-view")) return false;
				const s = x.closest(".modal.mod-settings");
				return !(area === "Settings" && s && tab(s) && !/window|Search|Window|page of/.test(part) && tab(s) !== part.toLowerCase());
			};
			if (live === null) list.splice(0, list.length, ...list.filter(there));
			const e = window.__where && list.includes(window.__where) && window.__whereFor === sel ? window.__where : inView ? [...shown].sort((a, b) => far(a) - far(b))[0] : shown.length === 1 ? shown[0] : (shown[nth] ?? shown[0] ?? (live === null ? undefined : list[0]));
			window.__where = e ?? null;
			window.__whereFor = sel;
			if (!e) return null;
			// An editor in a frame (a note card's on a canvas): worked out in the frame, then moved to the window.
			const D = e.ownerDocument, W = D.defaultView;
			const r = e.getBoundingClientRect();
			const top = (x, y) => D.elementsFromPoint(x, y).find((z) => !z.matches(".canvas-node-content-blocker, .canvas-node-interaction-layer, .canvas-node-interaction-layer *"));
			const hit = top(r.x + r.width / 2, r.y + r.height / 2);
			let clear = 1;
			for (let a = e; a; a = a.parentElement) clear *= Number(getComputedStyle(a).opacity);
			const v = D === document ? cap.visibility(e) : { visible: !!e.getClientRects().length && clear > 0.05, reason: "hidden in its frame", unobscured: 1, blockers: [hit?.className ?? "?"] };
			// Out of the normal flow (a sheet's back arrow), an ancestor's overflow does not clip it.
			if (!v.visible && /clipped/.test(v.reason ?? "") && hit && e.contains(hit)) v.visible = true, v.unobscured = 1;
			const F = W.frameElement?.getBoundingClientRect();
			const k = F ? F.width / W.frameElement.clientWidth : 1;
			const move = (b) => F ? [F.x + b[0] * k, F.y + b[1] * k, b[2] * k, b[3] * k] : b;
			const rect = (x) => { const b = x.getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; };
			const popups = e.closest(${JSON.stringify(POPUPS)}) ? [...document.querySelectorAll(${JSON.stringify(POPUPS)})].filter((x) => x.getClientRects().length).map(rect) : [];
			// What paints: text runs, icons, pictures and fields, and controls with a fill or border.
			const fill = (x) => { const c = getComputedStyle(x); return (!/^rgba\\(.*, 0\\)$|transparent/.test(c.backgroundColor)) || c.backgroundImage !== "none" || parseFloat(c.borderTopWidth) > 0 || c.boxShadow !== "none"; };
			const paints = (root, skip) => {
				const out = [];
				const seen = (b, x) => b.width > 0.5 && b.height > 0.5 && b.right > r.left - 60 && b.left < r.right + 60 && b.bottom > r.top - 60 && b.top < r.bottom + 60 && getComputedStyle(x).visibility === "visible";
				// A field or button the element lies in, whole: the ring may cross it.
				const under = (b) => b.left <= r.left && b.top <= r.top && b.right >= r.right && b.bottom >= r.bottom;
				const range = D.createRange();
				const walk = D.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
				for (let n = walk.currentNode; n; n = walk.nextNode()) {
					if (n.nodeType === 3) {
						if (!n.data.trim() || (skip && skip.contains(n))) continue;
						range.selectNodeContents(n);
						for (const b of range.getClientRects()) if (seen(b, n.parentElement)) out.push([n.parentElement, b]);
						continue;
					}
					if (skip && (skip === n || skip.contains(n) || n.contains(skip))) continue;
					if (n.parentElement?.closest("svg")) continue;
					if (n.matches("input, textarea") && !fill(n)) {
						// A field without a fill paints only its text.
						const b = n.getBoundingClientRect(), c = getComputedStyle(n);
						const pen = document.createElement("canvas").getContext("2d");
						pen.font = c.font;
						const w = pen.measureText(n.value || n.placeholder).width;
						const t = { left: b.left + parseFloat(c.paddingLeft), top: b.top, width: w, height: b.height, right: b.left + parseFloat(c.paddingLeft) + w, bottom: b.bottom };
						if (w > 0 && b.width > 2 && seen(t, n)) out.push([n, t]);
						continue;
					}
					if (n.matches("svg, img, input, select, textarea, video, audio") || (n.matches("button, .clickable-icon, .checkbox-container, .dropdown, [role=button], .tag, .multi-select-pill, .canvas-color-picker-item") && fill(n))) { const b = n.getBoundingClientRect(); if (seen(b, n) && !under(b)) out.push([n, b]); }
				}
				// Only the parts on top, in 8 px tiles: not the page under a dialog or menu.
				const tiles = [];
				for (const [x, b] of out)
					for (let ty = Math.max(b.top, r.top - 60); ty < Math.min(b.bottom, r.bottom + 60); ty += 8)
						for (let tx = Math.max(b.left, r.left - 60); tx < Math.min(b.right, r.right + 60); tx += 8) {
							const w = Math.min(8, b.right - tx), h = Math.min(8, b.bottom - ty);
							const hit = top(tx + w / 2, ty + h / 2);
							if (!hit || hit === x || x.contains(hit) || hit.contains(x)) tiles.push([tx, ty, w, h]);
						}
				return tiles;
			};
			// (Its box, for something as big as a card.)
			const big = r.height > 100;
			const inner = fill(e) || big ? [] : paints(e, null);
			const icon = !fill(e) && r.height <= 60 ? e.querySelector("svg")?.getBoundingClientRect() : null;
			if (icon && !e.textContent.trim() && v.visible) {
				const on = top(icon.x + icon.width / 2, icon.y + icon.height / 2);
				if (!on || !e.contains(on)) v.visible = false, v.reason = "its icon is cut off";
			}
			// When its box reaches over its neighbors: only its icon, also one drawn by a pseudo-element.
			let tight = fill(e) || big ? [] : paints(e, null);
			if (!tight.length && !fill(e) && !big) for (const pe of ["::after", "::before"]) {
				const c = getComputedStyle(e, pe);
				const w = parseFloat(c.width), h = parseFloat(c.height);
				if (c.content !== "none" && c.content !== "normal" && w > 4 && h > 4 && w <= r.width && h <= r.height && !tight.length) tight = [[r.x + (r.width - w) / 2, r.y + (r.height - h) / 2, w, h]];
			}
			// Not a window dimmed by a dialog, nor (at first) one with a menu or suggestions open over it.
			const behind = !e.closest(".modal-container, .menu, .popover, .prompt, .suggestion-container") && [...document.querySelectorAll(strict ? ".modal-container, .menu, .popover, .prompt, .suggestion-container" : ".modal-container")].some((x) => x.getClientRects().length && !x.contains(e));
			if (behind) v.visible = false, v.reason = "behind an open dialog or menu";
			return { own: (inner.length ? inner : [[r.x, r.y, r.width, r.height]]).map(move), tight: tight.map(move), near: paints(D.body, e).map(move), whole: (v.unobscured ?? 0) >= 0.95, visible: v.visible && (v.unobscured ?? 0) >= 0.5 && r.x >= (F ? -12 : 0) && r.y >= 0 && r.right <= W.innerWidth && r.bottom <= W.innerHeight, why: v.visible ? "covered or cut off: " + (v.blockers ?? []).join(", ") : v.reason, box: move([r.x, r.y, r.width, r.height]), popups, label: name(e).slice(0, 80), window: [innerWidth, innerHeight], container: (() => { const find = (sel) => { let x = e; while (x) { const c = x.closest(sel); if (c) return x.ownerDocument === document ? rect(c) : move(rect(c)); const f = x.ownerDocument.defaultView.frameElement; x = f ?? null; } return null; }; const c = find(${JSON.stringify(CONTAINERS)}) ?? [0, 0, innerWidth, innerHeight]; if (c[2] * c[3] <= 0.8 * innerWidth * innerHeight) return c; const s = find(${JSON.stringify(SECTIONS)}); return s && s[2] * s[3] > 0 ? s : c; })() };
		})(${[p.selector, p.label, p.tag, p.box, p.viewport, p.match, p.own, strict, live, p.on].map((x) => JSON.stringify(x)).join(", ")})`,
	)) as Found | null;
}

async function shoot(
	page: Page,
	main: Page,
	cdp: CDPSession,
	p: Placement,
	fixture: string,
	strict: boolean,
): Promise<void> {
	if (pictures[p.id]) return;
	await page.evaluate(
		"for (const n of document.querySelectorAll('.tooltip')) n.remove(); window.__where = null; document.querySelector('.vertical-tab-nav-item.is-active')?.scrollIntoView({ block: 'nearest' })",
	);
	let found = await pick(page, p, strict, fixture);
	if (!found) return fail(p, fixture, "the named element is not in this window");
	let hover = false;
	let moved = false;
	const forced: number[] = [];
	try {
		if (!found.visible || !found.whole) {
			moved = true;
			await page.evaluate('window.__where.scrollIntoView({ block: "center", inline: "nearest" })');
			await Bun.sleep(400);
			found = (await pick(page, p, strict, fixture)) ?? found;
		}
		if (!found.visible) {
			// Shown only while something around it is hovered (a code block's edit button).
			const depth = (await page.evaluate(
				"(() => { const c = []; for (let a = window.__where; a && a !== a.ownerDocument.body && c.length < 8; a = a.parentElement) c.push(a); window.__whereChain = c; return c.length; })()",
			)) as number;
			await cdp.send("DOM.getDocument", { depth: 0 });
			for (let i = 0; i < depth; i++) {
				const { result } = await cdp.send("Runtime.evaluate", {
					expression: `window.__whereChain[${i}]`,
				});
				if (!result.objectId) continue;
				const { nodeId } = await cdp.send("DOM.requestNode", { objectId: result.objectId });
				await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
				forced.push(nodeId);
			}
			await Bun.sleep(500);
			found = (await pick(page, p, strict, fixture)) ?? found;
			hover = found.visible;
		}
		if (!found.visible) return fail(p, fixture, found.why);
		await page.evaluate(
			'for (const n of document.querySelectorAll(".notice, .tooltip")) if (!n.contains(window.__where)) n.remove()',
		);
		// Removing another notice moves this one up.
		await Bun.sleep(300);
		found = (await pick(page, p, strict, fixture)) ?? found;
		if (themeManifest) await setLook(main, "");
		const look = (await page.evaluate(
			`({ dark: document.body.classList.contains("theme-dark"), themed: [...document.querySelectorAll("style")].some((s) => /Miami Wind/.test(s.textContent)) })`,
		)) as { dark: boolean; themed: boolean };
		const theme = (await main.evaluate(
			"app.customCss.styleEl.textContent.trim() ? app.customCss.theme || '?' : ''",
		)) as string;
		if (!look.dark || look.themed || theme)
			throw new Error(`not default dark Obsidian (theme "${theme}", ${JSON.stringify(look)})`);
		await Bun.sleep(200);
		const dpr = (await page.evaluate("devicePixelRatio")) as number;
		if (dpr !== SCALE) throw new Error(`device scale ${dpr}`);
		// Places of one item on an untouched screen share the shot itself.
		if (moved || hover) taken.item = undefined;
		const state = (await page.evaluate(LAYOUT)) as string;
		const same = taken.item === fixture && taken.page === page && taken.state === state;
		const shot = same && taken.shot ? taken.shot : await page.screenshot();
		// The picture shows it where the ring goes: it did not move meanwhile.
		const after = await pick(page, p, strict, fixture);
		if (!after?.visible || after.box.some((v, i) => Math.abs(v - (found?.box[i] ?? 0)) > 1))
			return fail(p, fixture, "it moved or went while the picture was taken");
		// (What a forced hover showed is gone for the next place.)
		if (!hover) Object.assign(taken, { item: fixture, page, shot, state });
		const picture = await record(shot, p, fixture, found, hover);
		if (themeManifest) {
			// The same moment in the theme, then back.
			await page.evaluate(KEEP_NOTICES);
			await setLook(main, themeManifest.name);
			try {
				await page.evaluate(RESTORE_NOTICES);
				const themed = await pick(page, p, strict, fixture);
				if (!themed?.visible)
					return fail(p, fixture, `${themeManifest.name}: ${themed?.why ?? "gone"}`);
				const on = (await page.evaluate(
					`[...document.querySelectorAll("style")].some((s) => /Miami Wind/.test(s.textContent))`,
				)) as boolean;
				// The vault chooser is Obsidian's own start page: no theme ever reaches it.
				const unthemed = !on && ((await page.evaluate("typeof app === 'undefined'")) as boolean);
				if (!on && !unthemed) throw new Error(`${themeManifest.name} did not reach this window`);
				const state2 = (await page.evaluate(LAYOUT)) as string;
				const same2 =
					takenThemed.item === fixture && takenThemed.page === page && takenThemed.state === state2;
				const shot2 =
					same2 && takenThemed.shot && !hover ? takenThemed.shot : await page.screenshot();
				const after2 = await pick(page, p, strict, fixture);
				if (!after2?.visible || after2.box.some((v, i) => Math.abs(v - (themed.box[i] ?? 0)) > 1))
					return fail(p, fixture, `${themeManifest.name}: it moved while the picture was taken`);
				if (!hover) Object.assign(takenThemed, { item: fixture, page, shot: shot2, state: state2 });
				const t = await record(shot2, p, fixture, themed, hover);
				const [a, b] = [picture.crop, t.crop];
				const x0 = Math.min(a[0] ?? 0, b[0] ?? 0);
				const y0 = Math.min(a[1] ?? 0, b[1] ?? 0);
				const x1 = Math.max((a[0] ?? 0) + (a[2] ?? 0), (b[0] ?? 0) + (b[2] ?? 0));
				const y1 = Math.max((a[1] ?? 0) + (a[3] ?? 0), (b[1] ?? 0) + (b[3] ?? 0));
				picture.crop = [x0, y0, x1 - x0, y1 - y0];
				picture.theme = {
					screen: t.screen,
					circle: t.circle,
					round: t.round,
					clear: t.clear,
					touches: t.touches,
					box: t.box,
					label: t.label,
					...(unthemed ? { unthemed: true as const } : {}),
				};
			} finally {
				await setLook(main, "");
				await page.evaluate(RESTORE_NOTICES).catch(() => undefined);
				taken.item = undefined;
			}
		}
		pictures[p.id] = picture;
	} finally {
		for (const nodeId of forced)
			await cdp
				.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] })
				.catch(() => undefined);
		// What it showed fades out before the next place is looked at.
		if (forced.length) await Bun.sleep(500);
	}
}

type Box = [number, number, number, number];
interface Ring {
	/** The middle of the ring's line, in window CSS px, and its corner radius. */
	box: Box;
	round: number;
	gap: number;
	touches: number;
}

/**
 * The ring: a circle around an icon, a rounded shape around a wide button, with as much clearance
 * as fits without its line touching the element or anything drawn beside it.
 */
function ringAround(f: Found): Ring {
	const wide = ringOn(f.own, f);
	if (!wide.touches || !f.tight.length) return wide;
	const close = ringOn(f.tight, f);
	return close.touches < wide.touches ? close : wide;
}

function ringOn(own: Box[], f: Found): Ring {
	const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = [
		Math.min(...own.map((b) => b[0])),
		Math.min(...own.map((b) => b[1])),
		Math.max(...own.map((b) => b[0] + b[2])),
		Math.max(...own.map((b) => b[1] + b[3])),
	];
	const [w, h] = [x1 - x0, y1 - y0];
	const half = RING.red / 2 + RING.edge;
	const shapes: Ring[] = [];
	const circle = (gap: number) => {
		const r = Math.hypot(w, h) / 2 + gap + half;
		shapes.push({ box: [x0 + w / 2 - r, y0 + h / 2 - r, 2 * r, 2 * r], round: r, gap, touches: 0 });
	};
	const rounded = (gap: number, round: number) => {
		const d = gap + half;
		const height = h + 2 * d;
		shapes.push({
			box: [x0 - d, y0 - d, w + 2 * d, height],
			round: Math.min(round, height / 2, (w + 2 * d) / 2),
			gap,
			touches: 0,
		});
	};
	if (w <= h * 1.6 && Math.max(w, h) <= 60) for (const gap of [7, 6, 5, 4, 3, 2]) circle(gap);
	for (const gap of [8, 7, 6, 5, 4, 3, 2, 1])
		for (const round of [22, 14, 9, 6]) rounded(gap, round);
	const others = [...f.near, ...own];
	let best = shapes[0] as Ring;
	let least = Number.POSITIVE_INFINITY;
	for (const s of shapes) {
		const hits = touches(s, half, others);
		if (hits < least) [best, least] = [{ ...s, touches: hits }, hits];
		if (!hits) break;
	}
	return best;
}

/** How many points of a ring's line lie on one of the boxes. */
function touches(s: Ring, half: number, boxes: Box[]): number {
	const [x, y, w, h] = s.box;
	const r = s.round;
	let n = 0;
	// Around the outline, at both edges of the line and its middle.
	const steps = 240;
	for (let i = 0; i < steps; i++) {
		const a = (i / steps) * 2 * Math.PI;
		const [dx, dy] = [Math.cos(a), Math.sin(a)];
		const cx = dx > 0 ? x + w - r : x + r;
		const cy = dy > 0 ? y + h - r : y + r;
		const points: [number, number][] = [];
		for (const d of [-half, 0, half]) points.push([cx + dx * (r + d), cy + dy * (r + d)]);
		// The straight sides.
		const t = i / steps;
		for (const d of [-half, 0, half])
			points.push(
				[x + r + t * (w - 2 * r), y - d],
				[x + r + t * (w - 2 * r), y + h + d],
				[x - d, y + r + t * (h - 2 * r)],
				[x + w + d, y + r + t * (h - 2 * r)],
			);
		for (const [px, py] of points)
			if (boxes.some((b) => px > b[0] && px < b[0] + b[2] && py > b[1] && py < b[1] + b[3])) n++;
	}
	return n;
}

/** Keeps a clean window shot once, without losing a pixel; the same screen is the same file. */
async function keep(shot: Buffer, f: Found): Promise<string> {
	const id = new Bun.CryptoHasher("sha256").update(shot).digest("hex").slice(0, 16);
	if (screens[id]) return id;
	const name = `${id}.png`;
	const path = join(outDir, name);
	const small = await optimise(
		shot.buffer.slice(shot.byteOffset, shot.byteOffset + shot.byteLength) as ArrayBuffer,
		{ level: 3, interlace: false, optimiseAlpha: false },
	);
	writeFileSync(path, new Uint8Array(small));
	const [w, h] = f.window;
	screens[id] = {
		file: name,
		size: [px(w), px(h)],
		window: [w, h],
		bytes: statSync(path).size,
	};
	return id;
}

/** A place's picture: its screen and the ring to draw on it. */
async function record(
	shot: Buffer,
	p: Placement,
	fixture: string,
	f: Found,
	hover: boolean,
): Promise<Picture> {
	const [ww, wh] = f.window;
	for (const [x, y, w, h] of f.popups)
		if (
			kind(sceneOf.get(fixture)) === "desktop" &&
			(x < -1 || y < -1 || x + w > ww + 1 || y + h > wh + 1)
		)
			throw new Error("its dialog or menu does not fit in the window");
	const ring = inside(ringAround(f), ww, wh);
	const image = (b: Box) => b.map(px);
	const picture: Picture = {
		screen: await keep(shot, f),
		crop: image(around(cropOf(f), ring, ww, wh)),
		circle: image(ring.box),
		round: px(ring.round),
		clear: px(ring.gap),
		touches: ring.touches,
		box: image(f.box),
		capture: p.capture,
		selector: p.selector,
		match: p.match,
		label: f.label,
		...(fixture === p.capture ? {} : { takenIn: fixture }),
		...(hover ? { revealedBy: "hover" as const } : {}),
	};
	if (previewDir) preview(p.id, picture);
	return picture;
}

/** The place with its ring drawn as the index says, to check by eye (24 px of room for the overflow). */
function preview(id: string, p: Picture): void {
	const room = 24;
	const [x = 0, y = 0, w = 0, h = 0] = p.circle.map((v, i) => (i < 2 ? v + room : v));
	const shape = `roundrectangle ${x},${y} ${x + w},${y + h} ${p.round},${p.round}`;
	const stroke = (color: string, width: number) => [
		"-stroke",
		color,
		"-strokewidth",
		String(width),
		"-draw",
		shape,
	];
	const out = Bun.spawnSync([
		"magick",
		join(outDir, screens[p.screen]?.file ?? ""),
		"-alpha",
		"off",
		"-bordercolor",
		"#0b0b0b",
		"-border",
		String(room),
		"-fill",
		"none",
		...stroke("#ffffff", px(RING.red + 2 * RING.edge)),
		...stroke(RED, px(RING.red)),
		join(previewDir ?? "", `${id.replace("/", ".")}.png`),
	]);
	if (out.exitCode !== 0) throw new Error(`magick: ${out.stderr}`);
}

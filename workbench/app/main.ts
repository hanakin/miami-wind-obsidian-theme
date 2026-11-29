/// <reference types="vite/client" />
// The workbench page: an editing tool. Each component page shows a real kind of component
// live, side by side under two themes, and under it every place in Obsidian where it appears,
// each as an entry of its own. Edit the theme a side points at and that side redraws.
//
// Nothing on the page describes, compares or judges: every name and sentence about a place
// comes from the inventory (pages/*.json), and the rest is controls.
import { latest } from "./latest.ts";
import type { Toggle, Where } from "./pages.ts";
import type { SideChoice } from "./sides.ts";
import type { KindData, PageData, ResolvedSide, Variation, ViewerData, Which } from "./types.ts";

type Mode = Which | "both";
type Child = Node | string | false | null | undefined;
type Rect = [number, number, number, number];

const MODES: [Mode, string][] = [
	["left", "Left"],
	["right", "Right"],
	["both", "Side by side"],
];
// The sidebar mirrors the theme's source folders.
const SECTIONS: [id: string, name: string][] = [
	["global", "Global"],
	["markdown", "Markdown"],
	["sections", "Sections"],
	["components", "Components"],
];
// States the page can hold on a picture while you look at your code.
const STATES: [state: string, label: string][] = [
	["hover", "Pointed at"],
	["active", "Pressed"],
	["focus-visible", "Keyboard focus"],
];
// Room around the element in its picture, and the least a picture shows.
const PAD = 20;
const GAP = 12;
// A surrounding line is shown whole when it is no wider than this.
const MAX_AROUND = 560;

function h(tag: string, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElement {
	const el = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
	el.append(...children.filter((c): c is Node | string => Boolean(c)));
	return el;
}

function must(id: string): HTMLElement {
	const el = document.getElementById(id);
	if (!el) throw new Error(`#${id} missing`);
	return el;
}

const nav = must("nav");
const main = must("main");
const data = (await (await fetch("/api/data")).json()) as ViewerData;

// --- The two sides -----------------------------------------------------------------------

function stored(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

function store(key: string, value: string): void {
	try {
		localStorage.setItem(key, value);
	} catch {
		// Private windows: the choice just doesn't persist.
	}
}

const WHICH: Which[] = ["left", "right"];
// What each side is pointed at. Out of the box: the released 1.x beside the current build.
const DEFAULT_CHOICES: Record<Which, SideChoice> = {
	left: { kind: "release" },
	right: { kind: "build" },
};
let choices: Record<Which, SideChoice> = DEFAULT_CHOICES;
try {
	const saved = JSON.parse(stored("mw-viewer-sides") ?? "null") as Record<Which, SideChoice> | null;
	if (saved?.left?.kind && saved.right?.kind) choices = saved;
} catch {
	// A broken saved value: start from the defaults.
}

/** Asks the server what each side points at now: a name and the hash of its CSS, or an error. */
async function resolveSides(): Promise<Record<Which, ResolvedSide>> {
	const res = await fetch("/api/sides", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(choices),
	});
	return (await res.json()) as Record<Which, ResolvedSide>;
}
let sides = await resolveSides();
const hashOf = (which: Which) => {
	const side = sides[which];
	return "sha256" in side ? side.sha256 : undefined;
};
const labelOf = (which: Which) => {
	const side = sides[which];
	return "label" in side ? side.label : which === "left" ? "Left" : "Right";
};

const newest = latest();
/**
 * Re-reads what each side points at. An answer that comes back after a newer request started is
 * dropped (null). Otherwise returns the hashes that were on screen before.
 */
async function load(): Promise<Record<Which, string | undefined> | null> {
	const loaded = await newest(resolveSides);
	if (!loaded) return null;
	const before = { left: hashOf("left"), right: hashOf("right") };
	sides = loaded.value;
	return before;
}

let mode: Mode = MODES.find(([m]) => m === stored("mw-viewer-view"))?.[0] ?? "both";
// --- Navigation ---------------------------------------------------------------------------

/** The page the address asks for, or the first one. */
const currentPage = (): PageData | undefined => {
	const id = decodeURIComponent(location.hash.slice(1)).split("/")[0];
	return data.pages.find((p) => p.id === id) ?? data.pages[0];
};

function renderNav(): void {
	const current = currentPage();
	nav.replaceChildren(
		h("div", { class: "brand" }, "Miami Wind workbench"),
		...SECTIONS.map(([id, name]) => {
			const pages = data.pages.filter((p) => p.section === id);
			return h(
				"section",
				{ class: "nav-section" },
				h("h2", {}, name),
				...pages.map((p) =>
					h(
						"a",
						p === current ? { href: `#${p.id}`, "aria-current": "page" } : { href: `#${p.id}` },
						p.title,
					),
				),
				pages.length === 0 && h("p", { class: "empty" }, "No pages yet"),
			);
		}),
	);
}

// --- Live pictures ------------------------------------------------------------------------

/** "buttons/icon-button/ribbon": a picture's place on a component page. */
const pathOf = (page: string, kind: string, variation?: string) =>
	[page, kind, ...(variation ? [variation] : [])].join("/");
const frameUrl = (sha: string, path: string) =>
	`${data.frameOrigin}/frame/${sha}/${path.split("/").map(encodeURIComponent).join("/")}`;

// Pictures load a few at a time, and only while they are on screen. Each one is a whole Obsidian
// window; loading many at once locks the page, and one that is off screen never finishes
// drawing (the browser pauses it), so it would only hold the others up.
const MAX_LOADING = 3;
const waiting: HTMLIFrameElement[] = [];
const loading = new Set<HTMLIFrameElement>();
function finished(frame: HTMLIFrameElement): void {
	if (loading.delete(frame)) pump();
}
function pump(): void {
	for (const frame of loading) if (!frame.isConnected) loading.delete(frame);
	while (loading.size < MAX_LOADING) {
		const frame = waiting.shift();
		if (!frame) return;
		const crop = frame.parentElement;
		if (!frame.isConnected || !frame.dataset.src || !crop) continue;
		loading.add(frame);
		frame.src = frame.dataset.src;
		// One that never answers must not hold up the rest, and its box says so.
		setTimeout(() => {
			if (!loading.has(frame)) return;
			crop.dataset.note = "No picture: this one did not finish drawing.";
			finished(frame);
		}, 8000);
	}
}
const lazy = new IntersectionObserver((entries) => {
	for (const e of entries) {
		const frame = e.target.querySelector("iframe");
		if (!frame) continue;
		if (frame.getAttribute("src")) {
			// One scrolled away while it was loading is paused by the browser: it gives up its turn
			// at once, and finishes by itself when it is back on screen.
			if (!e.isIntersecting) loading.delete(frame);
			continue;
		}
		const at = waiting.indexOf(frame);
		if (e.isIntersecting && at === -1) waiting.push(frame);
		if (!e.isIntersecting && at !== -1) waiting.splice(at, 1);
	}
	pump();
});

/** Per crop: the element's box in the picture, and the line or block around it. */
const rects = new WeakMap<Element, Rect>();
const arounds = new WeakMap<Element, [number, number]>();
/** Crops whose picture has drawn. */
const drawn = new WeakSet<Element>();
/** One live picture of a placement under one side's theme. */
function shot(
	place: Variation | KindData,
	path: string,
	which: Which,
	label: boolean,
): HTMLElement {
	const sha = hashOf(which);
	const name = label && h("span", { class: "shot-label" }, labelOf(which));
	// A side that cannot be read has no picture; its picker says why.
	if (!sha) {
		return h(
			"div",
			{ class: "shot" },
			name,
			h("p", { class: "aside" }, "Nothing to show for this side."),
		);
	}
	const frame = h("iframe", {
		"data-src": frameUrl(sha, path),
		"data-side": which,
		"data-path": path,
		title: `${place.name}, ${labelOf(which)}`,
		// Captured markup is untrusted. The frame is served from its own address, so "same origin"
		// here means that address, never the workbench's; only the workbench's own script runs in it.
		sandbox: "allow-scripts allow-same-origin",
		width: String(place.size[0]),
		height: String(place.size[1]),
	});
	const crop = h("div", { class: "crop", "data-note": "Loading…" }, frame);
	// The box takes its size before the picture arrives, from where the element sat when captured.
	if (place.box && !place.pick) rects.set(crop, place.box);
	lazy.observe(crop);
	return h("div", { class: "shot" }, name, crop);
}

/** A span of at least `min` around [start, start + size], kept inside [0, limit]. */
function span(start: number, size: number, min: number, limit: number): [number, number] {
	const length = Math.min(limit, Math.max(size + 2 * PAD, min));
	const from = Math.min(Math.max(0, start + size / 2 - length / 2), limit - length);
	return [from, length];
}

/** Sizes a figure's crops. Side by side, pictures wider than half the row stack. */
function layout(figure: Element): void {
	const room = figure.clientWidth || 800;
	const min = figure.classList.contains("stage") ? 320 : 240;
	const boxes = [...figure.querySelectorAll(".crop")].flatMap((crop) => {
		const r = rects.get(crop);
		const frame = crop.querySelector("iframe");
		if (!r || !frame) return [];
		// A small element is shown with the line around it, so nothing beside it is cut in half.
		const a = arounds.get(crop);
		const whole = a && a[1] <= MAX_AROUND && a[0] <= r[0] && a[0] + a[1] >= r[0] + r[2];
		const [left, width] = whole
			? span(a[0], a[1], min, Number(frame.width))
			: span(r[0], r[2], min, Number(frame.width));
		const [top, height] = span(r[1], r[3], 0, Number(frame.height));
		return [{ crop: crop as HTMLElement, frame, left, top, width, height }];
	});
	const half = (room - GAP) / 2 - 2;
	const stacked = mode === "both" && boxes.some((b) => b.width > half);
	figure.classList.toggle("stacked", stacked);
	for (const b of boxes) {
		// Pictures are shown at their real size; only one wider than the page is scaled down.
		const scale = Math.min(1, (mode === "both" && !stacked ? half : room - 2) / b.width);
		b.crop.style.width = `${b.width * scale}px`;
		b.crop.style.height = `${b.height * scale}px`;
		b.frame.style.transform = `scale(${scale}) translate(${-b.left}px, ${-b.top}px)`;
		if (drawn.has(b.crop)) b.crop.classList.add("ready");
	}
}

/** The live pictures of one placement: one per side shown. */
function shots(place: Variation | KindData, path: string, stage = false): HTMLElement {
	const themes: Which[] = mode === "both" ? WHICH : [mode];
	const figure = h(
		"div",
		{ class: stage ? "shots stage" : "shots", "data-path": path },
		...themes.map((t) => shot(place, path, t, mode === "both")),
	);
	// Sized once it is on the page: the room it has is known only then.
	requestAnimationFrame(() => layout(figure));
	return figure;
}

// --- States and switches ------------------------------------------------------------------

/** What is held on a kind's pictures: states, and Obsidian's own switches by label. */
interface Held {
	states: Set<string>;
	toggles: Map<string, boolean>;
}
const held = new Map<string, Held>();
const heldFor = (kindPath: string): Held => {
	let state = held.get(kindPath);
	if (!state) {
		state = { states: new Set(), toggles: new Map() };
		held.set(kindPath, state);
	}
	return state;
};
/** What each frame was last told, so it is told again only when that changes. */
const told = new WeakMap<HTMLIFrameElement, string>();

/** "buttons/button/dialog-footer" → "buttons/button": the kind a picture belongs to. */
const kindPath = (path: string) => path.split("/").slice(0, 2).join("/");
const kindOf = (path: string): KindData | undefined => {
	const [page, kind] = path.split("/");
	return data.pages.find((p) => p.id === page)?.kinds.find((k) => k.id === kind);
};

/** Tells one picture what to hold. Every picture of a kind holds the same. */
function tell(frame: HTMLIFrameElement): void {
	const path = frame.dataset.path ?? "";
	const state = held.get(kindPath(path));
	const kind = kindOf(path);
	if (!state || !kind || !frame.contentWindow) return;
	const set = {
		states: [...state.states],
		toggles: kind.toggles.flatMap((t: Toggle) =>
			state.toggles.has(t.label) ? [{ ...t, on: state.toggles.get(t.label) }] : [],
		),
	};
	const text = JSON.stringify(set);
	if (told.get(frame) === text || (told.get(frame) === undefined && text === EMPTY)) return;
	told.set(frame, text);
	frame.contentWindow.postMessage({ mwSet: set }, data.frameOrigin);
}
const EMPTY = JSON.stringify({ states: [], toggles: [] });

addEventListener("message", (e: MessageEvent<{ mwRect?: unknown; mwAround?: unknown }>) => {
	if (e.origin !== data.frameOrigin) return;
	if (typeof e.data !== "object" || e.data === null || !("mwRect" in e.data)) return;
	const frame = [...document.querySelectorAll("iframe")].find((f) => f.contentWindow === e.source);
	const crop = frame?.parentElement;
	const figure = crop?.closest(".shots");
	if (!frame || !crop || !figure) return;
	lazy.unobserve(crop);
	finished(frame);
	const r = e.data.mwRect;
	if (!(Array.isArray(r) && r.length === 4 && r.every((n) => Number.isFinite(n) && n >= 0))) {
		// Not found or hidden in this capture: the box says so plainly.
		crop.dataset.note = "No picture: it is hidden in this capture.";
		crop.classList.remove("ready");
		return;
	}
	rects.set(crop, r as Rect);
	drawn.add(crop);
	const a = e.data.mwAround;
	if (Array.isArray(a) && a.length === 2 && a.every((n) => Number.isFinite(n))) {
		arounds.set(crop, [Math.max(0, a[0]), a[1]]);
	}
	layout(figure);
	// A picture that has just drawn (first time, or again after a theme edit) holds what the
	// rest of its kind holds.
	tell(frame);
});

// Crops are sized for the room they have; a resized window gives them a different room.
addEventListener("resize", () => {
	for (const figure of document.querySelectorAll(".shots")) layout(figure);
});

// --- Copy and where -----------------------------------------------------------------------

/** A selector to read, with a button that copies it. */
function copySelector(selector: string): HTMLElement {
	const code = h("code", { class: "selector" }, selector);
	const button = h("button", { type: "button", class: "copy" }, "Copy selector");
	button.addEventListener("click", async () => {
		let said = "Copied";
		try {
			await navigator.clipboard.writeText(selector);
		} catch {
			// The browser would not copy: the selector is selected, ready for Ctrl+C.
			getSelection()?.selectAllChildren(code);
			said = "Selected: press Ctrl+C";
		}
		button.textContent = said;
		setTimeout(() => {
			button.textContent = "Copy selector";
		}, 1400);
	});
	return h("div", { class: "selector-row" }, code, button);
}

// --- Where ---------------------------------------------------------------------------------

/**
 * Every place the pages name, by its id in the inventory ("button/dialog-cancel"): its name,
 * where it is, and the address of its own entry when it has one on a page.
 */
const places = new Map<string, { name: string; where: Where; entry?: string }>();
for (const page of data.pages) {
	for (const kind of page.kinds) {
		for (const v of kind.variations) {
			places.set(v.place, { name: v.name, where: v.where, entry: pathOf(page.id, kind.id, v.id) });
		}
	}
}
// A place a selector also changes may have no entry yet (its page is not built): it is still
// named and shown, from what the inventory says about it.
for (const v of data.pages.flatMap((p) => p.kinds.flatMap((k) => k.variations))) {
	for (const other of v.also ?? []) {
		if (!places.has(other.place)) places.set(other.place, { name: other.name, where: other.where });
	}
}
const pictureOf = (place: string) => `/where/${place.replace("/", "--")}.png`;
/** Pictures already asked for, so each is fetched once and is there when pointed at. */
const preloaded = new Set<string>();
function preload(place: string): void {
	if (!place || preloaded.has(place)) return;
	preloaded.add(place);
	new Image().src = pictureOf(place);
}

// One viewer for the whole page: a place's screenshot, as large as the window allows and never
// cropped, with the place's name and the way there in a thin strip above it. Pointing at a
// "Where" control or a place's name shows it; it ignores the pointer, so it cannot flicker or
// get in the way, and goes when the pointer leaves. A click pins it: then the picture can be
// shown at its full size and scrolled, and Escape or a click beside the picture closes it.
const viewer = h("div", { class: "viewer", hidden: "" });
document.body.append(viewer);
let viewerTimer: ReturnType<typeof setTimeout> | undefined;
/** The control the pinned viewer was opened from: focus goes back there when it closes. */
let pinnedFrom: HTMLElement | undefined;
let returning = false;

function closeViewer(): void {
	clearTimeout(viewerTimer);
	viewer.hidden = true;
	viewer.classList.remove("pinned", "full");
	viewer.replaceChildren();
	const back = pinnedFrom;
	pinnedFrom = undefined;
	if (back) {
		// Focus goes back where it came from, and that is not a request to look again.
		returning = true;
		back.focus();
		returning = false;
	}
}

/** Brings an entry on screen, on whichever page it is: "buttons/button/dialog-cancel". */
function goTo(path: string): void {
	const [page] = path.split("/");
	if (currentPage()?.id !== page) {
		location.hash = `#${path}`;
		return;
	}
	history.replaceState(null, "", `#${path}`);
	const entry = document.getElementById(`entry-${path.replaceAll("/", "--")}`);
	entry?.scrollIntoView({ block: "start" });
	entry?.classList.add("arrived");
	setTimeout(() => entry?.classList.remove("arrived"), 1600);
	entry?.querySelector<HTMLElement>("h4, h2")?.focus();
}

function showViewer(place: string, pinned: boolean, from?: HTMLElement): void {
	const found = places.get(place);
	if (!found) return;
	clearTimeout(viewerTimer);
	const { where, entry } = found;
	const picture = h("img", { src: pictureOf(place), alt: `${found.name}, marked in Obsidian` });
	const stage = h("div", { class: "viewer-stage" }, picture);
	// No screenshot was taken of this place: the strip still says where it is.
	picture.addEventListener("error", () =>
		stage.replaceChildren(h("p", { class: "aside" }, "No screenshot of this place yet.")),
	);
	const go = h("button", { type: "button", class: "viewer-go" }, `Go to ${found.name}`);
	go.addEventListener("click", () => {
		pinnedFrom = undefined;
		closeViewer();
		if (entry) goTo(entry);
	});
	const size = h("button", { type: "button" }, "Full size");
	const zoom = () => {
		const full = viewer.classList.toggle("full");
		size.textContent = full ? "Fit the window" : "Full size";
	};
	size.addEventListener("click", zoom);
	picture.addEventListener("click", (e) => {
		if (!viewer.classList.contains("pinned")) return;
		e.stopPropagation();
		zoom();
	});
	const close = h("button", { type: "button" }, "Close (Esc)");
	close.addEventListener("click", closeViewer);
	viewer.replaceChildren(
		h(
			"div",
			{ class: "viewer-strip" },
			h("strong", {}, found.name),
			h("span", {}, where.view),
			(where.steps ?? []).length > 0 &&
				h("span", { class: "viewer-steps" }, (where.steps ?? []).join("  →  ")),
			h("span", {}, where.region),
			// "Go to" is offered only for a place that has an entry of its own to go to.
			pinned && h("span", { class: "viewer-actions" }, entry && go, size, close),
		),
		stage,
	);
	viewer.classList.toggle("pinned", pinned);
	viewer.classList.remove("full");
	viewer.hidden = false;
	if (pinned) {
		pinnedFrom = from;
		(entry ? go : size).focus();
	}
}

// A click beside the picture, or Escape, closes the pinned viewer; Tab stays inside it.
viewer.addEventListener("click", (e) => {
	if (viewer.classList.contains("pinned") && !(e.target as Element).closest("button, img")) {
		closeViewer();
	}
});
addEventListener("keydown", (e: KeyboardEvent) => {
	if (viewer.hidden) return;
	if (e.key === "Escape") return closeViewer();
	if (e.key !== "Tab" || !viewer.classList.contains("pinned")) return;
	const buttons = [...viewer.querySelectorAll<HTMLElement>("button")];
	const at = buttons.indexOf(document.activeElement as HTMLElement);
	e.preventDefault();
	buttons[(at + (e.shiftKey ? buttons.length - 1 : 1)) % buttons.length]?.focus();
});

/**
 * Makes a control show a place's screenshot: after a short wait while pointed at (so sweeping
 * across a list shows nothing), at once on keyboard focus, and pinned on a click.
 */
function showsPlace(control: HTMLElement, place: string): HTMLElement {
	const pinned = () => viewer.classList.contains("pinned");
	control.addEventListener("pointerenter", () => {
		preload(place);
		if (pinned()) return;
		clearTimeout(viewerTimer);
		viewerTimer = setTimeout(() => showViewer(place, false), 220);
	});
	control.addEventListener("pointerleave", () => {
		if (!pinned()) closeViewer();
	});
	control.addEventListener("focus", () => {
		// Focus that the pointer brought (a click) is not a request to look.
		if (!pinned() && !returning && control.matches(":focus-visible")) showViewer(place, false);
	});
	control.addEventListener("blur", () => {
		if (!pinned()) closeViewer();
	});
	control.addEventListener("click", (e) => {
		e.preventDefault();
		showViewer(place, true, control);
	});
	return control;
}

/** "Where": shows the place's screenshot, with its name and the way there. */
const whereControl = (place: string) =>
	showsPlace(
		h("button", { type: "button", class: "where-button", "aria-haspopup": "dialog" }, "Where"),
		place,
	);

/** A place named anywhere on the page: its name, showing its own screenshot like "Where". */
function placeLink(place: string): HTMLElement {
	const found = places.get(place);
	return showsPlace(
		h(
			"a",
			{ class: "place-link", href: found?.entry ? `#${found.entry}` : "#", role: "button" },
			found?.name ?? place,
		),
		place,
	);
}

// A place's screenshot is fetched when its entry comes on screen, so it is there when asked for.
const nearby = new IntersectionObserver((entries) => {
	for (const e of entries) {
		if (!e.isIntersecting) continue;
		preload((e.target as HTMLElement).dataset.place ?? "");
		nearby.unobserve(e.target);
	}
});

// --- Component page -----------------------------------------------------------------------

/** The switches over a kind: states to hold, and the ones Obsidian flips itself. */
function switches(kind: KindData, path: string): HTMLElement {
	const state = heldFor(path);
	const apply = () => {
		for (const frame of main.querySelectorAll<HTMLIFrameElement>("iframe[src]")) {
			if (kindPath(frame.dataset.path ?? "") === path) tell(frame);
		}
	};
	const chip = (label: string, on: boolean, flip: (on: boolean) => void) => {
		const b = h("button", { type: "button", class: "chip", "aria-pressed": String(on) }, label);
		b.addEventListener("click", () => {
			const next = b.getAttribute("aria-pressed") !== "true";
			b.setAttribute("aria-pressed", String(next));
			flip(next);
			apply();
		});
		return b;
	};
	return h(
		"div",
		{ class: "switches" },
		h(
			"div",
			{ class: "switch-group", role: "group", "aria-label": "Hold a state" },
			h("span", { class: "switch-label" }, "Hold"),
			...STATES.map(([id, label]) =>
				chip(label, state.states.has(id), (on) => {
					if (on) state.states.add(id);
					else state.states.delete(id);
				}),
			),
		),
		kind.toggles.length > 0 &&
			h(
				"div",
				{ class: "switch-group", role: "group", "aria-label": "Obsidian's switches" },
				h("span", { class: "switch-label" }, "Obsidian sets"),
				...kind.toggles.map((t) =>
					chip(t.label, state.toggles.get(t.label) ?? false, (on) =>
						state.toggles.set(t.label, on),
					),
				),
			),
	);
}

/** One place in Obsidian: its own live component on both sides, its selector, and where it is. */
function placeEntry(page: PageData, kind: KindData, v: Variation): HTMLElement {
	const path = pathOf(page.id, kind.id, v.id);
	const also = v.also ?? [];
	const links = h("p", { class: "also" }, "This selector also changes: ");
	also.forEach((other, i) => {
		links.append(i > 0 ? ", " : "", placeLink(other.place));
	});
	// The screenshots of the places it names are fetched once the list is pointed at.
	links.addEventListener(
		"pointerenter",
		() => {
			for (const other of also) preload(other.place);
		},
		{ once: true },
	);
	const entry = h(
		"article",
		{ class: "place", id: `entry-${path.replaceAll("/", "--")}`, "data-place": v.place },
		h("h4", { tabindex: "-1" }, v.name),
		shots(v, path),
		h("div", { class: "tools" }, copySelector(v.selector), whereControl(v.place)),
		also.length > 0 && links,
	);
	nearby.observe(entry);
	return entry;
}

/** One kind: the component itself, live, then every place it appears, by where that is. */
function kindBlock(page: PageData, kind: KindData): HTMLElement {
	const path = pathOf(page.id, kind.id);
	// Listed by the part of Obsidian each place is in, in the inventory's order.
	const areas = Map.groupBy(kind.variations, (v) => v.area ?? "");
	const block = h(
		"section",
		{ class: "kind", id: `entry-${path.replaceAll("/", "--")}`, "data-place": kind.place },
		h("header", { class: "kind-head" }, h("h2", { tabindex: "-1" }, kind.name)),
		switches(kind, path),
		shots(kind, path, true),
		h("div", { class: "tools" }, copySelector(kind.selector), whereControl(kind.place)),
		...[...areas].map(([area, list]) =>
			h(
				"section",
				{ class: "area" },
				area && h("h3", {}, area),
				...list.map((v) => placeEntry(page, kind, v)),
			),
		),
	);
	nearby.observe(block);
	return block;
}

function modeSwitch(): HTMLElement {
	return h(
		"div",
		{ class: "switch", role: "group", "aria-label": "View" },
		...MODES.map(([m, label]) => {
			const b = h("button", { type: "button", "aria-pressed": String(m === mode) }, label);
			b.addEventListener("click", () => {
				mode = m;
				store("mw-viewer-view", m);
				renderPage();
			});
			return b;
		}),
	);
}

// The kinds of side a picker offers, in plain words.
const KINDS: [SideChoice["kind"], string][] = [
	["default", "Default Obsidian"],
	["release", "Miami Wind 1.x (released)"],
	["build", "Current build (theme.css)"],
	["git", "Miami Wind version…"],
	["path", "Folder or file…"],
];

/** Points both sides at the current choices, then redraws the page. */
async function applySides(): Promise<void> {
	store("mw-viewer-sides", JSON.stringify(choices));
	if (!(await load())) return;
	renderPage();
}

/** One side's picker: what kind of thing it shows, and which version or path when that applies. */
function sidePicker(which: Which): HTMLElement {
	const choice = choices[which];
	const side = sides[which];
	const kind = h(
		"select",
		{ "aria-label": `${which === "left" ? "Left" : "Right"} side` },
		...KINDS.map(([value, label]) =>
			h("option", value === choice.kind ? { value, selected: "" } : { value }, label),
		),
	) as HTMLSelectElement;
	const detail = h("input", {
		type: "text",
		spellcheck: "false",
		"aria-label":
			choice.kind === "git"
				? "Version: a tag or commit"
				: "Full path to a theme folder or .css file",
		placeholder:
			choice.kind === "git"
				? "tag or commit, for example 1.2.1"
				: "/full/path or ~/path to a theme folder or .css file",
		value: choice.kind === "git" ? choice.ref : choice.kind === "path" ? choice.path : "",
	}) as HTMLInputElement;
	const set = (next: SideChoice) => {
		choices = { ...choices, [which]: next };
		void applySides();
	};
	kind.addEventListener("change", () => {
		const k = kind.value as SideChoice["kind"];
		// A version or a path still has to be typed: show the box first, apply when it is filled in.
		if (k === "git") choices = { ...choices, [which]: { kind: k, ref: "" } };
		else if (k === "path") choices = { ...choices, [which]: { kind: k, path: "" } };
		else return set({ kind: k });
		renderPage();
		main.querySelector<HTMLInputElement>(`.side.${which} input`)?.focus();
	});
	detail.addEventListener("change", () => {
		const text = detail.value.trim();
		if (choice.kind === "git") set({ kind: "git", ref: text });
		if (choice.kind === "path") set({ kind: "path", path: text });
	});
	const typed = choice.kind === "git" || choice.kind === "path";
	const empty = (choice.kind === "git" && !choice.ref) || (choice.kind === "path" && !choice.path);
	return h(
		"div",
		{ class: `side ${which}` },
		h("span", { class: "side-name" }, which === "left" ? "Left" : "Right"),
		kind,
		typed && detail,
		choice.kind === "path" &&
			h(
				"p",
				{ class: "side-hint" },
				"A theme folder or .css file on the machine the workbench runs on. ~/Holocron/… paths work. Edit it and this side redraws.",
			),
		"error" in side && !empty && h("p", { class: "side-error" }, side.error),
	);
}

function renderPage(): void {
	// Pictures of the page being left no longer wait their turn, and are no longer watched.
	lazy.disconnect();
	nearby.disconnect();
	closeViewer();
	waiting.length = 0;
	loading.clear();
	renderNav();
	const page = currentPage();
	const ready = data.appCss && data.cmCss;
	const parts: Child[] = [
		h(
			"header",
			{ class: "top" },
			h(
				"div",
				{},
				h("h1", {}, page?.title ?? "Miami Wind workbench"),
				page &&
					h(
						"nav",
						{ class: "kinds", "aria-label": "On this page" },
						...page.kinds.map((k) => {
							const a = h("a", { href: `#${page.id}/${k.id}` }, k.name);
							a.addEventListener("click", (e) => {
								e.preventDefault();
								goTo(pathOf(page.id, k.id));
							});
							return a;
						}),
					),
			),
			modeSwitch(),
		),
		h("div", { class: "sides" }, sidePicker("left"), sidePicker("right")),
		!data.appCss &&
			h(
				"p",
				{ class: "message" },
				"Obsidian's app CSS is not extracted yet, so nothing can be drawn. Run ",
				h("code", {}, "bun run capture:extract-app-css"),
				" and this page reloads.",
			),
		data.appCss &&
			!data.cmCss &&
			h(
				"p",
				{ class: "message" },
				"Obsidian's editor rules are not extracted yet, so nothing can be drawn. Run ",
				h("code", {}, "bun run capture:extract-runtime-css"),
				" and this page reloads.",
			),
		...data.problems.map((p) => h("p", { class: "message" }, `A page could not be read. ${p}`)),
		ready &&
			page &&
			h(
				"p",
				{ class: "how" },
				"Every picture is live: point at it, press it, or Tab to it, and it behaves as it does in Obsidian.",
			),
		...(ready && page ? page.kinds.map((k) => kindBlock(page, k)) : []),
	];
	main.replaceChildren(...parts.filter((c): c is Node | string => Boolean(c)));
	main.scrollTop = 0;
}

renderPage();
// The address names a page, and may name a place on it: "#buttons/button/dialog-cancel".
let rendered = currentPage()?.id;
const arrive = () => {
	const path = decodeURIComponent(location.hash.slice(1));
	if (path.includes("/")) goTo(path);
};
arrive();
addEventListener("hashchange", () => {
	if (currentPage()?.id !== rendered) {
		rendered = currentPage()?.id;
		renderPage();
	}
	arrive();
});

// A theme file one side points at changed on disk: that side's pictures redraw in place.
import.meta.hot?.on("mw:side-changed", async () => {
	const before = await load();
	if (!before) return;
	for (const which of WHICH) {
		const sha = hashOf(which);
		if (sha === before[which]) continue;
		// A side that became readable, or stopped being so, changes what the page shows.
		if (!sha || !before[which]) return renderPage();
		for (const frame of document.querySelectorAll<HTMLIFrameElement>(
			`iframe[data-side="${which}"]`,
		)) {
			const url = frameUrl(sha, frame.dataset.path ?? "");
			frame.dataset.src = url;
			told.delete(frame);
			// Pictures not yet scrolled into view pick the new address up when they load.
			if (frame.getAttribute("src")) frame.src = url;
		}
	}
});

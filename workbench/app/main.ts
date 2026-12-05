/// <reference types="vite/client" />
// The workbench page: an editing tool. A component page shows, at the top, each generic type of
// the component live under two themes, with the states it has; under that, every use of the
// component in Obsidian, one row each: its label, the live element under each theme, a button
// that copies its selector, and a button that shows where it is. Edit the theme a side points
// at and that side redraws.
//
// Nothing on the page describes, compares or judges: every name comes from the inventory
// (pages/*.json), and the rest is controls.
import { latest } from "./latest.ts";
import type { Where } from "./pages.ts";
import type { SideChoice } from "./sides.ts";
import type { DemoData, PageData, PlaceData, ResolvedSide, ViewerData, Which } from "./types.ts";

type Child = Node | string | false | null | undefined;
type Rect = [number, number, number, number];

// The sidebar mirrors the theme's source folders.
const SECTIONS: [id: string, name: string][] = [
	["global", "Global"],
	["markdown", "Markdown"],
	["sections", "Sections"],
	["components", "Components"],
];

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

// --- Live elements ------------------------------------------------------------------------

/** What a cell shows on a page: "type/button.cta" or "place/button/dialog-cancel". */
const frameUrl = (sha: string, page: string, what: string) =>
	`${data.frameOrigin}/frame/${sha}/${encodeURIComponent(page)}/${what.split("/").map(encodeURIComponent).join("/")}`;

// Elements are drawn a few at a time: each one is drawn from a whole Obsidian window. The ones
// on screen go first; then the ones a few screens further on, so reading down the page finds
// them already drawn. While it is being drawn, a picture is held where the browser counts it as
// on screen (style.css): one that is off screen would be paused and never finish.
const MAX_LOADING = 8;
// Of those, how many may be for screens further on: the rest stay free for what is on screen,
// so a slow picture drawn ahead never keeps the reader waiting.
const MAX_AHEAD = 3;
/** Cells whose element is to be drawn: on screen now, and coming up. */
const urgent: HTMLElement[] = [];
const upcoming: HTMLElement[] = [];
const loading = new Set<HTMLIFrameElement>();
function finished(frame: HTMLIFrameElement): void {
	frame.classList.remove("drawing");
	if (loading.delete(frame)) pump();
}
function pump(): void {
	for (const frame of loading) if (!frame.isConnected) loading.delete(frame);
	while (loading.size < MAX_LOADING) {
		const early = urgent.length === 0;
		if (early && [...loading].filter((f) => f.dataset.ahead).length >= MAX_AHEAD) return;
		const el = urgent.shift() ?? upcoming.shift();
		if (!el) return;
		if (!el.isConnected || el.querySelector("iframe")) continue;
		const sha = hashOf(el.dataset.side as Which);
		if (!sha) continue;
		const frame = h("iframe", {
			class: "drawing",
			src: frameUrl(sha, el.dataset.page ?? "", el.dataset.what ?? ""),
			title: el.dataset.title ?? "",
			// Captured markup is untrusted. The frame is served from its own address, so "same
			// origin" here means that address, never the workbench's; only the workbench's own
			// script runs in it.
			sandbox: "allow-scripts allow-same-origin",
			width: el.dataset.w ?? "1600",
			height: el.dataset.h ?? "1000",
		}) as HTMLIFrameElement;
		if (early) frame.dataset.ahead = "1";
		loading.add(frame);
		el.append(frame);
		// One that never answers must not hold up the rest, and its cell says so.
		setTimeout(() => {
			if (!loading.has(frame)) return;
			el.dataset.note = "did not draw";
			finished(frame);
		}, 8000);
	}
}
const queue =
	(list: HTMLElement[], other: HTMLElement[]) => (entries: IntersectionObserverEntry[]) => {
		for (const e of entries) {
			const el = e.target as HTMLElement;
			if (el.querySelector("iframe")) continue;
			const at = list.indexOf(el);
			if (e.isIntersecting && at === -1) {
				list.push(el);
				// On screen now: no longer only "coming up".
				if (list === urgent && other.includes(el)) other.splice(other.indexOf(el), 1);
			}
			if (!e.isIntersecting && at !== -1) list.splice(at, 1);
		}
		pump();
	};
const onScreen = new IntersectionObserver(queue(urgent, upcoming));
// A few screens around what is on screen: drawn ahead, when nothing on screen is waiting.
// (The page scrolls inside <main>: a margin only counts when measured against it.)
const ahead = new IntersectionObserver(queue(upcoming, urgent), {
	root: main,
	rootMargin: "3000px 0px",
});
// Far off screen: the element is let go, and its cell keeps its size. A page of a thousand rows
// then holds only the live elements of the screens around the one being read.
const nearby = new IntersectionObserver(
	(entries) => {
		for (const e of entries) {
			if (e.isIntersecting) continue;
			const el = e.target as HTMLElement;
			const frame = el.querySelector("iframe");
			if (!frame) continue;
			loading.delete(frame);
			frame.remove();
			el.classList.remove("ready");
		}
	},
	{ root: main, rootMargin: "6000px 0px" },
);

// Each side is one plain column of its theme's own page color (--background-primary, which the
// pictures report), and the rest of the page takes the right side's. The colors are remembered,
// so the page opens in them. The page's own words are dark on a light theme.
function setGround(which: Which, color: string): void {
	if (!CSS.supports("color", color) || main.style.getPropertyValue(`--ground-${which}`) === color) {
		return;
	}
	main.style.setProperty(`--ground-${which}`, color);
	store(`mw-ground-${which}`, color);
	if (which !== "right") return;
	const probe = h("i", { style: `color: ${color}` });
	main.append(probe);
	const [r = 0, g = 0, b = 0] = (getComputedStyle(probe).color.match(/[\d.]+/g) ?? []).map(Number);
	probe.remove();
	main.classList.toggle("light", 0.299 * r + 0.587 * g + 0.114 * b > 140);
}
for (const which of ["left", "right"] as const)
	setGround(which, stored(`mw-ground-${which}`) ?? "");

// --- Demos ---------------------------------------------------------------------------------
//
// A demo is a small, live piece of Obsidian: a tab bar, a sidebar's row of icons, a dialog, a
// row or two of a Settings page. It is drawn from a whole captured window, and only the piece
// is shown, on the background it really sits on, under each side's theme.

/** Per cell: the demo's box in its window, how far its shadow reaches, and where its places are. */
const rects = new WeakMap<Element, Rect>();
const reaches = new WeakMap<Element, number>();
const spots = new WeakMap<Element, Record<string, Rect>>();

// A demo keeps one size from the moment it is made: the most it was measured to need under any
// theme (heights/<page>.json, written by measure-heights.ts). So nothing on the page moves while
// demos are drawn. Should one need more after all (a theme edit made it taller), it grows
// downward, and the page is scrolled by as much when it is above the pointer: what is under the
// pointer does not move.
const FALLBACK: [number, number] = [320, 48];
const reserved = (page: string, what: string): [number, number] =>
	data.heights?.[page]?.[what] ?? FALLBACK;
/** Where the pointer is over the page, top to bottom, while it is over it. */
let pointerY: number | undefined;
main.addEventListener("pointermove", (e) => {
	pointerY = e.clientY;
});
main.addEventListener("pointerleave", () => {
	pointerY = undefined;
});

/** How much a demo is scaled to fit the room its stages have: never up, and whole. */
function scaleOf(width: number): number {
	// The widest a stage can be: the page's own width, less its padding and the stage's.
	const room = main.clientWidth - 64 - 32;
	return room > 0 ? Math.min(1, room / width) : 1;
}

/**
 * Sizes a cell. Its room (the box around it) keeps the size the demo was measured to need at
 * most, so nothing moves; the cell itself is exactly as large as the demo is drawn now, so
 * nothing beside the demo shows.
 */
function layout(el: HTMLElement): void {
	const room = el.parentElement as HTMLElement;
	const need = [Number(el.dataset.needW), Number(el.dataset.needH)] as [number, number];
	const scale = scaleOf(need[0]);
	const before = room.getBoundingClientRect();
	room.style.width = `${need[0] * scale}px`;
	room.style.height = `${need[1] * scale}px`;
	// It grew: what is under the pointer stays where it is.
	const grew = need[1] * scale - before.height;
	if (
		grew > 0.5 &&
		before.height > 0 &&
		before.bottom <= (pointerY ?? main.getBoundingClientRect().top)
	) {
		main.scrollTop += grew;
	}
	el.style.width = `${Number(el.dataset.drawnW ?? 0) * scale}px`;
	el.style.height = `${Number(el.dataset.drawnH ?? 0) * scale}px`;
	const r = rects.get(el);
	if (!r) return;
	const reach = reaches.get(el) ?? 0;
	const [left, top] = [Math.max(0, r[0] - reach), Math.max(0, r[1] - reach)];
	const frame = el.querySelector("iframe");
	if (frame) frame.style.transform = `scale(${scale}) translate(${-left}px, ${-top}px)`;
	// The rings around its places, in the cell's own measure.
	el.dataset.scale = String(scale);
	el.dataset.left = String(left);
	el.dataset.top = String(top);
	ring(el);
}

/** One demo under one side's theme. */
function cell(
	page: string,
	what: string,
	window: [number, number],
	name: string,
	which: Which,
): HTMLElement {
	const [w, hgt] = reserved(page, what);
	const el = h("div", {
		class: "cell",
		"data-page": page,
		"data-what": what,
		"data-side": which,
		"data-title": `${name}, ${labelOf(which)}`,
		"data-w": String(window[0]),
		"data-h": String(window[1]),
		"data-need-w": String(w),
		"data-need-h": String(hgt),
	});
	if (!hashOf(which)) el.dataset.note = "this side cannot be read";
	else {
		onScreen.observe(el);
		ahead.observe(el);
		nearby.observe(el);
	}
	return el;
}

// The place that is pointed at, in a list or in a demo: its ring is drawn on every demo that
// holds it, and its entry in the list is lit.
let lit: string | undefined;
function ring(el: HTMLElement): void {
	const spot = lit ? spots.get(el)?.[lit] : undefined;
	let mark = el.parentElement?.querySelector<HTMLElement>(".mark");
	if (!spot) return void mark?.remove();
	if (!mark) {
		mark = h("div", { class: "mark" });
		el.after(mark);
	}
	const [scale, left, top] = [
		Number(el.dataset.scale),
		Number(el.dataset.left),
		Number(el.dataset.top),
	];
	mark.style.left = `${(spot[0] - left) * scale}px`;
	mark.style.top = `${(spot[1] - top) * scale}px`;
	mark.style.width = `${spot[2] * scale}px`;
	mark.style.height = `${spot[3] * scale}px`;
}
/** Lights a place, or none. `show` also asks the demos to draw it as when its row is pointed at. */
function light(place: string | undefined, show: boolean): void {
	if (lit === place) return;
	const was = lit;
	lit = place;
	for (const id of [was, place]) {
		if (!id) continue;
		document.getElementById(`item-${id.replace("/", "--")}`)?.classList.toggle("lit", id === place);
	}
	for (const el of document.querySelectorAll<HTMLElement>(".cell")) {
		ring(el);
		if (show || was) {
			el.querySelector("iframe")?.contentWindow?.postMessage(
				{ mwShow: show ? (place ?? null) : null },
				data.frameOrigin,
			);
		}
	}
}

// The redraw after a theme edit that is under way: when it began, and how many demos are still
// to answer. How long it took is kept on the page's root for measuring, not shown.
let redraw: { started: number; left: number; after: () => void } | undefined;

const isRect = (r: unknown): r is Rect =>
	Array.isArray(r) &&
	r.length === 4 &&
	r.every((n) => Number.isFinite(n)) &&
	r[2] >= 0 &&
	r[3] >= 0;

addEventListener(
	"message",
	(
		e: MessageEvent<{
			mwRect?: unknown;
			mwReach?: unknown;
			mwGround?: unknown;
			mwItems?: unknown;
			mwOver?: unknown;
		}>,
	) => {
		if (e.origin !== data.frameOrigin || typeof e.data !== "object" || e.data === null) return;
		const frame = [...document.querySelectorAll("iframe")].find(
			(f) => f.contentWindow === e.source,
		);
		const el = frame?.parentElement;
		if (!frame || !el) return;
		// The pointer is on one of the demo's places, or has left it.
		if ("mwOver" in e.data) {
			return light(typeof e.data.mwOver === "string" ? e.data.mwOver : undefined, false);
		}
		if (!("mwRect" in e.data)) return;
		finished(frame);
		if (redraw && frame.dataset.redrawing) {
			delete frame.dataset.redrawing;
			if (--redraw.left === 0) {
				document.documentElement.dataset.redrawMs = String(
					Math.round(performance.now() - redraw.started),
				);
				const { after } = redraw;
				redraw = undefined;
				after();
			}
		}
		const r = e.data.mwRect;
		if (!isRect(r)) {
			// Not found in this capture: the cell says so plainly.
			el.dataset.note = "not in this capture";
			el.classList.remove("ready");
			return;
		}
		rects.set(el, r);
		const reach = typeof e.data.mwReach === "number" ? e.data.mwReach : 0;
		reaches.set(el, reach);
		const found: Record<string, Rect> = {};
		for (const [id, spot] of Object.entries((e.data.mwItems ?? {}) as Record<string, unknown>)) {
			if (isRect(spot)) found[id] = spot;
		}
		spots.set(el, found);
		// The page takes the right side's page color, and the left side's demos stand on its own.
		const ground = e.data.mwGround;
		if (typeof ground === "string" && (el.dataset.side === "left" || el.dataset.side === "right")) {
			setGround(el.dataset.side, ground);
		}
		// What it needs now: its box and the reach of its shadow. Kept at least as large as before.
		const need = [
			Math.min(Number(el.dataset.w), r[0] + r[2] + reach) - Math.max(0, r[0] - reach),
			Math.min(Number(el.dataset.h), r[1] + r[3] + reach) - Math.max(0, r[1] - reach),
		];
		el.dataset.drawnW = String(Math.ceil(need[0]));
		el.dataset.drawnH = String(Math.ceil(need[1]));
		el.dataset.needW = String(Math.max(Number(el.dataset.needW), Math.ceil(need[0])));
		el.dataset.needH = String(Math.max(Number(el.dataset.needH), Math.ceil(need[1])));
		delete el.dataset.note;
		layout(el);
		el.classList.add("ready");
	},
);

// Cells are sized for the room they have; a resized window gives them a different room.
addEventListener("resize", () => {
	for (const el of document.querySelectorAll<HTMLElement>(".cell")) layout(el);
});

// --- Copy and where -----------------------------------------------------------------------

/** A button that copies a selector. The selector itself is not shown: hover names it. */
function copyButton(selector: string): HTMLElement {
	const button = h("button", { type: "button", class: "copy", title: selector }, "Copy");
	button.addEventListener("click", async () => {
		let said = "Copied";
		try {
			await navigator.clipboard.writeText(selector);
		} catch {
			// The browser would not copy: the selector is put where Ctrl+C can take it.
			said = "Press Ctrl+C";
			const field = h("input", { class: "copy-field", value: selector, readonly: "" });
			button.after(field);
			(field as HTMLInputElement).select();
			field.addEventListener("blur", () => field.remove());
		}
		button.textContent = said;
		setTimeout(() => {
			button.textContent = "Copy";
		}, 1400);
	});
	return button;
}

/**
 * Every place the pages name, by its id in the inventory ("button/dialog-cancel"): its name,
 * where it is, what else its selector changes, and the page it has a row on, when it has one.
 */
interface Known {
	name: string;
	where: Where;
	also: string[];
	/** The same, but only when Settings is open inside the main window. */
	alsoInMainWindow: string[];
	page?: string;
}
const places = new Map<string, Known>();
for (const page of data.pages) {
	for (const p of page.places) {
		places.set(p.id, {
			name: p.title ?? p.name,
			where: p.where,
			also: (p.also ?? []).map((o) => o.place),
			alsoInMainWindow: (p.alsoInMainWindow ?? []).map((o) => o.place),
			page: page.id,
		});
	}
}
// A place a selector also changes may have no row yet (its page is not built): it is still
// named and shown, from what the inventory says about it.
for (const p of data.pages.flatMap((page) => page.places)) {
	for (const other of [...(p.also ?? []), ...(p.alsoInMainWindow ?? [])]) {
		if (!places.has(other.place)) {
			places.set(other.place, {
				name: other.name,
				where: other.where,
				also: [],
				alsoInMainWindow: [],
			});
		}
	}
}
/** Pictures already asked for, so each is fetched once and is there when pointed at. */
const preloaded = new Set<string>();
function preload(place: string): void {
	const file = data.where[place]?.file;
	if (!file || preloaded.has(file)) return;
	preloaded.add(file);
	new Image().src = `/where/${file}`;
}

// One viewer for the whole page: the screenshot of the screen a place is on, as large as the
// window allows and never cropped, a red circle around the place, and the place's name and the
// way there in a thin strip above it. Pointing at "Where" shows it; it ignores the pointer, so
// it cannot flicker or get in the way, and goes when the pointer leaves. A click pins it: then
// the picture can be shown at its full size and scrolled, the other places its selector changes
// are listed, and Escape or a click beside the picture closes it.
const viewer = h("div", { class: "viewer", hidden: "" });
document.body.append(viewer);
let viewerTimer: ReturnType<typeof setTimeout> | undefined;
/** The control the pinned viewer was opened from: focus goes back there when it closes. */
let pinnedFrom: HTMLElement | undefined;
let returning = false;
/** The place the pinned viewer was opened for, while another is looked at from its list. */
let pinnedPlace: string | undefined;
/** The place the viewer shows right now. */
let shownPlace: string | undefined;

function closeViewer(): void {
	clearTimeout(viewerTimer);
	viewer.hidden = true;
	viewer.classList.remove("pinned", "full");
	viewer.replaceChildren();
	pinnedPlace = undefined;
	shownPlace = undefined;
	const back = pinnedFrom;
	pinnedFrom = undefined;
	if (back) {
		// Focus goes back where it came from, and that is not a request to look again.
		returning = true;
		back.focus();
		returning = false;
	}
}

/** Brings a place's own row on screen, on whichever page it is. */
function goTo(place: string): void {
	const page = places.get(place)?.page;
	if (!page) return;
	if (currentPage()?.id !== page) {
		location.hash = `#${page}/${place}`;
		return;
	}
	history.replaceState(null, "", `#${page}/${place}`);
	const row = document.getElementById(`item-${place.replace("/", "--")}`);
	if (!row) return;
	// An entry the filter hides is brought back first.
	if (row.hidden) clearFilter();
	row.scrollIntoView({ block: "center" });
	row.classList.add("arrived");
	setTimeout(() => row.classList.remove("arrived"), 1800);
	row.querySelector<HTMLElement>(".copy")?.focus();
}

type Picture = HTMLElement & { fit?: () => void };

const SVG = "http://www.w3.org/2000/svg";

/** The picture of one place: the screen it is on, with the ring drawn around the place. */
function pictureOf(place: string, name: string): HTMLElement {
	const shot = data.where[place];
	// A place nothing can take a screenshot of says why, plainly; it is not an error.
	const why = places.get(place)?.where.noPicture;
	const none = () =>
		h("p", { class: "aside" }, why ? `No screenshot: ${why}` : "No screenshot of this place yet.");
	if (!shot) return none();
	const img = h("img", {
		src: `/where/${shot.file}`,
		alt: `${name}, circled in Obsidian`,
	}) as HTMLImageElement;
	const frame: Picture = h("div", { class: "picture" }, img);
	// The ring is the capture agent's design: the middle of its line and its corner radius, in
	// the picture's own pixels. Pure red with a thin light edge, drawn over the clean picture; it
	// scales with the picture, and is never cut where it reaches past the picture's edge.
	const ring = (natural: [number, number]) => {
		if (!shot.circle || frame.querySelector("svg")) return;
		const [x, y, w, hgt] = shot.circle;
		const svg = document.createElementNS(SVG, "svg");
		svg.setAttribute("viewBox", `0 0 ${natural[0]} ${natural[1]}`);
		svg.setAttribute("class", "ring");
		for (const part of ["edge", "line"]) {
			const shape = document.createElementNS(SVG, "rect");
			for (const [k, v] of Object.entries({ x, y, width: w, height: hgt, rx: shot.round ?? 0 })) {
				shape.setAttribute(k, String(v));
			}
			shape.setAttribute("class", part);
			svg.append(shape);
		}
		frame.append(svg);
	};
	// The picture fits the room it has, whole, whatever its shape; at full size it is shown at
	// its own pixels.
	frame.fit = () => {
		const stage = frame.parentElement;
		const natural: [number, number] = shot.size ?? [img.naturalWidth, img.naturalHeight];
		if (!stage || !natural[0] || !natural[1]) return;
		ring(natural);
		const full = viewer.classList.contains("full");
		const k = full
			? 1
			: Math.min((stage.clientWidth - 32) / natural[0], (stage.clientHeight - 32) / natural[1]);
		frame.style.width = `${natural[0] * k}px`;
		frame.style.height = `${natural[1] * k}px`;
		if (full)
			frame.querySelector(".ring .line")?.scrollIntoView({ block: "center", inline: "center" });
	};
	img.addEventListener("load", () => frame.fit?.());
	img.addEventListener("error", () => frame.replaceWith(none()));
	requestAnimationFrame(() => frame.fit?.());
	return frame;
}

const refit = () => (viewer.querySelector(".picture") as Picture | null)?.fit?.();
addEventListener("resize", refit);

function showViewer(place: string, pinned: boolean, from?: HTMLElement): void {
	const found = places.get(place);
	if (!found) return;
	clearTimeout(viewerTimer);
	const { where, page } = found;
	if (pinned && pinnedPlace === undefined) pinnedPlace = place;
	shownPlace = place;
	const stage = h("div", { class: "viewer-stage" }, pictureOf(place, found.name));
	const go = h("button", { type: "button", class: "viewer-go" }, `Go to ${found.name}`);
	go.addEventListener("click", () => {
		pinnedFrom = undefined;
		closeViewer();
		goTo(place);
	});
	const size = h("button", { type: "button" }, "Full size");
	const zoom = () => {
		const full = viewer.classList.toggle("full");
		size.textContent = full ? "Fit the window" : "Full size";
		refit();
	};
	size.addEventListener("click", zoom);
	stage.addEventListener("click", (e) => {
		if (!viewer.classList.contains("pinned") || !(e.target as Element).closest(".picture")) return;
		e.stopPropagation();
		zoom();
	});
	const close = h("button", { type: "button" }, "Close (Esc)");
	close.addEventListener("click", closeViewer);
	// Only when the selector cannot be unique, and only in the pinned view: the other places it
	// changes, each showing its own screenshot when pointed at or focused, and staying on a click.
	const about = pinnedPlace ?? place;
	const known = places.get(about);
	const link = (other: string) => {
		const control = h(
			"button",
			{ type: "button", class: "place-link" },
			places.get(other)?.name ?? other,
		);
		const look = () => {
			preload(other);
			if (other !== shownPlace) showViewer(other, true);
		};
		control.addEventListener("pointerenter", look);
		control.addEventListener("focus", () => {
			if (control.matches(":focus-visible")) look();
		});
		control.dataset.place = other;
		return control;
	};
	const list = (said: string, others: string[]): Child[] =>
		others.length > 0 ? [h("p", {}, said), ...others.map(link)] : [];
	// A slim column beside the picture, with its own scroll: the picture stays the main thing.
	// It is built once for the place the view was opened for and then left alone: looking at
	// another place from it changes the picture and the strip only, so the list never moves under
	// the pointer. Leaving the column goes back to the place the view was opened for.
	const old = viewer.querySelector<HTMLElement>(".viewer-also");
	let also = pinned && old?.dataset.about === about ? old : undefined;
	if (pinned && !also) {
		const lists = [
			...list("This selector also changes:", known?.also ?? []),
			...list("When Settings is open inside the main window:", known?.alsoInMainWindow ?? []),
		];
		if (lists.length > 0) {
			also = h("aside", { class: "viewer-also", "data-about": about }, ...lists);
			also.addEventListener("pointerleave", () => {
				if (pinnedPlace && pinnedPlace !== shownPlace) showViewer(pinnedPlace, true);
			});
		}
	}
	for (const control of also?.querySelectorAll<HTMLElement>(".place-link") ?? []) {
		control.setAttribute("aria-pressed", String(control.dataset.place === place));
	}
	const strip = h(
		"div",
		{ class: "viewer-strip" },
		h("strong", {}, found.name),
		(where.steps ?? []).length > 0 &&
			h("span", { class: "viewer-steps" }, (where.steps ?? []).join("  →  ")),
		// "Go to" is offered only for a place that has a row of its own to go to.
		pinned && h("span", { class: "viewer-actions" }, page && go, size, close),
	);
	const kept = also !== undefined && also === old;
	// Looking from the list keeps the keyboard on the link it is on.
	const inList = kept && also?.contains(document.activeElement);
	if (kept) {
		viewer.querySelector(".viewer-strip")?.replaceWith(strip);
		viewer.querySelector(".viewer-stage")?.replaceWith(stage);
	} else {
		viewer.replaceChildren(...[also, strip, stage].filter((c): c is HTMLElement => Boolean(c)));
	}
	viewer.classList.toggle("pinned", pinned);
	viewer.classList.remove("full");
	viewer.hidden = false;
	if (!pinned) return;
	if (from && pinnedFrom === undefined) pinnedFrom = from;
	if (!inList) (page ? go : size).focus();
}

// A click beside the picture, or Escape, closes the pinned viewer; Tab stays inside it.
viewer.addEventListener("click", (e) => {
	if (viewer.classList.contains("pinned") && !(e.target as Element).closest("button, .picture")) {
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

/** "Where": shows the screen the place is on, the place circled, with the way there. */
function whereButton(place: string): HTMLElement {
	const control = h("button", {
		type: "button",
		class: "where-button",
		"aria-haspopup": "dialog",
		"aria-label": `Where is ${places.get(place)?.name ?? place}`,
	});
	control.innerHTML =
		'<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/></svg>';
	const pinned = () => viewer.classList.contains("pinned");
	// After a short wait while pointed at (so sweeping down the rows shows nothing), at once on
	// keyboard focus, and pinned on a click.
	control.addEventListener("pointerenter", () => {
		preload(place);
		if (pinned()) return;
		clearTimeout(viewerTimer);
		showViewer(place, false);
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
	control.addEventListener("click", () => showViewer(place, true, control));
	return control;
}

// --- Component page -----------------------------------------------------------------------

/** One place in a demo's list: its name, Copy, and where it is. */
function itemRow(place: PlaceData): HTMLElement {
	const name = h("button", { type: "button", class: "item-name" }, place.name);
	const row = h(
		"li",
		{
			class: "item",
			id: `item-${place.id.replace("/", "--")}`,
			"data-label": place.name.toLowerCase(),
		},
		name,
		copyButton(place.selector),
		whereButton(place.id),
	);
	const pinned = () => viewer.classList.contains("pinned");
	// Pointing at the entry rings its button in the demo at once, and shows the screen it is on
	// after a moment's rest (sweeping down the list only moves the ring).
	row.addEventListener("pointerenter", () => {
		light(place.id, true);
		preload(place.id);
	});
	row.addEventListener("pointerleave", () => light(undefined, false));
	name.addEventListener("pointerenter", () => {
		if (pinned()) return;
		clearTimeout(viewerTimer);
		viewerTimer = setTimeout(() => showViewer(place.id, false), 320);
	});
	name.addEventListener("pointerleave", () => {
		if (!pinned()) closeViewer();
	});
	name.addEventListener("focus", () => {
		light(place.id, true);
		if (!pinned() && !returning && name.matches(":focus-visible")) showViewer(place.id, false);
	});
	name.addEventListener("blur", () => {
		light(undefined, false);
		if (!pinned()) closeViewer();
	});
	name.addEventListener("click", () => showViewer(place.id, true, name));
	return row;
}

/** One demo: the piece of Obsidian under each theme, and the list of its places. */
function demoBlock(page: PageData, demo: DemoData): HTMLElement {
	const what = `demo/${demo.id}`;
	const byId = new Map(page.places.map((p) => [p.id, p]));
	const stage = (which: Which) =>
		h(
			"div",
			{ class: `stage ${which}` },
			h("span", { class: "stage-name" }, labelOf(which)),
			h(
				"div",
				{ class: "room" },
				cell(
					page.id,
					what,
					demo.window,
					`${demo.area}${demo.subarea ? `, ${demo.subarea}` : ""}`,
					which,
				),
			),
		);
	return h(
		"div",
		{ class: "demo", "data-what": what },
		h("div", { class: "stages" }, stage("left"), stage("right")),
		h(
			"ul",
			{ class: "items" },
			...demo.items.flatMap((item) => {
				const place = byId.get(item.place);
				return place ? [itemRow(place)] : [];
			}),
		),
	);
}

/** "Settings window" → "area-settings-window": a part of Obsidian, as a place to jump to. */
const areaId = (area: string) => `area-${area.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

function clearFilter(): void {
	const field = document.querySelector<HTMLInputElement>(".filter");
	if (!field || field.value === "") return;
	field.value = "";
	field.dispatchEvent(new Event("input"));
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
		kind,
		typed && detail,
		choice.kind === "path" &&
			h(
				"p",
				{ class: "side-hint" },
				"A theme folder or .css file on the machine the workbench runs on. ~/Holocron/… paths work. Save it and this side redraws.",
			),
		"error" in side && !empty && h("p", { class: "side-error" }, side.error),
	);
}

function renderPage(): void {
	// Elements of the page being left no longer wait their turn, and are no longer watched.
	onScreen.disconnect();
	ahead.disconnect();
	nearby.disconnect();
	urgent.length = 0;
	upcoming.length = 0;
	loading.clear();
	closeViewer();
	renderNav();
	const page = currentPage();
	const ready = data.appCss && data.cmCss;
	// The parts of Obsidian that have demos, in order.
	const areas = page ? [...Map.groupBy(page.demos ?? [], (d) => d.area)] : [];
	const count = (list: DemoData[]) => list.reduce((n, d) => n + d.items.length, 0);
	const filter = h("input", {
		type: "search",
		class: "filter",
		placeholder: "Filter by label",
		"aria-label": "Filter by label",
		spellcheck: "false",
	}) as HTMLInputElement;
	filter.addEventListener("input", () => {
		const q = filter.value.trim().toLowerCase();
		for (const row of main.querySelectorAll<HTMLElement>(".item[data-label]")) {
			row.hidden = q !== "" && !(row.dataset.label ?? "").includes(q);
		}
		for (const part of main.querySelectorAll<HTMLElement>(".area, .subarea, .demo")) {
			part.hidden = !part.querySelector(".item:not([hidden])");
		}
	});
	const jump = h(
		"select",
		{ class: "jump", "aria-label": "Jump to a part of Obsidian" },
		h("option", { value: "" }, "Jump to…"),
		...areas.map(([area, list]) =>
			h("option", { value: areaId(area) }, `${area} (${count(list)})`),
		),
	) as HTMLSelectElement;
	jump.addEventListener("change", () => {
		document.getElementById(jump.value)?.scrollIntoView({ block: "start" });
		jump.value = "";
	});
	const parts: Child[] = [
		h(
			"header",
			{ class: "top" },
			h("h1", {}, page?.title ?? "Miami Wind workbench"),
			page && h("span", { class: "count" }, `${count(page.demos ?? [])} in Obsidian`),
			page && jump,
			page && filter,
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
		...(ready && page
			? areas.map(([area, list]) =>
					h(
						"section",
						{ class: "area", id: areaId(area) },
						h("h2", {}, area),
						...[...Map.groupBy(list, (d) => d.subarea ?? "")].map(([sub, demos]) =>
							h(
								"div",
								{ class: "subarea" },
								sub && h("h3", {}, sub),
								...demos.map((d) => demoBlock(page, d)),
							),
						),
					),
				)
			: []),
	];
	lit = undefined;
	main.replaceChildren(...parts.filter((c): c is Node | string => Boolean(c)));
	main.scrollTop = 0;
	// Now that the stages have their width, each demo takes its size.
	for (const el of main.querySelectorAll<HTMLElement>(".cell")) layout(el);
}

renderPage();
// The address names a page, and may name a place on it: "#buttons/button/dialog-cancel".
let rendered = currentPage()?.id;
const arrive = () => {
	const [, component, place] = decodeURIComponent(location.hash.slice(1)).split("/");
	if (component && place) goTo(`${component}/${place}`);
};
arrive();
addEventListener("hashchange", () => {
	if (currentPage()?.id !== rendered) {
		rendered = currentPage()?.id;
		renderPage();
	}
	arrive();
});

// A theme file one side points at was saved: that side's elements take the new stylesheet in
// place, without being drawn again from nothing. Only the elements on the page now are touched;
// the rest pick the new theme up when they come on screen.
const sheetFor = new Map<string, Promise<string[] | undefined>>();
import.meta.hot?.on("mw:side-changed", async () => {
	const started = performance.now();
	const before = await load();
	if (!before) return;
	for (const which of WHICH) {
		const sha = hashOf(which);
		if (sha === before[which]) continue;
		// A side that became readable, or stopped being so, changes what the page shows.
		if (!sha || !before[which]) return renderPage();
		const frames = [
			...document.querySelectorAll<HTMLIFrameElement>(`.cell[data-side="${which}"] iframe`),
		];
		// What is on screen takes the new stylesheet first; the elements drawn ahead of the scroll
		// follow once those have answered.
		const seen = frames.filter((f) => {
			const r = (f.parentElement as HTMLElement).getBoundingClientRect();
			return r.bottom > 0 && r.top < innerHeight;
		});
		const send = (list: HTMLIFrameElement[], counted: boolean) => {
			for (const frame of list) {
				const el = frame.parentElement as HTMLElement;
				const [kind = "", ...id] = (el.dataset.what ?? "").split("/");
				const key = `${sha} ${el.dataset.page} ${el.dataset.what}`;
				let href = sheetFor.get(key);
				if (!href) {
					href = fetch(
						`/api/sheet?side=${sha}&page=${encodeURIComponent(el.dataset.page ?? "")}&kind=${kind}&id=${encodeURIComponent(id.join("/"))}`,
					).then(async (res) =>
						res.ok ? ((await res.json()) as { hrefs: string[] }).hrefs : undefined,
					);
					sheetFor.set(key, href);
				}
				if (counted) frame.dataset.redrawing = "1";
				void href.then((url) => {
					if (url) frame.contentWindow?.postMessage({ mwSheet: url }, data.frameOrigin);
					// The stylesheet could not be had: the element is drawn again from nothing.
					else frame.src = frameUrl(sha, el.dataset.page ?? "", el.dataset.what ?? "");
				});
			}
		};
		const rest = () =>
			send(
				frames.filter((f) => !seen.includes(f)),
				false,
			);
		if (seen.length === 0) {
			document.documentElement.dataset.redrawMs = "0";
			rest();
		} else {
			redraw = { started, left: seen.length, after: rest };
			send(seen, true);
		}
	}
});

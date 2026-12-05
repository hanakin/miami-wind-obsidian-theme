// Builds the document one live picture shows. The markup is drawn by capture's own replay code
// (capture/scripts/replay.ts): the same steps the coverage check and the compare tool run, so
// there is no second copy of those steps. After that the picture is made live: it reacts to the
// pointer and the keyboard as the element does in Obsidian.
//
// The captured markup is untrusted. It is stripped of scripts and inline handlers here, the frame
// is sandboxed, and the response headers (frameCsp) let only this file's one script run.
import type { Page } from "playwright";
import { INPAGE } from "../../capture/scripts/inpage.ts";
import { type ReplayOptions, replayFixture } from "../../capture/scripts/replay.ts";

/** Removes script elements and inline event handlers from captured HTML. */
export function sanitize(html: string): string {
	return html
		.replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
		.replace(/<\/?script\b[^>]*>/gi, "")
		.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
}

/** What the shared replay needs for one fixture: the same arguments the compare tool hands it. */
export interface ReplayInput {
	html: string;
	sizes: Parameters<typeof replayFixture>[2];
	canvases: Parameters<typeof replayFixture>[3];
	frames: Parameters<typeof replayFixture>[4];
	trimSelector: string | null;
	options: ReplayOptions;
}

/**
 * The shared replay as text to run in the frame: the very function replayFixture would run in a
 * page, and the arguments it would pass. Taken by calling replayFixture with a stand-in page that
 * records them instead of running them.
 */
export async function replayCall(input: ReplayInput): Promise<{ source: string; args: unknown }> {
	let call: { source: string; args: unknown } | undefined;
	const page = {
		evaluate: async (fn: unknown, args: unknown) => {
			call = { source: String(fn), args };
			return { why: "" };
		},
	} as unknown as Page;
	await replayFixture(
		page,
		sanitize(input.html),
		input.sizes,
		input.canvases,
		input.frames,
		input.trimSelector,
		input.options,
	);
	if (!call) throw new Error("The shared replay did not run its page step.");
	return call;
}

// Text placed inside a <script>: nothing in it may close the element or open a comment.
const inScript = (text: string) =>
	text.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
const asData = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");

/**
 * Runs after the replay, in a live picture. It finds the element to show and leaves only it on
 * the page: everything else in the window is hidden, and the page behind is the theme's own
 * page color, which the workbench is told so each side has one ground. Pointing, pressing and the keyboard reach the element, and only it, as in
 * Obsidian. It tells the workbench where the element is, and takes the workbench's word on
 * states to hold, classes and attributes to set, and a new stylesheet after a theme edit.
 *
 * `pick` is the element's selector inside the capture (null: the capture's own target); `match`
 * says which match of it is meant. `page` is the workbench's origin, the only one listened to
 * and reported to.
 */
const live = (pick: string | null, page: string, match: number, markup: string | null) => `
	const pick = ${asData(pick)};
	const MATCH = ${asData(match)};
	const MARKUP = ${asData(markup)};
	// States the element's surroundings hold throughout: "hover" for an element Obsidian shows
	// only while what it sits in is pointed at (found out below).
	let PARENTS = [];
	// And a state the element itself holds throughout: "hover" for one that is invisible until it
	// is pointed at itself.
	let SELF = [];
	const PAGE = ${asData(page)};
	const visible = (e) => e.getClientRects().length > 0 && e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
	// Really showing: the point at its middle is the element, not something over it.
	const onTop = (e) => {
		const r = e.getBoundingClientRect();
		const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
		return hit !== null && (e.contains(hit) || hit.contains(e));
	};
	const tell = (message) => {
		document.documentElement.dataset.mw = JSON.stringify(message);
		if (parent !== window) parent.postMessage(message, PAGE);
	};
	// A capture taken while pointed at carries that state's marks: the live picture starts at rest.
	// A capture made to show one place (the element is marked as that place) is the exception:
	// what was pointed at around the element is what makes it show (the row its button appears
	// on), so those marks stay on everything but the element itself.
	const KEPT = pick && pick.startsWith("[data-capture-place")
		? [...document.querySelectorAll("[data-capture-state]")].map((e) => [e, e.getAttribute("data-capture-state") ?? ""])
		: [];
	for (const e of document.querySelectorAll("[data-capture-state]")) e.removeAttribute("data-capture-state");
	for (const [e, marks] of KEPT) e.setAttribute("data-capture-state", marks);
	const found = pick ? [...document.querySelectorAll(pick)] : [document.querySelector("[data-capture-target]")].filter(Boolean);
	const KNOWN = ["hover", "active", "focus", "focus-visible", "focus-within"];
	const UP = ["hover", "active", "focus-within"];
	// Whatever is still moving is taken to where it lands before it is looked at or measured: a drawer's rows
	// slide and grow into place for a third of a second, and a state may ease in. Measured on the
	// way, the element would be shown a few pixels short until it arrived. (One that never ends,
	// a spinner, cannot be finished and is left turning.)
	const settle = () => {
		for (const moving of document.getAnimations()) {
			try {
				moving.finish();
			} catch {}
		}
	};
	// States held from the workbench, as the marks the stylesheet answers to (live-css.ts). Like
	// the real states, pointing and pressing also apply to everything the element sits in.
	const hold = (el, asked) => {
		const states = [...new Set([...SELF, ...asked])];
		for (const e of document.querySelectorAll("[data-capture-state]")) e.removeAttribute("data-capture-state");
		for (const [e, marks] of KEPT) if (e !== el) e.setAttribute("data-capture-state", marks);
		if (states.length > 0) el.setAttribute("data-capture-state", states.join(" "));
		const up = [...new Set([...PARENTS, ...states.filter((s) => UP.includes(s))])].filter((s) => KNOWN.includes(s));
		for (let a = el.parentElement; a && up.length > 0; a = a.parentElement) {
			const had = (a.getAttribute("data-capture-state") ?? "").split(" ").filter(Boolean);
			a.setAttribute("data-capture-state", [...new Set([...had, ...up])].join(" "));
		}
		// A state that eases in (a button that fades in on its row) is taken to its end.
		settle();
	};
	const choose = () => {
		const meant = found[MATCH];
		if (meant && visible(meant)) return meant;
		return found.find((e) => visible(e) && onTop(e)) ?? found.find(visible);
	};
	let el = choose();
	if (!el && found.length > 0) {
		// Not there at rest: some elements show only while what they sit in is pointed at (a
		// "Link" button on its row). Hold that, and look again.
		PARENTS = ["hover"];
		hold(found[MATCH] ?? found[0], []);
		el = choose();
	}
	if (!el && found.length > 0) {
		// Still not there: an element Obsidian shows only while the element itself is pointed at
		// (the bar that adds a row to a table). It is invisible at rest in Obsidian too, so here
		// it is drawn as it is when pointed at, always.
		SELF = ["hover"];
		hold(found[MATCH] ?? found[0], []);
		el = choose();
	}
	if (!el) return tell({ mwRect: null });
	// A type no capture shows is drawn from the inventory's markup, put where the picked element
	// sits, so everything around it is Obsidian's own. (Text set as markup here cannot run: the
	// page's policy lets only this one script run.)
	if (MARKUP) {
		const made = document.createElement("template");
		made.innerHTML = MARKUP;
		const first = made.content.firstElementChild;
		if (!first) return tell({ mwRect: null });
		el.replaceWith(first);
		el = first;
	}
	hold(el, []);
	// Never cut. An element scrolled partly out of what holds it (the end of a toolbar, a row far
	// down a list) is scrolled back in. One that still does not fit inside something that cuts
	// its overflow is let out of it: that holder stops cutting, here in the picture only.
	// (Scrolled by hand: scrollIntoView would also scroll the workbench page around the picture.)
	for (let a = el.parentElement; a; a = a.parentElement) {
		const r = el.getBoundingClientRect();
		const root = a === document.documentElement;
		const c = root ? { left: 0, top: 0, right: innerWidth, bottom: innerHeight } : a.getBoundingClientRect();
		if (r.top < c.top) a.scrollTop -= c.top - r.top;
		else if (r.bottom > c.bottom) a.scrollTop += Math.min(r.bottom - c.bottom, r.top - c.top);
		if (r.left < c.left) a.scrollLeft -= c.left - r.left;
		else if (r.right > c.right) a.scrollLeft += Math.min(r.right - c.right, r.left - c.left);
	}
	const uncut = () => {
		const r = el.getBoundingClientRect();
		for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
			const style = getComputedStyle(a);
			if (style.overflowX === "visible" && style.overflowY === "visible") continue;
			const c = a.getBoundingClientRect();
			if (r.left < c.left - 0.5 || r.top < c.top - 0.5 || r.right > c.right + 0.5 || r.bottom > c.bottom + 0.5) {
				a.style.setProperty("overflow", "visible", "important");
			}
		}
	};
	uncut();

	// Only the element is left to see. What it sits in is hidden but still there, so every rule
	// that reaches the element through it still applies, and pointing at the element still points
	// at what it sits in. The page behind is the theme's own page color (--background-primary),
	// the same for every element of a side; a background the element's own rules paint is part
	// of the element and shows on it.
	const alone = document.createElement("style");
	alone.textContent = "body { visibility: hidden !important; } [data-mw-shown] { visibility: visible !important; }";
	let ground = "";
	const isolate = () => {
		ground = getComputedStyle(document.body).getPropertyValue("--background-primary").trim();
		if (ground) document.documentElement.style.setProperty("background", ground, "important");
		el.setAttribute("data-mw-shown", "");
		if (!alone.isConnected) document.head.appendChild(alone);
	};
	isolate();

	// The states held now, to put back after looking at the others.
	let held = [];
	// How far the element's shadow and outline reach beyond its box as it is styled right now.
	const reachNow = () => {
		const style = getComputedStyle(el);
		let far = 0;
		for (const shadow of style.boxShadow.split(/,(?![^(]*\\))/)) {
			if (/inset|none/.test(shadow)) continue;
			const n = shadow.replace(/rgba?\\([^)]*\\)|#\\w+/g, "").match(/-?[\\d.]+px/g)?.map(parseFloat) ?? [];
			const [x = 0, y = 0, blur = 0, spread = 0] = n;
			far = Math.max(far, Math.max(Math.abs(x), Math.abs(y)) + blur + spread);
		}
		if (style.outlineStyle !== "none") far = Math.max(far, parseFloat(style.outlineWidth) + Math.max(0, parseFloat(style.outlineOffset)));
		return far;
	};
	// The room the element needs so that it is never cut: its box and the reach of its shadow and
	// outline, not only at rest but pointed at, pressed and focused too (a focus ring is a shadow
	// that is not there at rest). Each state is held for a moment to be measured.
	const room = () => {
		let [left, top, right, bottom, far] = [Infinity, Infinity, -Infinity, -Infinity, 0];
		// At rest, pointed at, pressed (which is also pointed at), and focused from the keyboard
		// (which is :focus and :focus-visible together). Each one restyles the whole window, so
		// no more are held than these four.
		for (const states of [[], ["hover"], ["hover", "active"], ["focus", "focus-visible"]]) {
			hold(el, [...new Set([...held, ...states])]);
			const r = el.getBoundingClientRect();
			[left, top, right, bottom] = [Math.min(left, r.left), Math.min(top, r.top), Math.max(right, r.right), Math.max(bottom, r.bottom)];
			far = Math.max(far, reachNow());
		}
		hold(el, held);
		// A little is always kept, so a hairline at the edge is not lost to rounding.
		return { rect: [left, top, right - left, bottom - top], reach: Math.min(48, Math.ceil(far) + 2) };
	};
	let last;
	const say = ({ rect, reach }) => {
		last = { rect, reach };
		const [x, y, w, h] = rect;
		const shown = w > 0 && h > 0 && y + h > 0 && x + w > 0 && y < innerHeight && x < innerWidth;
		tell({ mwRect: shown ? rect : null, mwReach: reach, mwGround: ground });
	};
	const report = () => say(room());
	// After a theme edit the element shows the new styles at once: it is measured as it stands,
	// and keeps at least the room it had. Measuring its other states again restyles the whole
	// window four times over, so that follows a moment later, and corrects the room if a state
	// now needs more.
	let later;
	const quick = () => {
		settle();
		const r = el.getBoundingClientRect();
		const [x, y, w, h] = last?.rect ?? [r.left, r.top, r.width, r.height];
		const [left, top] = [Math.min(x, r.left), Math.min(y, r.top)];
		say({
			rect: [left, top, Math.max(x + w, r.right) - left, Math.max(y + h, r.bottom) - top],
			reach: Math.max(last?.reach ?? 0, Math.min(48, Math.ceil(reachNow()) + 2)),
		});
		clearTimeout(later);
		later = setTimeout(report, 600 + Math.random() * 600);
	};

	// The keyboard reaches this element only, and only when Obsidian lets it take focus.
	for (const f of document.querySelectorAll("a[href], button, input, select, textarea, summary, [tabindex], [contenteditable]")) {
		if (!el.contains(f)) f.setAttribute("tabindex", "-1");
	}

	addEventListener("message", (e) => {
		if (e.source !== parent || e.origin !== PAGE || !e.data) return;
		// After a theme edit: the same picture, with the new stylesheet in place of the old.
		if (Array.isArray(e.data.mwSheet)) {
			// Only the stylesheets that changed are taken again (the theme's, not Obsidian's own).
			const links = [...document.querySelectorAll("link[data-replay]")];
			const changed = links.filter((link, i) => typeof e.data.mwSheet[i] === "string" && link.getAttribute("href") !== e.data.mwSheet[i]);
			if (links.length !== e.data.mwSheet.length) return tell({ mwRect: null });
			if (changed.length === 0) return report();
			let waiting = changed.length;
			for (const link of changed) {
				const next = link.cloneNode();
				next.href = e.data.mwSheet[links.indexOf(link)];
				next.addEventListener("load", () => {
					link.remove();
					if (--waiting > 0) return;
					isolate();
					quick();
				});
				next.addEventListener("error", () => tell({ mwRect: null }));
				link.after(next);
			}
			return;
		}
		const set = e.data.mwSet;
		if (!set || !Array.isArray(set.states) || !Array.isArray(set.toggles)) return;
		held = set.states.filter((s) => KNOWN.includes(s));
		hold(el, held);
		// Everything switched off first, then everything switched on: two states may set the same
		// attribute (":disabled" and "[disabled]"), and one being off must not undo the other.
		for (const on of [false, true]) {
			for (const t of set.toggles) {
				if (Boolean(t.on) !== on) continue;
				if (typeof t.class === "string") el.classList.toggle(t.class, on);
				if (Array.isArray(t.attr) && typeof t.attr[0] === "string") {
					if (on) el.setAttribute(t.attr[0], String(t.attr[1] ?? ""));
					else el.removeAttribute(t.attr[0]);
				}
			}
		}
		report();
	});
	report();
	// An element that changes size or moves afterwards (an icon or a font arriving late, in it or
	// in anything it sits in) says so again, so its room is never left a few pixels short.
	let size = "";
	const sized = () => {
		const r = el.getBoundingClientRect();
		return Math.round(r.width) + "x" + Math.round(r.height) + "@" + Math.round(r.x) + "," + Math.round(r.y);
	};
	size = sized();
	const again = () => {
		if (sized() === size) return;
		report();
		size = sized();
	};
	const watch = new ResizeObserver(again);
	for (let a = el; a; a = a.parentElement) watch.observe(a);
	// One that slides or grows into place (a drawer's rows do) is measured again where it lands.
	for (const done of ["transitionend", "animationend"]) document.addEventListener(done, again, true);
	for (const moving of document.getAnimations()) moving.finished.then(again, () => {});
	// So is one pushed along by something beside it that a late font or image resized.
	document.fonts.addEventListener("loadingdone", again);
	document.addEventListener("load", again, true);
	addEventListener("load", again);`;

/** What a demo's picture is told: its container, its places, and the pieces brought into it. */
export interface Scene {
	container: string;
	/** Repeated things to take out when they hold none of the demo's places. */
	trim?: string;
	items: { id: string; pick: string; match?: number; graft?: number; first?: boolean }[];
	/** Pieces of other captures: their markup (already made safe), read as XML when `xml`. */
	/** Shown this wide around the first item, when the container is a long bar. */
	around?: number;
	/** Layout for the sample's own container, as CSS (pages.ts, Demo.style). */
	style?: string;
	grafts: { html: string; xml: boolean; take?: string; into: string; plain?: string[] }[];
}

/**
 * Runs after the replay, in a demo's picture: a whole part of Obsidian (a tab bar, a dialog, a
 * sidebar), live. Nothing is hidden: the window is drawn as it was captured and the workbench
 * shows the part of it the container takes up, so the container sits on its real background.
 * Pointing, pressing and the keyboard work as in Obsidian.
 *
 * It tells the workbench where the container is and where each of its places is, and which place
 * the pointer is on. It takes the workbench's word on a place to show as pointed at (one that is
 * only there while its row is pointed at), and on a new stylesheet after a theme edit.
 */
const scene = (o: Scene, page: string) => `
	const PAGE = ${asData(page)};
	const SCENE = ${asData(o)};
	const tell = (message) => {
		document.documentElement.dataset.mw = JSON.stringify(message);
		if (parent !== window) parent.postMessage(message, PAGE);
	};
	// The picture starts at rest: a capture taken while pointed at carries that state's marks.
	const rest = (root) => {
		for (const e of root.querySelectorAll("[data-capture-state]")) e.removeAttribute("data-capture-state");
	};
	rest(document);
	const mark = (el, id) => el?.setAttribute("data-mw-item", ((el.getAttribute("data-mw-item") ?? "") + " " + id).trim());
	for (const item of SCENE.items) {
		if (item.graft === undefined && !item.first) mark(document.querySelectorAll(item.pick)[item.match ?? 0], item.id);
	}
	// Pieces of other captures are found there, with their places, and put where they belong.
	SCENE.grafts.forEach((graft, at) => {
		const other = new DOMParser().parseFromString(graft.html, graft.xml ? "application/xhtml+xml" : "text/html");
		for (const item of SCENE.items) {
			if (item.graft === at) mark(other.querySelectorAll(item.pick)[item.match ?? 0], item.id);
		}
		// The piece: what the graft names, or the marked thing itself.
		const piece = other.querySelector(graft.take ?? "[data-mw-item]");
		const into = document.querySelector(graft.into);
		if (!piece || !into) return;
		rest(piece);
		// It comes in as one more of its kind, not as the one that is open: in its own capture it
		// was the active tab, and a tab bar has one of those.
		for (const name of graft.plain ?? []) piece.classList.remove(name);
		// The capture kept a tab's title as its label and left the title's own text out: it is
		// put back, so the tab reads as it did.
		for (const title of piece.querySelectorAll("[data-capture-placeholder][class$='-title']")) {
			if (title.textContent || !piece.getAttribute("aria-label")) continue;
			title.textContent = piece.getAttribute("aria-label");
			title.removeAttribute("data-capture-placeholder");
		}
		into.append(document.importNode(piece, true));
	});
	const seen = (e) => e.getClientRects().length > 0;
	// A place whose own capture is another one: the first thing its selector matches.
	for (const item of SCENE.items) {
		if (item.first) mark([...document.querySelectorAll(item.pick)].find((e) => seen(e) && !e.hasAttribute("data-mw-item")), item.id);
	}
	// The demo is kept small: of the repeated things named to trim (rows of a Settings page),
	// those that hold none of its places are taken out.
	if (SCENE.trim) {
		for (const e of document.querySelectorAll(SCENE.trim)) {
			if (!e.matches("[data-mw-item]") && !e.querySelector("[data-mw-item]")) e.remove();
		}
	}
	if (SCENE.style) {
		const layout = document.createElement("style");
		layout.textContent = SCENE.style;
		document.head.append(layout);
	}
	// The container: one element, or several whose common box is shown.
	const boxes = [...document.querySelectorAll(SCENE.container)].filter(seen);
	const box = boxes[0];
	if (!box) return tell({ mwRect: null });
	const ground = getComputedStyle(document.body).getPropertyValue("--background-primary").trim();
	if (ground) document.documentElement.style.setProperty("background", ground, "important");
	// Whatever is still moving is taken to where it lands before it is measured.
	const settle = () => {
		for (const moving of document.getAnimations()) {
			try {
				moving.finish();
			} catch {}
		}
	};
	// How far the container's shadow and outline reach beyond its box.
	const reach = () => {
		const style = getComputedStyle(box);
		let far = 0;
		for (const shadow of style.boxShadow.split(/,(?![^(]*\\))/)) {
			if (/inset|none/.test(shadow)) continue;
			const n = shadow.replace(/rgba?\\([^)]*\\)|#\\w+/g, "").match(/-?[\\d.]+px/g)?.map(parseFloat) ?? [];
			const [x = 0, y = 0, blur = 0, spread = 0] = n;
			far = Math.max(far, Math.max(Math.abs(x), Math.abs(y)) + blur + spread);
		}
		// A small margin of it is shown, not all: a dialog's wide shadow would put it in a large
		// empty box.
		return Math.min(12, Math.ceil(far));
	};
	const rect = (e) => {
		const r = e.getBoundingClientRect();
		return [r.left, r.top, r.width, r.height];
	};
	const around = () => {
		const all = boxes.filter(seen).map((e) => e.getBoundingClientRect());
		const [l, t] = [Math.min(...all.map((r) => r.left)), Math.min(...all.map((r) => r.top))];
		const [w, h] = [Math.max(...all.map((r) => r.right)) - l, Math.max(...all.map((r) => r.bottom)) - t];
		// Of a long bar, only the part around its first item.
		const first = SCENE.around && w > SCENE.around ? document.querySelector("[data-mw-item]")?.getBoundingClientRect() : null;
		if (!first) return [l, t, w, h];
		// Never less than the item itself, with a little beside it.
		const wide = Math.min(w, Math.max(SCENE.around, first.width + 16));
		const from = Math.min(Math.max(l, first.left + first.width / 2 - wide / 2), l + w - wide);
		return [from, t, wide, h];
	};
	let told = "";
	const report = () => {
		settle();
		const items = {};
		for (const e of document.querySelectorAll("[data-mw-item]")) {
			if (!seen(e)) continue;
			for (const id of e.getAttribute("data-mw-item").split(" ")) items[id] = rect(e);
		}
		const message = { mwRect: around(), mwReach: reach(), mwGround: ground, mwItems: items };
		// Said again only when something has changed.
		if (JSON.stringify(message) === told) return;
		told = JSON.stringify(message);
		tell(message);
	};
	// Which place the pointer is on.
	let over = null;
	const point = (id) => {
		if (id === over) return;
		over = id;
		if (parent !== window) parent.postMessage({ mwOver: id }, PAGE);
	};
	document.addEventListener("pointerover", (e) => point(e.target.closest?.("[data-mw-item]")?.getAttribute("data-mw-item").split(" ")[0] ?? null));
	document.documentElement.addEventListener("pointerleave", () => point(null));
	addEventListener("message", (e) => {
		if (e.source !== parent || e.origin !== PAGE || !e.data) return;
		// After a theme edit: the same picture, with the new stylesheet in place of the old.
		if (Array.isArray(e.data.mwSheet)) {
			const links = [...document.querySelectorAll("link[data-replay]")];
			if (links.length !== e.data.mwSheet.length) return tell({ mwRect: null });
			const changed = links.filter((link, i) => link.getAttribute("href") !== e.data.mwSheet[i]);
			told = "";
			if (changed.length === 0) return report();
			let waiting = changed.length;
			for (const link of changed) {
				const next = link.cloneNode();
				next.href = e.data.mwSheet[links.indexOf(link)];
				next.addEventListener("load", () => {
					link.remove();
					if (--waiting === 0) report();
				});
				next.addEventListener("error", () => tell({ mwRect: null }));
				link.after(next);
			}
			return;
		}
		// A place pointed at in the workbench's list is shown as when its row is pointed at, so a
		// button that is only there then can be seen.
		if ("mwShow" in e.data) {
			rest(document);
			const shown = typeof e.data.mwShow === "string" ? document.querySelector('[data-mw-item~="' + CSS.escape(e.data.mwShow) + '"]') : null;
			for (let a = shown; a; a = a.parentElement) a.setAttribute("data-capture-state", "hover");
			report();
		}
	});
	report();
	// Said again when the container or anything in it changes size or place.
	const watch = new ResizeObserver(report);
	for (let a = box; a; a = a.parentElement) watch.observe(a);
	for (const done of ["transitionend", "animationend", "scroll"]) document.addEventListener(done, report, true);
	document.fonts.addEventListener("loadingdone", report);
	document.addEventListener("load", report, true);`;

/**
 * The frame's document: an empty page with the stylesheet, and one script that installs
 * capture's page helpers, runs the shared replay on the fixture, then makes the picture live
 * (see `live`). `stylesheets` are the URLs of the fixture's stylesheets in their recorded order;
 * `quirks` replays a fixture captured in quirks mode without a doctype, as it was.
 */
export function frameDocument(o: {
	call: { source: string; args: unknown };
	stylesheets: string[];
	pick: string | null;
	/** The workbench page's origin. */
	page: string;
	/** Which match of `pick` is meant, counted from 0. */
	match?: number;
	/** Markup to draw in place of the picked element (pages.ts, Shown.markup). */
	markup?: string;
	/** A demo: a whole container and its places, in place of one picked element. */
	scene?: Scene;
	nonce: string;
	quirks: boolean;
}): string {
	const script = `
// Nothing in the picture goes anywhere: a press shows its state and that is all.
addEventListener("click", (e) => e.preventDefault(), true);
addEventListener("submit", (e) => e.preventDefault(), true);
addEventListener("load", async () => {
	${INPAGE}
	// After drawing, the replay notes for the compare tool which pixels around the target a
	// neighbor covers: one hit test per pixel, seconds of work, and only invisible marks come of
	// it. A picture needs none of them, so here those hit tests find nothing. What is drawn is
	// the same; the replay itself is untouched.
	document.elementsFromPoint = () => [];
	try {
		await (${o.call.source})(${asData(o.call.args)});
	} catch (e) {
		// A step the sandbox does not allow (reaching into a nested frame) ends the replay early;
		// what was drawn so far is still shown.
		console.warn("replay stopped:", e);
	}
	delete document.elementsFromPoint;
	await document.fonts.ready;
	${o.scene ? scene(o.scene, o.page) : live(o.pick, o.page, o.match ?? 0, o.markup ? sanitize(o.markup) : null)}
});`;
	return `${o.quirks ? "" : "<!doctype html>"}<html><head><meta charset="utf-8">${o.stylesheets.map((href) => `<link data-replay rel="stylesheet" href="${href}">`).join("")}<script nonce="${o.nonce}">${inScript(script)}</script></head><body></body></html>`;
}

/**
 * What a frame may do. It is sandboxed at its own address (`origin`, never the workbench's): its
 * one nonce'd script may run and reach the frames nested in its own document, and nothing else
 * may run. It may load the stylesheets, fonts and images served at that same address, inline
 * styles, and data: content the replay writes. No other network. Only the workbench page
 * (`page`) may show it.
 */
export function frameCsp(origin: string, page: string, nonce: string): string {
	return [
		"sandbox allow-scripts allow-same-origin",
		"default-src 'none'",
		`style-src ${origin}/css/ 'unsafe-inline'`,
		`font-src ${origin}/assets/ data:`,
		// Images: the app's own icons, the PDF viewer's, and pictures the replay writes as data:.
		`img-src ${origin}/assets/public/ ${origin}/assets/lib/pdfjs/images/ data:`,
		// The replay reads recorded canvas pixels from data: URLs.
		"connect-src data:",
		`script-src 'nonce-${nonce}'`,
		// Captured srcdoc iframes only; they inherit this policy.
		"frame-src about:",
		"base-uri 'none'",
		"form-action 'none'",
		`frame-ancestors ${page}`,
	].join("; ");
}

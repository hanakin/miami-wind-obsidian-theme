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
 * Runs after the replay, in a live picture. It finds the element to show, makes the picture
 * behave as it does in Obsidian (pointing, pressing and the keyboard reach the element, and only
 * it), tells the workbench where the element sits and how it looks, and takes the workbench's
 * switches: states to hold, classes and attributes to set.
 *
 * `pick` is the element's selector inside the capture (null: the capture's own target). `page`
 * is the workbench's origin, the only one listened to and reported to. With `where`, the element
 * is only outlined, for the "where is it" picture. `match` says which match of `pick` is meant.
 */
const live = (pick: string | null, page: string, where: boolean, match: number) => `
	const pick = ${asData(pick)};
	const MATCH = ${asData(match)};
	// States the element's surroundings hold throughout: "hover" for an element Obsidian shows
	// only while what it sits in is pointed at (found out below).
	let PARENTS = [];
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
	for (const e of document.querySelectorAll("[data-capture-state]")) e.removeAttribute("data-capture-state");
	const found = pick ? [...document.querySelectorAll(pick)] : [document.querySelector("[data-capture-target]")].filter(Boolean);
	const KNOWN = ["hover", "active", "focus", "focus-visible", "focus-within"];
	const UP = ["hover", "active", "focus-within"];
	// States held from the workbench, as the marks the stylesheet answers to (live-css.ts). Like
	// the real states, pointing and pressing also apply to everything the element sits in.
	const hold = (el, states) => {
		for (const e of document.querySelectorAll("[data-capture-state]")) e.removeAttribute("data-capture-state");
		if (states.length > 0) el.setAttribute("data-capture-state", states.join(" "));
		const up = [...new Set([...PARENTS, ...states.filter((s) => UP.includes(s))])].filter((s) => KNOWN.includes(s));
		if (up.length === 0) return;
		for (let a = el.parentElement; a; a = a.parentElement) a.setAttribute("data-capture-state", up.join(" "));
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
	if (!el) return tell({ mwRect: null });
	hold(el, []);
	// Captured far down a long list: brought into the window, so there is something to show.
	const at = el.getBoundingClientRect();
	if (at.bottom <= 0 || at.top >= innerHeight || at.right <= 0 || at.left >= innerWidth) {
		el.scrollIntoView({ block: "center", inline: "center" });
	}

	// What the workbench says about how a placement differs is read from these.
	const LOOK = ["background-color", "color", "border-top-color", "border-top-width", "border-top-style", "border-top-left-radius", "padding-top", "padding-right", "padding-bottom", "padding-left", "height", "font-size", "font-weight", "box-shadow", "opacity"];
	const report = () => {
		const r = el.getBoundingClientRect();
		const shown = r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
		// The line or block around a small element, so the crop can show what is beside it.
		let around = el;
		while (around.parentElement && around.getBoundingClientRect().width < 240) around = around.parentElement;
		const c = around.getBoundingClientRect();
		const style = getComputedStyle(el);
		tell({
			mwRect: shown ? [r.x, r.y, r.width, r.height] : null,
			mwAround: [c.x, c.width],
			mwLook: Object.fromEntries(LOOK.map((p) => [p, style.getPropertyValue(p)])),
		});
	};
	if (${where}) {
		// A picture of the place: the element is outlined, and nothing reacts.
		const r = el.getBoundingClientRect();
		const mark = document.createElement("div");
		mark.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;border:2px solid #f472b6;border-radius:6px;left:" + (r.x - 5) + "px;top:" + (r.y - 5) + "px;width:" + (r.width + 10) + "px;height:" + (r.height + 10) + "px";
		document.body.appendChild(mark);
		return report();
	}

	// The keyboard reaches this element only, and only when Obsidian lets it take focus.
	for (const f of document.querySelectorAll("a[href], button, input, select, textarea, summary, [tabindex], [contenteditable]")) {
		if (!el.contains(f)) f.setAttribute("tabindex", "-1");
	}

	addEventListener("message", (e) => {
		if (e.source !== parent || e.origin !== PAGE) return;
		const set = e.data && e.data.mwSet;
		if (!set || !Array.isArray(set.states) || !Array.isArray(set.toggles)) return;
		hold(el, set.states.filter((s) => KNOWN.includes(s)));
		for (const t of set.toggles) {
			if (typeof t.class === "string") el.classList.toggle(t.class, Boolean(t.on));
			if (Array.isArray(t.attr) && typeof t.attr[0] === "string") {
				if (t.on) el.setAttribute(t.attr[0], String(t.attr[1] ?? ""));
				else el.removeAttribute(t.attr[0]);
			}
		}
		report();
	});
	report();`;

/**
 * The frame's document: an empty page with the stylesheet, and one script that installs
 * capture's page helpers, runs the shared replay on the fixture, then makes the picture live
 * (see `live`). `stylesheet` is the URL of the fixture's stylesheets in their recorded order;
 * `quirks` replays a fixture captured in quirks mode without a doctype, as it was.
 */
export function frameDocument(o: {
	call: { source: string; args: unknown };
	stylesheet: string;
	pick: string | null;
	/** The workbench page's origin. */
	page: string;
	where: boolean;
	/** Which match of `pick` is meant, counted from 0. */
	match?: number;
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
	${live(o.pick, o.page, o.where, o.match ?? 0)}
});`;
	return `${o.quirks ? "" : "<!doctype html>"}<html><head><meta charset="utf-8"><link id="replay" rel="stylesheet" href="${o.stylesheet}"><script nonce="${o.nonce}">${inScript(script)}</script></head><body></body></html>`;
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

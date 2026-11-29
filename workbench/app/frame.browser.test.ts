// Runs the built frame document in a real browser, under its real policy: what the string tests
// cannot show.
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import { frameCsp, frameDocument, replayCall } from "./frame.ts";
import { liveCss } from "./live-css.ts";

let browser: Browser;
beforeAll(async () => {
	browser = await chromium.launch();
});
afterAll(async () => {
	await browser.close();
});

const origin = "http://127.0.0.1:59999";
const attr = (html: string) => html.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/** Serves one fixture through the workbench's frame, and lists every other request it makes. */
async function open(
	page: Page,
	fixture: string,
	css = "",
	pick: string | null = null,
	where = false,
): Promise<string[]> {
	const requested: string[] = [];
	const call = await replayCall({
		html: fixture,
		sizes: [],
		canvases: [],
		frames: {},
		trimSelector: null,
		options: { forceRecordedGeometry: false },
	});
	await page.route("**/*", (route) => {
		const url = route.request().url();
		if (url === `${origin}/frame`) {
			return route.fulfill({
				contentType: "text/html",
				headers: { "Content-Security-Policy": frameCsp(origin, "http://127.0.0.1:59998", "N1") },
				body: frameDocument({
					call,
					stylesheet: `${origin}/css/replay/x.css`,
					pick,
					// In these tests the frame is the page itself, so it listens to its own origin.
					page: origin,
					where,
					nonce: "N1",
					quirks: false,
				}),
			});
		}
		requested.push(url);
		if (url === `${origin}/css/replay/x.css`)
			return route.fulfill({ contentType: "text/css", body: css });
		return route.abort();
	});
	await page.goto(`${origin}/frame`);
	await page.waitForSelector("[data-capture-target]");
	return requested;
}

it("draws the fixture through the shared replay, and runs no script from the fixture", async () => {
	const page = await browser.newPage();
	const inner =
		'<html><head></head><body><p>inner</p><script>parent.postMessage("evil-inner","*")</script></body></html>';
	const requested = await open(
		page,
		[
			'<!doctype html><html class="theme-dark"><head><meta charset="utf-8">',
			'<style data-capture-runtime="mathjax">.kept { color: rgb(1, 2, 3); }</style></head>',
			'<body class="from-fixture"><div data-capture-target="" class="kept" onclick="window.evil = 1">shown</div>',
			"<script>window.evil = 2</script>",
			'<img src="/beacon"><img src="https://example.com/x.png">',
			`<iframe srcdoc="${attr(inner)}"></iframe>`,
			"</body></html>",
		].join(""),
	);
	// The replay rebuilt the fixture: its body classes, its content, and its own runtime rules.
	expect(await page.evaluate(() => document.body.className)).toBe("from-fixture");
	expect(await page.locator("[data-capture-target]").textContent()).toBe("shown");
	expect(
		await page.evaluate(() => getComputedStyle(document.querySelector(".kept") as Element).color),
	).toBe("rgb(1, 2, 3)");
	// Nothing from the fixture ran, in the page or in its nested frame, and no handler survived.
	await page.locator("[data-capture-target]").click();
	expect(await page.evaluate(() => (window as { evil?: number }).evil)).toBeUndefined();
	expect(await page.locator("script").count()).toBe(1);
	// The replay can reach the frame nested in its own document, where recorded pixels are drawn…
	expect(
		await page.evaluate(() => document.querySelector("iframe")?.contentDocument !== null),
	).toBe(true);
	// …and the fixture's script in that nested frame still never ran.
	const messages = await page.evaluate(
		() =>
			new Promise<number>((done) => {
				let n = 0;
				addEventListener("message", () => n++);
				setTimeout(() => done(n), 300);
			}),
	);
	expect(messages).toBe(0);
	// The only request beyond the document is the workbench's stylesheet.
	expect(requested).toEqual([`${origin}/css/replay/x.css`]);
	await page.close();
});

it("applies the fixture's stylesheet, with capture stand-ins kept out of sight", async () => {
	const page = await browser.newPage();
	await open(
		page,
		'<!doctype html><html><head></head><body><div data-capture-placeholder="">stand-in</div><p data-capture-target="">shown</p></body></html>',
		"[data-capture-placeholder] { visibility: hidden !important } p { color: rgb(9, 9, 9) }",
	);
	const seen = await page.evaluate(() => [
		getComputedStyle(document.querySelector("[data-capture-placeholder]") as Element).visibility,
		getComputedStyle(document.querySelector("p") as Element).color,
	]);
	expect(seen).toEqual(["hidden", "rgb(9, 9, 9)"]);
	await page.close();
});

const BUTTONS = [
	'<!doctype html><html><head></head><body style="margin:0">',
	'<a href="#x" id="other">elsewhere</a>',
	// Captured while pointed at: the capture's mark must not hold the state in a live picture.
	'<div data-capture-target="" data-capture-state="hover"><button class="b" data-capture-state="hover">Press</button></div>',
	'<button class="b" id="second">Other</button>',
	"</body></html>",
].join("");
const BUTTON_CSS = liveCss(
	[
		".b { color: rgb(1, 1, 1); background: rgb(10, 10, 10); border: 0; padding: 4px 8px; }",
		".b:hover { color: rgb(2, 2, 2); }",
		".b:active { color: rgb(3, 3, 3); }",
		".b:focus-visible { color: rgb(4, 4, 4); }",
		".b.is-active { background: rgb(5, 5, 5); }",
		".b[disabled] { background: rgb(6, 6, 6); }",
	].join("\n"),
);
const color = (page: Page, prop = "color") =>
	page.evaluate(
		(prop) =>
			getComputedStyle(
				document.querySelector("[data-capture-target] .b") as Element,
			).getPropertyValue(prop),
		prop,
	);
/** What the picture last told the workbench. */
const told = (page: Page) =>
	page.evaluate(
		() =>
			JSON.parse(document.documentElement.dataset.mw ?? "null") as {
				mwRect: number[] | null;
				mwLook?: Record<string, string>;
			},
	);

it("is live: pointing, pressing and the keyboard act on the element as in Obsidian", async () => {
	const page = await browser.newPage();
	await open(page, BUTTONS, BUTTON_CSS, "[data-capture-target] .b");
	await page.waitForFunction(() => document.documentElement.dataset.mw !== undefined);
	// At rest, whatever state the capture was taken in.
	expect(await color(page)).toBe("rgb(1, 1, 1)");
	expect((await told(page)).mwLook?.["background-color"]).toBe("rgb(10, 10, 10)");
	const box = (await told(page)).mwRect as number[];
	const [x, y] = [(box[0] ?? 0) + 5, (box[1] ?? 0) + 5];
	// Real hover under the pointer, real :active while pressed.
	await page.mouse.move(x, y);
	expect(await color(page)).toBe("rgb(2, 2, 2)");
	await page.mouse.down();
	expect(await color(page)).toBe("rgb(3, 3, 3)");
	await page.mouse.up();
	await page.mouse.move(0, 300);
	expect(await color(page)).toBe("rgb(1, 1, 1)");
	await page.close();
});

it("lets the keyboard reach the element, and nothing else in the window", async () => {
	const page = await browser.newPage();
	await open(page, BUTTONS, BUTTON_CSS, "[data-capture-target] .b");
	await page.waitForFunction(() => document.documentElement.dataset.mw !== undefined);
	await page.keyboard.press("Tab");
	expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Press");
	expect(await color(page)).toBe("rgb(4, 4, 4)");
	// The link before it and the button after it are out of reach.
	await page.keyboard.press("Tab");
	expect(await page.evaluate(() => document.activeElement?.id ?? "")).toBe("");
	await page.close();
});

it("holds states and Obsidian's switches when the workbench says so, and reports the new look", async () => {
	const page = await browser.newPage();
	await open(page, BUTTONS, BUTTON_CSS, "[data-capture-target] .b");
	await page.waitForFunction(() => document.documentElement.dataset.mw !== undefined);
	const set = (mwSet: unknown) =>
		page.evaluate(
			([mwSet, origin]) => {
				postMessage({ mwSet }, origin as string);
				return new Promise((done) => setTimeout(done, 100));
			},
			[mwSet, origin],
		);
	await set({ states: ["hover"], toggles: [] });
	expect(await color(page)).toBe("rgb(2, 2, 2)");
	// Like real hover, the hold also applies to what the element sits in.
	expect(
		await page.evaluate(() =>
			document.querySelector("[data-capture-target]")?.getAttribute("data-capture-state"),
		),
	).toBe("hover");
	await set({ states: ["active"], toggles: [{ class: "is-active", on: true }] });
	expect(await color(page)).toBe("rgb(3, 3, 3)");
	expect((await told(page)).mwLook?.["background-color"]).toBe("rgb(5, 5, 5)");
	await set({
		states: [],
		toggles: [
			{ class: "is-active", on: false },
			{ attr: ["disabled", ""], on: true },
		],
	});
	expect(await color(page)).toBe("rgb(1, 1, 1)");
	expect(await color(page, "background-color")).toBe("rgb(6, 6, 6)");
	// A state the workbench does not know is not set, and a message from elsewhere is not heard.
	await set({ states: ["evil x"], toggles: [] });
	expect(await page.evaluate(() => document.querySelector("[data-capture-state]"))).toBeNull();
	await page.close();
});

it("outlines the element and stays still for the picture of its place", async () => {
	const page = await browser.newPage();
	await open(page, BUTTONS, BUTTON_CSS, "[data-capture-target] .b", true);
	await page.waitForFunction(() => document.documentElement.dataset.mw !== undefined);
	const outline = await page.evaluate(() => {
		const mark = document.body.lastElementChild as HTMLElement;
		return [mark.style.borderColor, mark.style.pointerEvents];
	});
	expect(outline).toEqual(["rgb(244, 114, 182)", "none"]);
	expect((await told(page)).mwRect).not.toBeNull();
	await page.close();
});

it("says so when the element is not in the capture", async () => {
	const page = await browser.newPage();
	await open(page, BUTTONS, BUTTON_CSS, ".not-there");
	await page.waitForFunction(() => document.documentElement.dataset.mw !== undefined);
	expect(await told(page)).toEqual({ mwRect: null });
	await page.close();
});

// "Where is it" pictures for the workbench: each placement of a component, in place, in Obsidian's
// own look (no theme, dark), sharp (device scale 2), with a red circle around exactly that element.
// The whole window (the whole screen on phone and tablet), or the whole dialog, menu or popover with
// some of the app around it. Settings are the whole Settings window.
// Usage: bun run capture:where [--component <id>]... [--only <component/placement prefix>]... [--input <workbench-components.json>] [--out <dir>]
// Runs the scenes the fixtures come from in its own isolated Obsidian (CAPTURE_INSTANCE=where-app) and
// touches no fixture. Output: <out>/<Obsidian version>/ (default <work dir>/where), one PNG per
// placement and index.json.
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
import type { CDPSession, Page } from "playwright";
import type { AppInventory, CommandResult } from "./discover.ts";
import { closeExtraPages, pageFor, restoreLayout, snapshotLayout } from "./discover.ts";
import { install, makeCtx, resetUi } from "./engine.ts";
import { close, launch, leaveMobile, verifyIsolation, WORK } from "./obsidian.ts";
import { allScenes, CAPTURE } from "./plan.ts";
import type { Ctx, ItemDef, Scene } from "./types.ts";

const SCALE = 2;
const RED = "#ff0000";
/** Shown whole, with this much of the app around them (CSS px); everything else shows its window. */
const POPUPS = ".modal:not(.mod-settings), .menu, .popover, .prompt, .suggestion-container";
const AROUND = 140;
/** And at least this much of the window, so a small menu is sharp when it fills a page. */
const LEAST = [1000, 640] as const;
/** A better scene than the first that shows it. */
const PREFER: Record<string, string> = {
	// On a callout, as its steps say.
	"icon-button/edit-block": "md.callouts.live.view",
	// Zoomed to fit: in the other canvas scenes the card lies half under the sidebar.
	"text-icon-button/canvas-missing-actions": "canvas.view",
	"text-icon-button/canvas-missing-remove": "canvas.view",
};
/** The slides scene's note has one slide, which hides these: the same place with a note that shows them. */
const slides = async (ctx: Ctx, note: string) => {
	await ctx.js(
		"document.querySelector('.slides-container .slides-close-btn')?.click(); await sleep(500);",
	);
	await ctx.open(note, "live");
	await ctx.command("slides:start");
	await ctx.sleep(2500);
};
/** Steps that replace a capture's own, and what the picture then shows instead. */
const STEPS: Record<string, { run: (ctx: Ctx) => Promise<void>; note: string }> = {
	"button/slides-nav": {
		run: async (ctx) => {
			await slides(ctx, "Markdown/Blocks.md");
			// On the second slide, so both arrows are there.
			await ctx.js("document.activeElement?.blur?.(); await sleep(200);");
			await ctx.press("ArrowRight");
			await ctx.sleep(1200);
		},
		note: "a note with several slides, on its second (the capture's one slide shows no arrows)",
	},
	"button/slides-copy": {
		run: (ctx) => slides(ctx, "Markdown/Code.md"),
		note: "a note of code blocks: one of their copy buttons (the capture's is below the window)",
	},
	"button/slides-resume": {
		run: async (ctx) => {
			await slides(ctx, "Markdown/Blocks.md");
			// The slides take no keys while the editor behind them has the focus.
			await ctx.js("document.activeElement?.blur?.(); await sleep(200);");
			await ctx.press("b");
			await ctx.sleep(1500);
		},
		note: "the presentation paused with B (the capture's is running, which hides the button)",
	},
};
const INPUT = join(
	homedir(),
	"Holocron/Other/Obsidian/LLM/wiki/Obsidian SME Knowledge/workbench-components.json",
);

const args = (name: string) =>
	process.argv.flatMap((a, i) => (process.argv[i - 1] === name ? [a] : []));
const input = args("--input")[0] ?? INPUT;
const components = args("--component").length
	? args("--component")
	: ["button", "text-icon-button", "icon-button"];
const only = args("--only");
const outRoot = args("--out")[0] ?? join(WORK, "where");

interface Variation {
	id: string;
	selector: string;
	fixtures?: { primary?: string; target?: string[]; alsoIn?: string[] };
	example?: {
		fixture?: string | null;
		match?: number | null;
		box?: number[];
		viewport?: number[];
		label?: string;
		html?: string;
	};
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
	/** Fixtures that show it, best first. */
	fixtures: string[];
}
interface Picture {
	placement: string;
	/** The example as the component list names it: querySelectorAll(selector)[match] in this capture. */
	capture: string;
	selector: string;
	match: number;
	file: string;
	/** The capture whose scene the picture was taken in, when it is not the example's. */
	takenIn?: string;
	obsidianVersion: string;
	/** Pixels of the picture per CSS pixel. */
	deviceScale: number;
	/** The picture's size in its own pixels. */
	size: number[];
	/** The element and the red circle drawn around it, in the picture's pixels: x, y, width, height. */
	box: number[];
	circle: number[];
	/** The part of the window the picture shows, and the element in the window, in CSS pixels. */
	region: number[];
	element: number[];
	window: number[];
	label: string;
	/** Set when the element only shows on hover and the picture holds that state. */
	revealedBy?: "hover";
	/** How the picture differs from the example, when it needed other steps. */
	note?: string;
	bytes: number;
}

const inputText = readFileSync(input, "utf8");
const file = JSON.parse(inputText) as {
	generated?: string;
	components: { id: string; variations: Variation[] }[];
};
const unknown = components.filter((c) => !file.components.some((x) => x.id === c));
if (unknown.length) throw new Error(`not in ${input}: ${unknown.join(", ")}`);

const skipped: { id: string; reason: string }[] = [];
const todo: Placement[] = [];
for (const c of file.components) {
	if (!components.includes(c.id)) continue;
	for (const v of c.variations) {
		const id = `${c.id}/${v.id}`;
		if (only.length && !only.some((p) => id.startsWith(p))) continue;
		if (!v.example?.fixture) {
			skipped.push({ id, reason: "no capture covers this placement" });
			continue;
		}
		const names = [
			PREFER[id],
			v.example.fixture,
			v.fixtures?.primary,
			...(v.fixtures?.target ?? []),
			...(v.fixtures?.alsoIn ?? []),
		].filter((x): x is string => !!x);
		todo.push({
			id,
			capture: v.example.fixture,
			match: v.example.match ?? 0,
			selector: v.selector,
			label: v.example.label ?? "",
			tag: v.example.html?.match(/^<[^>]+>/)?.[0] ?? "",
			box: v.example.box ?? null,
			viewport: v.example.viewport ?? null,
			fixtures: [...new Set(names)],
		});
	}
}

const checklist = JSON.parse(readFileSync(`${CAPTURE}checklist.json`, "utf8")) as {
	inventory: AppInventory;
	commands: CommandResult[];
};
const pictures: Record<string, Picture> = {};
const errors = new Map<string, string[]>();
const fail = (p: Placement, fixture: string, why: string): void => {
	errors.set(p.id, [...(errors.get(p.id) ?? []), `${fixture}: ${why}`]);
};
let version = "";
let outDir = "";

// A fixture's pass and place in the scene list, so a stand-in is taken from the same kind of window.
const planned = allScenes(checklist.inventory, checklist.commands, () => ({}));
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

for (const mode of ["desktop", "phone", "tablet"] as const) {
	const mine = todo.filter((p) => kind(sceneOf.get(p.fixtures[0] ?? "")) === mode);
	if (mine.length) await runPass(mode, mine);
}
for (const p of todo)
	if (!pictures[p.id])
		skipped.push({
			id: p.id,
			reason: errors.get(p.id)?.join("; ") ?? "only captured in a desktop window",
		});

if (!outDir) throw new Error("nothing was captured");
const indexPath = join(outDir, "index.json");
// A partial run (--only, --component) keeps the other places' pictures; a full one drops the
// pictures of places the component list no longer has.
const partial = only.length > 0 || args("--component").length > 0;
const before =
	partial && existsSync(indexPath)
		? (JSON.parse(readFileSync(indexPath, "utf8")) as {
				pictures: Record<string, Picture>;
				skipped: typeof skipped;
			})
		: { pictures: {}, skipped: [] };
const attempted = new Set([...todo.map((p) => p.id), ...skipped.map((s) => s.id)]);
const all = Object.fromEntries(
	[
		...Object.entries(before.pictures).filter(([id]) => !attempted.has(id)),
		...Object.entries(pictures),
	].sort(([a], [b]) => a.localeCompare(b)),
);
const index = {
	obsidianVersion: version,
	look: "default Obsidian: no theme, dark",
	generated: new Date().toISOString(),
	/** The component list the pictures were taken from. */
	inventory: {
		file: input,
		generated: file.generated ?? null,
		sha256: new Bun.CryptoHasher("sha256").update(inputText).digest("hex"),
	},
	key: "component/place",
	mark: `a red circle (${RED}) drawn in the picture`,
	deviceScale: SCALE,
	pictures: all,
	skipped: [...before.skipped.filter((s) => !attempted.has(s.id)), ...skipped].sort((a, b) =>
		a.id.localeCompare(b.id),
	),
};
writeFileSync(indexPath, `${JSON.stringify(index, null, "\t")}\n`);
const kept = new Set(Object.values(all).map((p) => p.file));
for (const name of readdirSync(outDir))
	if (name.endsWith(".png") && !kept.has(name)) rmSync(join(outDir, name));
const bytes = Object.values(all).reduce((n, p) => n + p.bytes, 0);
console.log(`${outDir}: ${Object.keys(all).length} pictures, ${bytes} bytes`);
for (const s of index.skipped) console.log(`  skipped ${s.id}: ${s.reason}`);

async function runPass(mode: "desktop" | "phone" | "tablet", mine: Placement[]): Promise<void> {
	const session = await launch({
		scale: SCALE,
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
		outDir = join(outRoot, version);
		mkdirSync(outDir, { recursive: true });
		await main.evaluate(
			'(async () => { app.customCss.setTheme(""); await new Promise((r) => setTimeout(r, 800)); })()',
		);
		const layout = await snapshotLayout(main);
		const scenes = allScenes(checklist.inventory, checklist.commands, () => layout);
		// The example fixture first; a placement it does not show is tried in the next ones.
		for (let round = 0; round < 4; round++) {
			const wanted = new Map<string, Placement[]>();
			for (const p of mine) {
				const next = p.fixtures[round];
				if (!pictures[p.id] && next) wanted.set(next, [...(wanted.get(next) ?? []), p]);
			}
			if (!wanted.size) break;
			for (const scene of scenes) {
				if (scene.windowed || scene.noPointer || kind(scene) !== mode) continue;
				if (!scene.items.some((i) => wanted.has(i.id))) continue;
				await restoreLayout(main, layout).catch(() => undefined);
				try {
					await runScene(scene, await pageFor(session, scene), main, wanted);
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
				await prepare(page, item);
				for (const p of here) await shoot(page, main, cdp, p, item.id);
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
	why: string;
	box: [number, number, number, number];
	/** The popups to show whole (its own, and any other open one), or none: the window. */
	popups: [number, number, number, number][];
	label: string;
	window: [number, number];
}

/**
 * Exactly the named element: the selector's matches with the example's own tag, classes (state
 * classes aside) and label, then the one nearest to where the fixture had it, or the same match
 * number when that was off screen. Kept in window.__where for the steps that follow.
 */
async function pick(page: Page, p: Placement): Promise<Found | null> {
	return (await page.evaluate(
		`((sel, label, tag, at, vp, nth) => {
			const name = (e) => (e.getAttribute("aria-label") || e.textContent || "").trim();
			const sig = (e) => e.localName + "." + [...e.classList].filter((c) => !/^(is|has)-|^mod-(hover|focus)/.test(c)).sort().join(".");
			const t = document.createElement("template");
			t.innerHTML = tag;
			const want = t.content.firstElementChild ? sig(t.content.firstElementChild) : "";
			const list = [...document.querySelectorAll(sel)].filter((e) => (!want || sig(e) === want) && (!label || name(e) === label));
			const inView = at && at[0] + at[2] > 0 && at[1] + at[3] > 0 && at[0] < vp[0] && at[1] < vp[1];
			const far = (e) => { const r = e.getBoundingClientRect(); return Math.hypot((r.x + r.width / 2) / innerWidth - (at[0] + at[2] / 2) / vp[0], (r.y + r.height / 2) / innerHeight - (at[1] + at[3] / 2) / vp[1]); };
			const shown = list.filter((e) => e.getClientRects().length);
			const e = window.__where && list.includes(window.__where) && window.__whereFor === sel ? window.__where : inView ? [...shown].sort((a, b) => far(a) - far(b))[0] : shown.length === 1 ? shown[0] : (shown[nth] ?? shown[0]);
			window.__where = e ?? null;
			window.__whereFor = sel;
			if (!e) return null;
			const v = cap.visibility(e);
			const r = e.getBoundingClientRect();
			const rect = (x) => { const b = x.getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; };
			const popups = e.closest(${JSON.stringify(POPUPS)}) ? [...document.querySelectorAll(${JSON.stringify(POPUPS)})].filter((x) => x.getClientRects().length).map(rect) : [];
			return { visible: v.visible && (v.unobscured ?? 0) >= 0.5 && r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, why: v.visible ? "covered or cut off: " + (v.blockers ?? []).join(", ") : v.reason, box: [r.x, r.y, r.width, r.height], popups, label: name(e).slice(0, 80), window: [innerWidth, innerHeight] };
		})(${[p.selector, p.label, p.tag, p.box, p.viewport, p.match].map((x) => JSON.stringify(x)).join(", ")})`,
	)) as Found | null;
}

async function shoot(
	page: Page,
	main: Page,
	cdp: CDPSession,
	p: Placement,
	fixture: string,
): Promise<void> {
	if (pictures[p.id]) return;
	const steps = STEPS[p.id];
	if (steps) await steps.run(makeCtx(page));
	await page.evaluate(
		"window.__where = null; document.querySelector('.vertical-tab-nav-item.is-active')?.scrollIntoView({ block: 'nearest' })",
	);
	let found = await pick(page, p);
	if (!found) return fail(p, fixture, "the named element is not in this window");
	let hover = false;
	const forced: number[] = [];
	try {
		if (!found.visible) {
			await page.evaluate('window.__where.scrollIntoView({ block: "center", inline: "nearest" })');
			await Bun.sleep(400);
			found = (await pick(page, p)) ?? found;
		}
		if (!found.visible) {
			// Shown only while something around it is hovered (a code block's edit button).
			const depth = (await page.evaluate(
				"(() => { const c = []; for (let a = window.__where; a && a !== document.body && c.length < 6; a = a.parentElement) c.push(a); window.__whereChain = c; return c.length; })()",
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
			found = (await pick(page, p)) ?? found;
			hover = found.visible;
		}
		if (!found.visible) return fail(p, fixture, found.why);
		await page.evaluate(
			'for (const n of document.querySelectorAll(".notice, .tooltip")) n.remove()',
		);
		const look = (await page.evaluate(
			`({ dark: document.body.classList.contains("theme-dark"), themed: [...document.querySelectorAll("style")].some((s) => /Miami Wind/.test(s.textContent)) })`,
		)) as { dark: boolean; themed: boolean };
		const theme = (await main.evaluate("app.customCss.theme")) as string;
		if (!look.dark || look.themed || theme)
			throw new Error(`not default dark Obsidian (theme "${theme}", ${JSON.stringify(look)})`);
		await Bun.sleep(200);
		const dpr = (await page.evaluate("devicePixelRatio")) as number;
		if (dpr !== SCALE) throw new Error(`device scale ${dpr}`);
		const shot = await page.screenshot();
		pictures[p.id] = draw(shot, p, fixture, found, hover);
	} finally {
		for (const nodeId of forced)
			await cdp
				.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] })
				.catch(() => undefined);
	}
}

/** Cuts the picture out of the window shot and draws the red circle. */
function draw(shot: Buffer, p: Placement, fixture: string, f: Found, hover: boolean): Picture {
	const [ww, wh] = f.window;
	const [ex, ey, ew, eh] = f.box;
	let [x0, y0, x1, y1] = [0, 0, ww, wh];
	// A phone or tablet always shows its whole screen.
	if (f.popups.length && kind(sceneOf.get(fixture)) === "desktop") {
		for (const [px, py, pw, ph] of f.popups)
			if (px < -1 || py < -1 || px + pw > ww + 1 || py + ph > wh + 1)
				throw new Error("the dialog or menu does not fit in the window");
		x0 = Math.max(0, Math.floor(Math.min(ex, ...f.popups.map((b) => b[0])) - AROUND));
		y0 = Math.max(0, Math.floor(Math.min(ey, ...f.popups.map((b) => b[1])) - AROUND));
		x1 = Math.min(ww, Math.ceil(Math.max(ex + ew, ...f.popups.map((b) => b[0] + b[2])) + AROUND));
		y1 = Math.min(wh, Math.ceil(Math.max(ey + eh, ...f.popups.map((b) => b[1] + b[3])) + AROUND));
	}
	// (Widened evenly, and slid back inside the window.)
	const widen = (a: number, b: number, least: number, max: number) => {
		const more = Math.max(0, Math.min(least, max) - (b - a));
		const from = Math.max(0, Math.min(max - (b - a) - more, Math.floor(a - more / 2)));
		return [from, from + (b - a) + more] as const;
	};
	[x0, x1] = widen(x0, x1, LEAST[0], ww);
	[y0, y1] = widen(y0, y1, LEAST[1], wh);
	// The circle clears the element's corners; a wide element gets a rounded shape.
	const wide = ew > eh * 1.6;
	const r = Math.hypot(ew, eh) / 2 + 6;
	const pad = 11;
	const [cx, cy, cw, ch] = wide
		? [ex - pad, ey - pad, ew + 2 * pad, eh + 2 * pad]
		: [ex + ew / 2 - r, ey + eh / 2 - r, 2 * r, 2 * r];
	// Room for a circle that would cross the picture's edge (a button in a window's corner).
	const edge = 6;
	const grow = [x0 - (cx - edge), y0 - (cy - edge), cx + cw + edge - x1, cy + ch + edge - y1].map(
		(v) => Math.max(0, Math.ceil(v)),
	);
	const [gl = 0, gt = 0, gr = 0, gb = 0] = grow;
	const px = (v: number) => Math.round(v * SCALE);
	const at = (x: number, y: number, w: number, h: number) =>
		[px(x - x0 + gl), px(y - y0 + gt), px(w), px(h)] as const;
	const circle = at(cx, cy, cw, ch);
	const round = wide ? Math.min(circle[3] / 2, px(26)) : circle[3] / 2;
	const shape = `roundrectangle ${circle[0]},${circle[1]} ${circle[0] + circle[2]},${circle[1] + circle[3]} ${round},${round}`;
	const size = [px(x1 - x0 + gl + gr), px(y1 - y0 + gt + gb)] as const;
	const name = `${p.id.replace("/", ".")}.png`;
	const path = join(outDir, name);
	const tmp = `${path}.full.png`;
	writeFileSync(tmp, shot);
	try {
		const out = Bun.spawnSync([
			"magick",
			tmp,
			"-crop",
			`${px(x1 - x0)}x${px(y1 - y0)}+${px(x0)}+${px(y0)}`,
			"+repage",
			"-background",
			"#0b0b0b",
			"-gravity",
			"NorthWest",
			...(gl || gt ? ["-splice", `${px(gl)}x${px(gt)}`] : []),
			...(gr || gb ? ["-extent", `${size[0]}x${size[1]}`] : []),
			"-fill",
			"none",
			"-stroke",
			"#ffffff",
			"-strokewidth",
			"15",
			"-draw",
			shape,
			"-stroke",
			RED,
			"-strokewidth",
			"10",
			"-draw",
			shape,
			"-strip",
			"-define",
			"png:compression-level=9",
			path,
		]);
		if (out.exitCode !== 0) throw new Error(`magick: ${out.stderr}`);
	} finally {
		rmSync(tmp, { force: true });
	}
	const tenth = (v: number[]) => v.map((n) => Math.round(n * 10) / 10);
	return {
		placement: p.id,
		capture: p.capture,
		selector: p.selector,
		match: p.match,
		file: name,
		...(fixture === p.capture ? {} : { takenIn: fixture }),
		obsidianVersion: version,
		deviceScale: SCALE,
		size: [...size],
		box: [...at(ex, ey, ew, eh)],
		circle: [...circle],
		region: [x0, y0, x1 - x0, y1 - y0],
		element: tenth([ex, ey, ew, eh]),
		window: [ww, wh],
		label: f.label,
		...(hover ? { revealedBy: "hover" as const } : {}),
		...(STEPS[p.id] ? { note: STEPS[p.id]?.note ?? "" } : {}),
		bytes: statSync(path).size,
	};
}

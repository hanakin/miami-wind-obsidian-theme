// "Where is it" pictures for the workbench: each placement of a component, in place, in Obsidian's
// own look (no theme, dark), cropped around the element with a light outline.
// Usage: bun run capture:where [--component <id>]... [--only <component/placement prefix>]... [--input <workbench-components.json>]
// Runs the scenes the fixtures come from in its own isolated Obsidian (CAPTURE_INSTANCE=where-app) and
// touches no fixture. Output: <work dir>/where/<Obsidian version>/, one PNG per placement and index.json.
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { CDPSession, Page } from "playwright";
import type { AppInventory, CommandResult } from "./discover.ts";
import { closeExtraPages, pageFor, restoreLayout, snapshotLayout } from "./discover.ts";
import { install, makeCtx, resetUi } from "./engine.ts";
import { close, launch, leaveMobile, verifyIsolation, WORK } from "./obsidian.ts";
import { allScenes, CAPTURE } from "./plan.ts";
import type { Ctx, ItemDef, Scene } from "./types.ts";

const CROP = { width: 560, height: 340 };
const MAX_BYTES = 60_000;
const OUTLINE = "#ffb300";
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
		run: (ctx) => slides(ctx, "Markdown/Blocks.md"),
		note: "a note with several slides: the next arrow (the capture's one slide shows no arrows)",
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
/** Pictures that need more of the window than the rest to be recognized (a button in an empty corner). */
const ZOOM: Record<string, number> = {
	"icon-button/lightbox-close": 2.8,
	"button/slides-nav": 2.2,
	"button/slides-resume": 2.2,
};
/** What the element sits in: the crop keeps the largest of these that fits. */
const CONTAINERS =
	".modal, .menu, .popover, .prompt, .suggestion-container, .graph-controls, .canvas-node, .canvas-menu, .canvas-card-menu, .bases-kanban-column, .search-result-file-match, .document-search-container, .pdf-findbar, .popupMeta, .cm-embed-block, .callout, pre, .metadata-property, .setting-item, .mobile-navbar, .view-header, .bases-toolbar, .empty-state-container";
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
	};
}
interface Placement {
	id: string;
	/** The example's capture id, selector and match number: the picture's key in the index. */
	key: string;
	capture: string;
	match: number;
	selector: string;
	label: string;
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
	/** The part of the window the picture shows: x, y, width, height. */
	region: number[];
	/** The element in the window, and (box) in the picture: x, y, width, height. */
	element: number[];
	box: number[];
	/** The picture's size; smaller than the region when that was scaled down. */
	size: number[];
	window: number[];
	label: string;
	/** Set when the element only shows on hover and the picture holds that state. */
	revealedBy?: "hover";
	/** How the picture differs from the example, when it needed other steps. */
	note?: string;
	bytes: number;
}

const file = JSON.parse(readFileSync(input, "utf8")) as {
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
			key: `${v.example.fixture}|${v.selector}|${v.example.match ?? 0}`,
			capture: v.example.fixture,
			match: v.example.match ?? 0,
			selector: v.selector,
			label: v.example.label ?? "",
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
// A partial run (--only, --component) keeps the other placements' pictures.
const before =
	(only.length || args("--component").length) && existsSync(indexPath)
		? (JSON.parse(readFileSync(indexPath, "utf8")) as {
				pictures: Record<string, Picture>;
				skipped: typeof skipped;
			})
		: { pictures: {}, skipped: [] };
const attempted = new Set([...todo.map((p) => p.id), ...skipped.map((s) => s.id)]);
const keys = new Map(todo.map((p) => [p.id, p.key]));
const all = Object.fromEntries(
	[
		...Object.entries(before.pictures).filter(([, v]) => !attempted.has(v.placement)),
		...Object.entries(pictures).map(([id, v]) => [keys.get(id) ?? id, v] as const),
	].sort(([, a], [, b]) => a.placement.localeCompare(b.placement)),
);
if (Object.keys(all).length < Object.keys(pictures).length)
	throw new Error("two placements share a capture, selector and match");
const index = {
	obsidianVersion: version,
	look: "default Obsidian: no theme, dark",
	generated: new Date().toISOString(),
	input,
	key: "capture id|selector|match number (the component list's example fields)",
	outline: `drawn in the picture, ${OUTLINE}`,
	pictures: all,
	skipped: [...before.skipped.filter((s) => !attempted.has(s.id)), ...skipped].sort((a, b) =>
		a.id.localeCompare(b.id),
	),
};
writeFileSync(indexPath, `${JSON.stringify(index, null, "\t")}\n`);
const bytes = Object.values(all).reduce((n, p) => n + p.bytes, 0);
console.log(`${outDir}: ${Object.keys(all).length} pictures, ${bytes} bytes`);
for (const s of index.skipped) console.log(`  skipped ${s.id}: ${s.reason}`);

async function runPass(mode: "desktop" | "phone" | "tablet", mine: Placement[]): Promise<void> {
	const session = await launch(mode === "desktop" ? {} : { noPointer: true, mobile: mode });
	try {
		console.log(verifyIsolation(session.pid).join("\n"));
		const main = session.page;
		await install(main);
		await resetUi(main);
		version = (await main.evaluate(
			'require("electron").ipcRenderer.sendSync("version")',
		)) as string;
		outDir = join(WORK, "where", version);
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
	/** The boxes of what it sits in, innermost first. */
	around: [number, number, number, number][];
	label: string;
	window: [number, number];
}

/**
 * The placement's element in this window: shown ones first, then the example's own label, then the
 * nearest to where the fixture had it. Kept in window.__where for the steps that follow.
 */
async function pick(page: Page, p: Placement): Promise<Found | null> {
	return (await page.evaluate(
		`((sel, label, at, vp) => {
			const name = (e) => (e.getAttribute("aria-label") || e.textContent || "").trim();
			const list = [...document.querySelectorAll(sel)].map((e) => {
				const v = cap.visibility(e);
				const r = e.getBoundingClientRect();
				const far = at ? Math.hypot((r.x + r.width / 2) / innerWidth - (at[0] + at[2] / 2) / vp[0], (r.y + r.height / 2) / innerHeight - (at[1] + at[3] / 2) / vp[1]) : 0;
				const shown = v.visible && (v.unobscured ?? 0) >= 0.5;
				return { e, v, r, shown, same: !!label && name(e) === label, far };
			});
			list.sort((a, b) => b.shown - a.shown || b.same - a.same || a.far - b.far);
			const f = list[0];
			window.__where = f?.e ?? null;
			return f ? { visible: f.shown, why: f.v.visible ? "covered: " + (f.v.blockers ?? []).join(", ") : f.v.reason, box: [f.r.x, f.r.y, f.r.width, f.r.height], around: (() => { const a = []; for (let c = f.e.parentElement?.closest(${JSON.stringify(CONTAINERS)}); c; c = c.parentElement?.closest(${JSON.stringify(CONTAINERS)})) { const r = c.getBoundingClientRect(); a.push([r.x, r.y, r.width, r.height]); } return a; })(), label: name(f.e).slice(0, 80), window: [innerWidth, innerHeight] } : null;
		})(${JSON.stringify(p.selector)}, ${JSON.stringify(p.label)}, ${JSON.stringify(p.box)}, ${JSON.stringify(p.viewport)})`,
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
	let found = await pick(page, p);
	if (!found) return fail(p, fixture, "not in this window");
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
		const shot = await page.screenshot();
		pictures[p.id] = draw(shot, p, fixture, found, hover);
	} finally {
		for (const nodeId of forced)
			await cdp
				.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] })
				.catch(() => undefined);
	}
}

/**
 * The part of the window to show: about CROP, or up to 1.4 times that (scaled back down) when what
 * the element sits in needs it. It keeps that container in view, the element at least 24 px inside;
 * without one it is centered, or slid where it shows clearly more (measured by PNG size).
 */
function place(shot: string, p: Placement, f: Found): [number, number, number, number] {
	const [ww, wh] = f.window;
	const [ex, ey, ew, eh] = f.box;
	const fits = (c: number[], s: number) =>
		(c[2] ?? 0) + 32 <= CROP.width * s && (c[3] ?? 0) + 32 <= CROP.height * s;
	const home = [...f.around].reverse().find((c) => fits(c, 1.4)) ?? f.around[0];
	const scale = ZOOM[p.id] ?? (home ? ([1, 1.2, 1.4].find((s) => fits(home, s)) ?? 1.4) : 1);
	const width = Math.round(Math.min(ww, Math.max(CROP.width * scale, Math.min(ew + 120, 800))));
	const height = Math.round(Math.min(wh, Math.max(CROP.height * scale, Math.min(eh + 120, 520))));
	const clamp = (v: number, at: number, size: number, crop: number, max: number) => {
		const held = Math.min(at - 24, Math.max(at + size + 24 - crop, v));
		return Math.round(Math.max(0, Math.min(max - crop, held)));
	};
	if (home) {
		const [hx = 0, hy = 0, hw = 0, hh = 0] = home;
		// A container wider or taller than the crop: from its start (a row's name is on its left).
		const x = hw + 32 > width ? hx - 16 : hx + hw / 2 - width / 2;
		const y = hh + 32 > height ? hy - 16 : hy + hh / 2 - height / 2;
		return [clamp(x, ex, ew, width, ww), clamp(y, ey, eh, height, wh), width, height];
	}
	const spots = (at: number, size: number, crop: number, max: number) =>
		[at + size / 2 - crop / 2, at + size + 24 - crop, at - 24].map((v) =>
			clamp(v, at, size, crop, max),
		);
	const xs = spots(ex, ew, width, ww);
	const ys = spots(ey, eh, height, wh);
	let best: [number, number] = [xs[0] ?? 0, ys[0] ?? 0];
	let most = 0;
	for (const y of new Set(ys))
		for (const x of new Set(xs)) {
			const out = Bun.spawnSync([
				"magick",
				shot,
				"-crop",
				`${width}x${height}+${x}+${y}`,
				"+repage",
				"-strip",
				"png:-",
			]);
			// The centered crop comes first; another one has to show half as much again.
			if (out.stdout.length > most * (most ? 1.5 : 1)) {
				most = out.stdout.length;
				best = [x, y];
			}
		}
	return [...best, width, height];
}

/** Crops the window shot around the element, outlines it, and keeps the PNG small. */
function draw(shot: Buffer, p: Placement, fixture: string, f: Found, hover: boolean): Picture {
	const [ww, wh] = f.window;
	const [ex, ey, ew, eh] = f.box;
	const name = `${p.id.replace("/", ".")}.png`;
	const path = join(outDir, name);
	const tmp = `${path}.full.png`;
	writeFileSync(tmp, shot);
	const [x, y, width, height] = place(tmp, p, f);
	// A region wider than the picture is scaled down to it; the outline is drawn after.
	const k = Math.min(1, CROP.width / width);
	const inPicture = [(ex - x) * k, (ey - y) * k, ew * k, eh * k] as const;
	const size = [Math.round(width * k), Math.round(height * k)] as const;
	const pad = 4;
	const l = Math.max(1, Math.round(inPicture[0] - pad));
	const t = Math.max(1, Math.round(inPicture[1] - pad));
	const r = Math.min(size[0] - 2, Math.round(inPicture[0] + inPicture[2] + pad));
	const b = Math.min(size[1] - 2, Math.round(inPicture[1] + inPicture[3] + pad));
	const rect = `roundrectangle ${l},${t} ${r},${b} 6,6`;
	try {
		for (const colors of [0, 256, 128, 64]) {
			const out = Bun.spawnSync([
				"magick",
				tmp,
				"-crop",
				`${width}x${height}+${x}+${y}`,
				"+repage",
				...(k < 1 ? ["-filter", "Lanczos", "-resize", `${size[0]}x${size[1]}!`] : []),
				"-fill",
				"none",
				"-stroke",
				"rgba(0,0,0,0.6)",
				"-strokewidth",
				"4",
				"-draw",
				rect,
				"-stroke",
				OUTLINE,
				"-strokewidth",
				"2",
				"-draw",
				rect,
				"-strip",
				...(colors ? ["+dither", "-colors", String(colors)] : []),
				"-define",
				"png:compression-level=9",
				path,
			]);
			if (out.exitCode !== 0) throw new Error(`magick: ${out.stderr}`);
			if (statSync(path).size <= MAX_BYTES) break;
		}
	} finally {
		rmSync(tmp, { force: true });
	}
	const round = (v: number[]) => v.map((n) => Math.round(n * 10) / 10);
	return {
		placement: p.id,
		capture: p.capture,
		selector: p.selector,
		match: p.match,
		file: name,
		...(fixture === p.capture ? {} : { takenIn: fixture }),
		obsidianVersion: version,
		region: [x, y, width, height],
		element: round([ex, ey, ew, eh]),
		box: round([...inPicture]),
		size: [...size],
		window: [ww, wh],
		label: f.label,
		...(hover ? { revealedBy: "hover" as const } : {}),
		...(STEPS[p.id] ? { note: STEPS[p.id]?.note ?? "" } : {}),
		bytes: statSync(path).size,
	};
}

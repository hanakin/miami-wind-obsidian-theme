// The extra button set (scenes-buttons.ts): captured like the main set, with its own list
// (capture/fixtures-buttons.json) and files (capture/fixtures-buttons/). The main set is not touched.
// Paths in the list are relative to capture/fixtures/, as in fixtures.json, so the replay reads both.
// In a fixture, every place it shows carries data-capture-place="<workbench place id> ...".
// --hover (after a full run) adds one fixture per place that only shows while something around it is
// hovered: that part held in :hover (buttons.hover.<place>).
// Usage: bun run capture:buttons [--mobile phone|tablet | --hover] [--only <id prefix>]...
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { liveSelector, normSelector } from "./css.ts";
import { closeExtraPages, pageFor, restoreLayout, snapshotLayout } from "./discover.ts";
import { type CaptureOut, ensureDirs, install, makeCtx, runScene } from "./engine.ts";
import { close, launch, leaveMobile, SCREENSHOTS, verifyIsolation } from "./obsidian.ts";
import { CAPTURE, themeSelectors } from "./plan.ts";
import { buttonScenes } from "./scenes-buttons.ts";
import type { Ctx, FixtureEntry, ItemDef, Scene } from "./types.ts";

type Entry = FixtureEntry & {
	places: string[];
	/** The ones that show at rest in it. */
	visible: string[];
	/** The document of the frame the places are in (selectors match in there, not from the page). */
	frameFile?: string;
};
interface ListFile {
	obsidianVersion: string;
	generated: string;
	fixtures: Entry[];
	failed: { id: string; error: string }[];
	/** Each place and the fixtures that show it. */
	places: Record<string, string[]>;
}

const DIR = `${CAPTURE}fixtures-buttons/`;
const PREFIX = "../fixtures-buttons/";
const listPath = `${CAPTURE}fixtures-buttons.json`;
const args = (name: string) =>
	process.argv.flatMap((a, i) => (process.argv[i - 1] === name ? [a] : []));
const only = args("--only");
const mobile = args("--mobile")[0] as "phone" | "tablet" | undefined;
const input = join(
	homedir(),
	"Holocron/Other/Obsidian/LLM/wiki/Obsidian SME Knowledge/workbench-components.json",
);
const inventory = JSON.parse(readFileSync(args("--input")[0] ?? input, "utf8")) as {
	components: { id: string; variations: { id: string; selector: string }[] }[];
};
const places = inventory.components.find((c) => c.id === "button")?.variations ?? [];
const checklist = JSON.parse(readFileSync(`${CAPTURE}checklist.json`, "utf8")) as {
	obsidianVersion: string;
};

/** Frame documents of the items that have one, by item. */
const frames = new Map<string, string>();

/** The places that show at rest, by item. */
const visible = new Map<string, string[]>();

/** The item with its places marked in the page before the snapshot. */
function marked(item: ItemDef, one?: string): ItemDef {
	const auto = item.auto ? new RegExp(item.auto) : undefined;
	const asks = places
		.filter((p) => item.places?.[p.id] !== undefined || auto?.test(p.id))
		.filter((p) => !one || p.id === one)
		.map((p) => [p.id, p.selector, item.places?.[p.id] ?? ""]);
	if (!asks.length) return item;
	return {
		...item,
		before: async (ctx: Ctx) => {
			await item.before?.(ctx);
			const seen = await ctx.js<string[]>(
				"const [asks, target, hover] = arg; const seen = []; const shows = (x) => { if (!x.getClientRects().length || getComputedStyle(x).visibility === 'hidden') return 0; let o = 1; for (let a = x; a; a = a.parentElement) o *= Number(getComputedStyle(a).opacity); return o > 0.05 ? 2 : 1; }; const root = await cap.locate(target, true); const docs = [document, ...[...document.querySelectorAll('iframe')].map((f) => { try { return f.contentDocument; } catch { return null; } }).filter(Boolean)]; for (const d of docs) for (const e of d.querySelectorAll('[data-capture-place]')) e.removeAttribute('data-capture-place'); for (const [id, sel, at] of asks) { let list = []; if (at) { const e = cap.find(at); if (e) list = [e]; } else for (const d of docs) for (const e of d.querySelectorAll(d === document ? sel : sel.replace(/^\\.canvas-node-content(\\.markdown-embed)?/, '.mod-inside-iframe'))) if (d !== document || !root || root.contains(e)) list.push(e); const drawn = (x) => shows(x) * 2 + Number(!!x.parentElement?.getClientRects().length); const e = list.sort((a, b) => drawn(b) - drawn(a))[0]; if (!e) continue; e.setAttribute('data-capture-place', ((e.getAttribute('data-capture-place') ?? '') + ' ' + id).trim()); if (shows(e) === 2) seen.push(id); if (hover) { let at = null; const walk = (rules) => { for (const r of rules) { if (r.cssRules?.length) walk(r.cssRules); if (at || !r.selectorText?.includes(':hover') || !r.style || !(r.style.opacity || r.style.display || r.style.visibility)) continue; for (const part of r.selectorText.split(/,(?![^(]*\\))/)) { const i = part.indexOf(':hover'); if (i < 0) continue; let hit = null; try { for (let a = e; a && !hit; a = a.parentElement) if (a.matches(part.replaceAll(':hover', '').trim()) && getComputedStyle(a).opacity !== '1' || a === e && a.matches(part.replaceAll(':hover', '').trim())) hit = a; if (hit) { const x = hit.closest(part.slice(0, i).trim()); if (x && x !== e && x !== hit) { at = x; break; } } } catch {} } } }; for (const sh of document.styleSheets) { try { walk(sh.cssRules); } catch {} } for (const d of docs) for (const x of d.querySelectorAll('[data-capture-hover]')) x.removeAttribute('data-capture-hover'); (at ?? e.parentElement).setAttribute('data-capture-hover', ''); e.scrollIntoView({ block: 'nearest' }); } } return seen;",
				[asks, item.target, !!one],
			);
			// A popover placed on half pixels is rastered differently by each build: whole ones. And what
			// a frame's markup does not hold (field values, its pictures, how far it is scrolled).
			await ctx.js(
				"for (const p of document.querySelectorAll('.popover.hover-popover')) for (const k of ['left', 'top']) if (p.style[k]) p.style[k] = Math.round(parseFloat(p.style[k])) + 'px'; for (const f of document.querySelectorAll('.canvas-node iframe')) { let d = null; try { d = f.contentDocument; } catch {} if (!d) continue; for (const e of d.querySelectorAll('.cm-scroller')) e.scrollTop = 0; for (const e of d.querySelectorAll('input')) e.setAttribute('value', e.value); for (const e of d.querySelectorAll('img[src^=\"app:\"]')) { const b = await (await fetch(e.src)).blob(); const url = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); }); e.src = url; await e.decode().catch(() => undefined); } } await sleep(300);",
			);
			// A blinking text cursor makes the replay leave out the small editor around it: held still.
			await ctx.js(
				"for (const d of [document, ...[...document.querySelectorAll('iframe')].map((f) => { try { return f.contentDocument; } catch { return null; } }).filter(Boolean)]) for (const a of d.getAnimations()) if (/^cm-blink/.test(a.animationName ?? '')) a.cancel();",
			);
			visible.set(item.id, seen);
			await saveFrame(ctx, item.id);
		},
	};
}

/**
 * An editor in a frame: its own document too, as XML, in <id>.frame.xhtml (what is hovered, marked;
 * a bare :hover does not match there, as the frame is in quirks mode).
 */
async function saveFrame(ctx: Ctx, id: string): Promise<void> {
	const frame = await ctx.js<string | null>(
		"const f = [...document.querySelectorAll('.canvas-node iframe')].find((x) => x.contentDocument?.querySelector('[data-capture-place]')); if (!f) return null; const root = f.contentDocument.documentElement; const hot = [...root.querySelectorAll(':nth-child(n):hover')]; for (const e of hot) e.setAttribute('data-capture-state', 'hover'); const c = root.cloneNode(true); for (const e of hot) e.removeAttribute('data-capture-state'); for (const e of c.querySelectorAll('[data-capture-hover]')) e.removeAttribute('data-capture-hover'); for (const e of c.querySelectorAll('script, style, link')) e.remove(); return new XMLSerializer().serializeToString(c);",
	);
	if (frame) frames.set(id, frame);
}

const out: CaptureOut = {
	fixturesDir: DIR,
	screenshotsDir: SCREENSHOTS,
	version: checklist.obsidianVersion,
	live: themeSelectors().map((t) => {
		const l = liveSelector(t.selector);
		return {
			id: t.id,
			live: l.sel,
			...(l.needs ? { needs: l.needs } : {}),
			norm: normSelector(t.selector),
		};
	}),
};
ensureDirs(out);
mkdirSync(`${DIR}pixels`, { recursive: true });
const previous = existsSync(listPath)
	? (JSON.parse(readFileSync(listPath, "utf8")) as ListFile)
	: undefined;
const entries = new Map((previous?.fixtures ?? []).map((f) => [f.id, f]));
const failed = new Map((previous?.failed ?? []).map((f) => [f.id, f.error]));
const hover = process.argv.includes("--hover");
const all = buttonScenes();
/** A place hidden at rest in every fixture that shows it: the item, with its revealing part hovered. */
const hidden = Object.entries(previous?.places ?? {}).filter(
	([id, list]) =>
		!list.some((f) => f !== `buttons.hover.${id}` && entries.get(f)?.visible?.includes(id)),
);
const hoverItems = (s: Scene): ItemDef[] =>
	hidden.flatMap(([id, list]) => {
		const items = s.items.filter((i) => list.includes(i.id) && !i.pointer);
		const item = items[0];
		if (!item) return [];
		const own = `buttons.hover.${id}`;
		const framed = !!entries.get(item.id)?.frameFile;
		// (A hover in a frame is taken only when asked for by name: the replay check cannot show it.)
		if (framed && !only.some((p) => own.startsWith(p))) return [];
		return [
			{
				...item,
				id: own,
				before: async (ctx) => {
					// The first of its items that draws it: some hold it in a part that is not shown.
					for (const i of items) {
						await ctx.js(
							"document.querySelector('.slides-close-btn')?.click(); document.querySelector('.lightbox .modal-close-button')?.click(); await sleep(400);",
						);
						await marked(i, id).before?.(ctx);
						const at = await ctx.js<number[] | null>(
							"const docs = [document, ...[...document.querySelectorAll('iframe')].map((f) => { try { return f.contentDocument; } catch { return null; } }).filter(Boolean)]; const e = docs.map((d) => d.querySelector('[data-capture-place]')).find(Boolean); if (!e?.getClientRects().length && !e?.ownerDocument.querySelector('[data-capture-hover]')?.getClientRects().length) return null; e.scrollIntoView({ block: 'nearest' }); await sleep(200); const f = e.ownerDocument.defaultView.frameElement?.getBoundingClientRect(); const k = f ? f.width / e.ownerDocument.defaultView.frameElement.clientWidth : 1; const r = (e.ownerDocument.querySelector('[data-capture-hover]') ?? e).getBoundingClientRect(); return [(f?.x ?? 0) + (r.x + r.width / 2) * k, (f?.y ?? 0) + (r.y + r.height / 2) * k];",
						);
						if (!at) continue;
						// (In a frame, the real pointer: DevTools holds the page's own elements.)
						if (framed) {
							await ctx.page.mouse.move(at[0] ?? 0, at[1] ?? 0, { steps: 5 });
							await ctx.sleep(700);
							const shown = await ctx.js<boolean>(
								"const f = [...document.querySelectorAll('.canvas-node iframe')].find((x) => x.contentDocument?.querySelector('[data-capture-place]')); let o = 1; for (let a = f?.contentDocument.querySelector('[data-capture-place]'); a; a = a.parentElement) o *= Number(getComputedStyle(a).opacity); return !!f && o > 0.05;",
							);
							if (!shown) continue;
							await saveFrame(ctx, own);
						}
						return;
					}
					throw new Error("hidden in each of its items");
				},
				...(framed
					? { pointer: true }
					: { pseudo: ["hover"], state: "hover", pseudoOn: "[data-capture-hover]" }),
				auto: undefined,
				places: undefined,
			},
		];
	});
const scenes: Scene[] = all
	.map((s) => ({ ...s, items: hover ? hoverItems(s) : s.items.map((i) => marked(i)) }))
	.filter((s) => s.items.length);
const known = new Set([
	...all.flatMap((s) => s.items.map((i) => i.id)),
	...hidden.map(([id]) => `buttons.hover.${id}`),
]);

const session = await launch({ noPointer: !!mobile, ...(mobile ? { mobile } : {}) });
try {
	console.log(verifyIsolation(session.pid).join("\n"));
	const main = session.page;
	await install(main);
	const layout = await snapshotLayout(main);
	for (const scene of scenes) {
		if (scene.mobile !== mobile) continue;
		const items = scene.items.filter((i) => !only.length || only.some((p) => i.id.startsWith(p)));
		if (!items.length) continue;
		await restoreLayout(main, layout).catch(() => undefined);
		await main
			.evaluate(
				"(() => { app.setting?.close?.(); app.vault.setConfig('settingsPopoutWindow', true); })()",
			)
			.catch(() => undefined);
		const ids = new Set(items.map((i) => i.id));
		const results = await runScene(session, (s) => pageFor(session, s), scene, out, ids).finally(
			async () => {
				if (scene.teardown) await scene.teardown(makeCtx(main)).catch(() => undefined);
				await closeExtraPages(session, main).catch(() => undefined);
			},
		);
		for (const r of results) {
			entries.delete(r.id);
			failed.delete(r.id);
			if (r.error) failed.set(r.id, r.error);
			if (!r.entry) continue;
			const file = `${DIR}${r.entry.file}`;
			const html = readFileSync(file, "utf8").replaceAll(
				/ data-cap-row="[^"]*"| data-capture-hover=""/g,
				"",
			);
			writeFileSync(file, html);
			const shown = new Set(
				[...html.matchAll(/data-capture-place=(?:"|(?:&amp;)*&quot;)([^"&]*)/g)].flatMap((m) =>
					(m[1] ?? "").split(" "),
				),
			);
			const at = (f: string) => PREFIX + f;
			const frame = frames.get(r.id);
			if (frame) {
				writeFileSync(`${DIR}${r.id}.frame.xhtml`, frame);
				for (const m of frame.matchAll(/data-capture-place="([^"]*)"/g))
					for (const p of (m[1] ?? "").split(" ")) shown.add(p);
			}
			entries.set(r.id, {
				...r.entry,
				file: at(r.entry.file),
				...(r.entry.canvasPixels
					? { canvasPixels: r.entry.canvasPixels.map((c) => ({ ...c, file: at(c.file) })) }
					: {}),
				...(r.entry.imageSizes
					? {
							imageSizes: r.entry.imageSizes.map((i) => (i.file ? { ...i, file: at(i.file) } : i)),
						}
					: {}),
				...(r.entry.styleImages
					? {
							styleImages: Object.fromEntries(
								Object.entries(r.entry.styleImages).map(([k, f]) => [k, at(f)]),
							),
						}
					: {}),
				places: [...shown].sort(),
				visible: hover ? [...shown] : (visible.get(r.id) ?? []),
				...(frame ? { frameFile: at(`${r.id}.frame.xhtml`) } : {}),
			});
		}
		console.log(`${scene.id}: ${results.filter((r) => r.entry).length} of ${items.length}`);
		for (const r of results) if (r.error) console.log(`  ✗ ${r.id}: ${r.error.slice(0, 200)}`);
	}
} finally {
	if (mobile) await leaveMobile(session);
	await close(session);
}

const fixtures = [...entries.values()]
	.filter((f) => known.has(f.id))
	.sort((a, b) => a.id.localeCompare(b.id));
const byPlace: Record<string, string[]> = {};
for (const f of fixtures) for (const p of f.places) byPlace[p] = [...(byPlace[p] ?? []), f.id];
// The one that shows it visibly first (a fixture with its own hovered part before one at rest).
for (const [p, ids] of Object.entries(byPlace))
	byPlace[p] = ids.sort(
		(a, b) =>
			Number(entries.get(b)?.visible?.includes(p) ?? false) -
			Number(entries.get(a)?.visible?.includes(p) ?? false),
	);
const list: ListFile = {
	obsidianVersion: checklist.obsidianVersion,
	generated: new Date().toISOString(),
	fixtures,
	failed: [...failed]
		.filter(([id]) => known.has(id))
		.map(([id, error]) => ({ id, error }))
		.sort((a, b) => a.id.localeCompare(b.id)),
	places: Object.fromEntries(Object.entries(byPlace).sort(([a], [b]) => a.localeCompare(b))),
};
writeFileSync(listPath, `${JSON.stringify(list, null, "\t")}\n`);
const keep = new Set(
	fixtures.flatMap((f) =>
		[
			f.file,
			...(f.frameFile ? [f.frameFile] : []),
			...(f.canvasPixels ?? []).map((c) => c.file),
			...(f.imageSizes ?? []).flatMap((i) => (i.file ? [i.file] : [])),
			...Object.values(f.styleImages ?? {}),
		].map((x) => x.slice(PREFIX.length)),
	),
);
for (const name of readdirSync(DIR)) if (name !== "pixels" && !keep.has(name)) rmSync(DIR + name);
for (const name of readdirSync(`${DIR}pixels`))
	if (!keep.has(`pixels/${name}`)) rmSync(`${DIR}pixels/${name}`);
console.log(
	`${fixtures.length} fixtures show ${Object.keys(byPlace).length} places, ${list.failed.length} failed`,
);

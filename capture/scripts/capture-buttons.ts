// The extra button set (scenes-buttons.ts): captured like the main set, with its own list
// (capture/fixtures-buttons.json) and files (capture/fixtures-buttons/). The main set is not touched.
// Paths in the list are relative to capture/fixtures/, as in fixtures.json, so the replay reads both.
// In a fixture, every place it shows carries data-capture-place="<workbench place id> ...".
// Usage: bun run capture:buttons [--mobile phone|tablet] [--only <id prefix>]...
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { liveSelector, normSelector } from "./css.ts";
import { closeExtraPages, pageFor, restoreLayout, snapshotLayout } from "./discover.ts";
import { type CaptureOut, ensureDirs, install, makeCtx, runScene } from "./engine.ts";
import { close, launch, leaveMobile, verifyIsolation, WORK } from "./obsidian.ts";
import { CAPTURE, themeSelectors } from "./plan.ts";
import { buttonScenes } from "./scenes-buttons.ts";
import type { Ctx, FixtureEntry, ItemDef, Scene } from "./types.ts";

type Entry = FixtureEntry & {
	places: string[];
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

/** The item with its places marked in the page before the snapshot. */
function marked(item: ItemDef): ItemDef {
	const auto = item.auto ? new RegExp(item.auto) : undefined;
	const asks = places
		.filter((p) => item.places?.[p.id] !== undefined || auto?.test(p.id))
		.map((p) => [p.id, p.selector, item.places?.[p.id] ?? ""]);
	if (!asks.length) return item;
	return {
		...item,
		before: async (ctx: Ctx) => {
			await item.before?.(ctx);
			await ctx.js(
				"const [asks, target] = arg; const root = await cap.locate(target, true); const docs = [document, ...[...document.querySelectorAll('iframe')].map((f) => { try { return f.contentDocument; } catch { return null; } }).filter(Boolean)]; for (const d of docs) for (const e of d.querySelectorAll('[data-capture-place]')) e.removeAttribute('data-capture-place'); for (const [id, sel, at] of asks) { let list = []; if (at) { const e = cap.find(at); if (e?.matches(sel)) list = [e]; } else for (const d of docs) for (const e of d.querySelectorAll(d === document ? sel : sel.replace(/^\\.canvas-node-content(\\.markdown-embed)?/, '.mod-inside-iframe'))) if (d !== document || !root || root.contains(e)) list.push(e); const e = list.find((x) => x.getClientRects().length) ?? list[0]; if (e) e.setAttribute('data-capture-place', ((e.getAttribute('data-capture-place') ?? '') + ' ' + id).trim()); }",
				[asks, item.target],
			);
			// An editor in a frame: its own document too, as XML, in <id>.frame.xhtml.
			const frame = await ctx.js<string | null>(
				"const f = [...document.querySelectorAll('.canvas-node iframe')].find((x) => x.contentDocument?.querySelector('[data-capture-place]')); if (!f) return null; const c = f.contentDocument.documentElement.cloneNode(true); for (const e of c.querySelectorAll('script, style, link')) e.remove(); return new XMLSerializer().serializeToString(c);",
			);
			if (frame) frames.set(item.id, frame);
		},
	};
}

const out: CaptureOut = {
	fixturesDir: DIR,
	screenshotsDir: join(WORK, "screenshots-buttons"),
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
const scenes: Scene[] = buttonScenes().map((s) => ({ ...s, items: s.items.map(marked) }));
const known = new Set(scenes.flatMap((s) => s.items.map((i) => i.id)));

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
			const html = readFileSync(file, "utf8").replaceAll(/ data-cap-row="[^"]*"/g, "");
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

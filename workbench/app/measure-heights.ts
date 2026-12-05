// Measures the size every demo of the workbench's pages needs, and writes it down
// (heights/<page>.json), so that demos keep that room from the start and nothing moves while
// they are drawn.
//
//   bun run workbench:heights [address of a running workbench]
//
// Every demo is drawn under default Obsidian, the released theme and the current build, and the
// most any of them needs is kept. Run it again when the pages or the captures change; a demo
// that later needs more still grows, without moving what is under the pointer.
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import type { ViewerData } from "./types.ts";

const address = process.argv[2] ?? "http://127.0.0.1:5173";
const SIDES = [
	{ left: { kind: "default" }, right: { kind: "release" } },
	{ left: { kind: "build" }, right: { kind: "build" } },
];
const browser = await chromium.launch();
const need = new Map<string, Map<string, [number, number]>>();
for (const sides of SIDES) {
	const context = await browser.newContext({ viewport: { width: 2560, height: 1200 } });
	await context.addInitScript((chosen) => {
		localStorage.setItem("mw-viewer-sides", JSON.stringify(chosen));
	}, sides);
	const page = await context.newPage();
	await page.goto(address);
	const data = (await page.evaluate(async () => (await fetch("/api/data")).json())) as ViewerData;
	for (const { id } of data.pages) {
		await page.goto(`${address}/#${id}`);
		await page.reload();
		await page.waitForSelector(".entry[data-what]");
		const found = need.get(id) ?? new Map<string, [number, number]>();
		need.set(id, found);
		// To the very bottom: the page gets longer as rows turn out to need more, so its length is
		// asked again at every step.
		const length = () => page.evaluate(() => document.querySelector("main")?.scrollHeight ?? 0);
		for (let y = 0; y < (await length()); y += 900) {
			await page.evaluate((to) => document.querySelector("main")?.scrollTo(0, to), y);
			// Every element on screen is drawn, or says why it is not.
			await page.waitForFunction(
				() =>
					[...document.querySelectorAll<HTMLElement>(".cell")]
						.filter((c) => {
							const r = c.getBoundingClientRect();
							return r.bottom > 0 && r.top < innerHeight;
						})
						.every((c) => c.classList.contains("ready") || c.dataset.note),
				null,
				{ timeout: 120_000 },
			);
			const sizes = await page.evaluate(() =>
				[...document.querySelectorAll<HTMLElement>(".cell[data-drawn-w]")].map(
					(c) =>
						[c.dataset.what ?? "", Number(c.dataset.drawnW), Number(c.dataset.drawnH)] as [
							string,
							number,
							number,
						],
				),
			);
			for (const [what, w, h] of sizes) {
				const [oldW, oldH] = found.get(what) ?? [0, 0];
				found.set(what, [Math.max(oldW, w), Math.max(oldH, h)]);
			}
		}
	}
	await context.close();
}
await browser.close();
mkdirSync(`${import.meta.dirname}/heights`, { recursive: true });
for (const [id, found] of need) {
	const sizes = [...found].sort(([a], [b]) => a.localeCompare(b));
	writeFileSync(
		`${import.meta.dirname}/heights/${id}.json`,
		`${JSON.stringify(Object.fromEntries(sizes), null, "\t")}\n`,
	);
	console.log(`${id}: ${found.size} demos measured.`);
}

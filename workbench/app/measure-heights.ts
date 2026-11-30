// Measures the height every row of the workbench's pages needs, and writes it down
// (heights/<page>.json), so that rows keep that height from the start and nothing moves while
// their elements are drawn.
//
//   bun run workbench:heights [address of a running workbench]
//
// Every row is drawn under default Obsidian, the released theme and the current build, and the
// most any of them needs is kept. Run it again when the pages or the captures change; a row
// whose element later needs more still grows, without moving what is under the pointer.
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import type { ViewerData } from "./types.ts";

const address = process.argv[2] ?? "http://127.0.0.1:5173";
const SIDES = [
	{ left: { kind: "default" }, right: { kind: "release" } },
	{ left: { kind: "build" }, right: { kind: "build" } },
];
const browser = await chromium.launch();
const need = new Map<string, Map<string, number>>();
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
		await page.waitForSelector(".row[data-what]");
		const found = need.get(id) ?? new Map<string, number>();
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
			const rows = await page.evaluate(() =>
				[...document.querySelectorAll<HTMLElement>(".row[data-need]")].map(
					(r) => [r.dataset.what ?? "", Number(r.dataset.need)] as [string, number],
				),
			);
			for (const [what, height] of rows) found.set(what, Math.max(found.get(what) ?? 0, height));
		}
	}
	await context.close();
}
await browser.close();
mkdirSync(`${import.meta.dirname}/heights`, { recursive: true });
for (const [id, found] of need) {
	// Only rows taller than the plain row are written down.
	const tall = [...found]
		.filter(([, height]) => height > 46)
		.sort(([a], [b]) => a.localeCompare(b));
	writeFileSync(
		`${import.meta.dirname}/heights/${id}.json`,
		`${JSON.stringify(Object.fromEntries(tall), null, "\t")}\n`,
	);
	console.log(`${id}: ${found.size} rows measured, ${tall.length} need more than the plain row.`);
}

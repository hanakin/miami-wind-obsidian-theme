// Makes the "where is it" pictures: for every placement on every component page, a picture of
// the place as Obsidian draws it with no theme at all, cut around the element with enough of its
// surroundings to recognize the spot, the element outlined.
//
//   bun run workbench:where
//
// They are a fixed set, saved under workbench/app/public/where/ and shown by the "Where"
// control. Run this again after new captures (a new Obsidian version) or new placements.
import { mkdirSync, rmSync } from "node:fs";
import { chromium } from "playwright";
import { createServer } from "vite";

// A port of its own, so a workbench that is running is left alone.
process.env.PORT = process.env.WHERE_PORT ?? "5233";
delete process.env.WORKBENCH_ORIGIN;
delete process.env.WORKBENCH_FRAME_ORIGIN;

const APP = import.meta.dirname;
const OUT = `${APP}/public/where`;
// How much of the window a picture shows around the element.
const [WIDTH, HEIGHT] = [560, 340];

const server = await createServer({ configFile: `${APP}/vite.config.ts` });
await server.listen();
const page = `http://127.0.0.1:${process.env.PORT}`;
const browser = await chromium.launch();
try {
	// Default Obsidian: a side with no theme.
	const sides = (await (
		await fetch(`${page}/api/sides`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Origin: page },
			body: JSON.stringify({ left: { kind: "default" }, right: { kind: "default" } }),
		})
	).json()) as { left: { sha256: string } };
	const data = (await (await fetch(`${page}/api/data`)).json()) as {
		frameOrigin: string;
		pages: {
			id: string;
			kinds: {
				id: string;
				size: [number, number];
				variations: { id: string; size: [number, number] }[];
			}[];
		}[];
	};
	rmSync(OUT, { recursive: true, force: true });
	mkdirSync(OUT, { recursive: true });
	const tab = await browser.newPage();
	let made = 0;
	const missing: string[] = [];
	for (const p of data.pages) {
		for (const kind of p.kinds) {
			for (const [path, size] of [
				[`${p.id}/${kind.id}`, kind.size] as const,
				...kind.variations.map((v) => [`${p.id}/${kind.id}/${v.id}`, v.size] as const),
			]) {
				await tab.setViewportSize({ width: size[0], height: size[1] });
				await tab.goto(`${data.frameOrigin}/frame/${sides.left.sha256}/${path}?where`);
				await tab.waitForFunction(() => document.documentElement.dataset.mw !== undefined);
				const told = await tab.evaluate(
					() =>
						JSON.parse(document.documentElement.dataset.mw ?? "null") as {
							mwRect: number[] | null;
						},
				);
				const r = told.mwRect;
				if (!r) {
					missing.push(path);
					continue;
				}
				const [x = 0, y = 0, w = 0, h = 0] = r;
				const width = Math.min(size[0], Math.max(WIDTH, w + 80));
				const height = Math.min(size[1], Math.max(HEIGHT, h + 80));
				const left = Math.min(Math.max(0, x + w / 2 - width / 2), size[0] - width);
				const top = Math.min(Math.max(0, y + h / 2 - height / 2), size[1] - height);
				await tab.screenshot({
					path: `${OUT}/${path.replaceAll("/", "--")}.png`,
					clip: { x: Math.round(left), y: Math.round(top), width, height },
				});
				made++;
			}
		}
	}
	console.log(`Made ${made} pictures in workbench/app/public/where/.`);
	if (missing.length > 0) {
		console.log(`Not found in default Obsidian, so no picture: ${missing.join(", ")}`);
		process.exitCode = 1;
	}
} finally {
	await browser.close();
	await server.close();
}

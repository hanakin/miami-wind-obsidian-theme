// Brings in the "where is it" pictures: for every placement on the component pages, a picture
// of the place as real Obsidian draws it with no theme, cut around the element, the element
// outlined. The capture agent shoots them (`bun run capture:where` in the capture worktree) and
// lists them in an index keyed by capture, selector and match number.
//
//   bun run workbench:where [folder with index.json]
//
// They are a fixed set, copied to workbench/app/public/where/ and shown by the "Where" control.
// Run this again after new pictures are shot (a new Obsidian version, more components).
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import type { Page, Placement } from "./pages.ts";

const FROM = process.argv[2] ?? `${process.env.HOME}/Work/miami-wind-obsidian-capture/where/1.15.1`;
const APP = import.meta.dirname;
const OUT = `${APP}/public/where`;

const index = JSON.parse(readFileSync(`${FROM}/index.json`, "utf8")) as {
	pictures: Record<string, { file: string }>;
};
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
let copied = 0;
const missing: string[] = [];
for (const file of readdirSync(`${APP}/pages`).filter((f) => f.endsWith(".json"))) {
	const page = JSON.parse(readFileSync(`${APP}/pages/${file}`, "utf8")) as Page;
	for (const kind of page.kinds) {
		const places: [string, Placement][] = [
			[`${page.id}--${kind.id}`, kind],
			...kind.variations.map((v): [string, Placement] => [`${page.id}--${kind.id}--${v.id}`, v]),
		];
		for (const [name, place] of places) {
			const picture = index.pictures[`${place.fixture}|${place.pick ?? ""}|${place.match ?? 0}`];
			if (!picture) {
				missing.push(name.replaceAll("--", "/"));
				continue;
			}
			copyFileSync(`${FROM}/${picture.file}`, `${OUT}/${name}.png`);
			copied++;
		}
	}
}
console.log(`Copied ${copied} pictures to workbench/app/public/where/.`);
if (missing.length > 0) console.log(`No picture was shot for: ${missing.join(", ")}`);

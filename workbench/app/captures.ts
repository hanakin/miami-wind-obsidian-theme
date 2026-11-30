// The captures the workbench draws from: Obsidian's own markup, saved by the capture agent.
// There are two sets with the same layout. The official one (capture/fixtures.json) and, when it
// exists, an extra one for buttons no official capture shows (capture/fixtures-buttons.json; its
// ids all start with "buttons."). A capture's files are named from capture/fixtures/ in both.
import { existsSync, readFileSync } from "node:fs";

/** One capture as its index lists it: what the replay reads (capture/scripts/types.ts). */
export interface Captured {
	id: string;
	/** File name under capture/fixtures; ".xhtml" for trees HTML text cannot hold. */
	file: string;
	viewport?: [number, number];
	quirks?: boolean;
	styles?: string[];
	runtimeStyles?: string[];
	trimSelector?: string;
	imageSizes?: { index: number; width: number; height: number; file?: string }[];
	/** Saved images that inline styles use, by the exact address written in the capture. */
	styleImages?: Record<string, string>;
	canvasPixels?: { index: number; frame?: string | null; file: string }[];
}

const SETS = ["capture/fixtures.json", "capture/fixtures-buttons.json"];

/** Every capture of both sets, by id. `root` is the repository root with a trailing slash. */
export function readCaptures(root: string): Map<string, Captured> {
	const all = new Map<string, Captured>();
	for (const set of SETS) {
		if (!existsSync(`${root}${set}`)) continue;
		const index = JSON.parse(readFileSync(`${root}${set}`, "utf8")) as { fixtures: Captured[] };
		for (const capture of index.fixtures) all.set(capture.id, capture);
	}
	return all;
}

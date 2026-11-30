// The captures the workbench draws from: Obsidian's own markup, saved by the capture agent.
// There are two sets with the same layout. The official one (capture/fixtures.json) and, when it
// exists, an extra one for buttons no official capture shows (capture/fixtures-buttons.json; its
// ids all start with "buttons."). A capture's files are named from capture/fixtures/ in both.
//
// Until the extra set is in the repository it can be read from where the capture agent keeps it:
// WORKBENCH_EXTRA_CAPTURES names that fixtures-buttons.json (its files are found beside it).
import { existsSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

/** One capture as its index lists it: what the replay reads (capture/scripts/types.ts). */
export interface Captured {
	id: string;
	/** File name under capture/fixtures; ".xhtml" for trees HTML text cannot hold. */
	file: string;
	/** The capture/fixtures folder its files are named from. */
	dir: string;
	/** In the extra set: the places (inventory ids, without the component) this capture shows. */
	places?: string[];
	/** Of those, the places that show in it at rest. */
	visible?: string[];
	/** Where in Obsidian it was taken: "mobile-phone", "mobile-tablet", "right-sidebar". */
	surface?: string;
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

/** The lists of captures to read: the official one, then the extra one. */
const sets = (root: string) => [
	`${root}capture/fixtures.json`,
	process.env.WORKBENCH_EXTRA_CAPTURES || `${root}capture/fixtures-buttons.json`,
];

/** Every capture of both sets, by id. `root` is the repository root with a trailing slash. */
export function readCaptures(root: string): Map<string, Captured> {
	const all = new Map<string, Captured>();
	for (const list of sets(root)) {
		if (!existsSync(list)) continue;
		const index = JSON.parse(readFileSync(list, "utf8")) as { fixtures: Omit<Captured, "dir">[] };
		for (const capture of index.fixtures) {
			all.set(capture.id, { ...capture, dir: `${dirname(list)}/fixtures` });
		}
	}
	return all;
}

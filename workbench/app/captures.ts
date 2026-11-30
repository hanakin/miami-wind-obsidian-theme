// The captures the workbench draws from: Obsidian's own markup, saved by the capture agent.
// There are two sets with the same layout. The official one (capture/fixtures.json) and, when it
// exists, an extra one for buttons no official capture shows (capture/fixtures-buttons.json; its
// ids all start with "buttons."). A capture's files are named from capture/fixtures/ in both.
//
// A third set is not a capture at all: for the places nothing can capture (a Sync or Publish
// account is needed), the Obsidian SME rebuilt the page from the app's own markup. It is in the
// same layout, under workbench/app/rebuilt/, with the list of those places and why each has no
// screenshot. A live capture of a place always comes before it.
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
	/**
	 * In the extra set: the document of an editor that sits in a frame of its own (a note card on
	 * a canvas), saved beside the capture. Places inside it are marked there, not in `file`.
	 */
	frameFile?: string;
	/** True for a page rebuilt from the app's markup, not captured from the running app. */
	rebuilt?: boolean;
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

const REBUILT = "workbench/app/rebuilt/fixtures.json";

/** The lists of captures to read: the official one, the extra one, then the rebuilt pages. */
const sets = (root: string) => [
	`${root}capture/fixtures.json`,
	process.env.WORKBENCH_EXTRA_CAPTURES || `${root}capture/fixtures-buttons.json`,
	`${root}${REBUILT}`,
];

/** The places nothing can capture, by inventory id without the component: why, in a few words. */
export interface Rebuilt {
	inventory?: { version?: string; placesHash?: string };
	places: Record<string, { fixture?: string; reason: string }>;
}
export function readRebuilt(root: string): Rebuilt {
	if (!existsSync(`${root}${REBUILT}`)) return { places: {} };
	const read = JSON.parse(readFileSync(`${root}${REBUILT}`, "utf8")) as Partial<Rebuilt>;
	return { inventory: read.inventory, places: read.places ?? {} };
}

/** Every capture of all sets, by id. `root` is the repository root with a trailing slash. */
export function readCaptures(root: string): Map<string, Captured> {
	const all = new Map<string, Captured>();
	for (const list of sets(root)) {
		if (!existsSync(list)) continue;
		const index = JSON.parse(readFileSync(list, "utf8")) as { fixtures: Omit<Captured, "dir">[] };
		for (const capture of index.fixtures) {
			const dir = `${dirname(list)}/fixtures`;
			all.set(capture.id, {
				...capture,
				dir,
				...(list.endsWith(REBUILT) ? { rebuilt: true } : {}),
			});
			// An editor in a frame of its own is a document of its own: it is drawn as one, under
			// the capture's id with ".frame" added, with the stylesheets recorded on the frame.
			if (capture.frameFile && existsSync(`${dir}/${capture.frameFile}`)) {
				const own = /data-capture-frame-styles="([^"]*)"/.exec(
					readFileSync(`${dir}/${capture.file}`, "utf8"),
				)?.[1];
				all.set(`${capture.id}.frame`, {
					...capture,
					id: `${capture.id}.frame`,
					file: capture.frameFile,
					frameFile: undefined,
					dir,
					...(own ? { runtimeStyles: own.split(" ").filter(Boolean) } : {}),
				});
			}
		}
	}
	return all;
}

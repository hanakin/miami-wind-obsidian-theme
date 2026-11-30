// The screenshots of places: where each place is in Obsidian, shot by the capture agent in
// default Obsidian with no theme. They are large, so they are not in the repository. The
// workbench reads them from one folder:
//
//   WORKBENCH_WHERE   the folder with index.json and the pictures
//
// On a server that folder is a copy made when the workbench is deployed (workbench/deploy/
// push.sh), so the pages do not depend on the machine the pictures were shot on.
//
// The index lists one clean picture per screen, and for each place (by its id in the inventory,
// "button/dialog-cancel") the screen it is on and the ring to draw around it there. The capture
// agent designs the ring (a circle for an icon, a rounded shape for a wide button, kept clear
// of the element and its neighbors); the page only draws it.
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { sep } from "node:path";

export const WHERE_FOLDER =
	process.env.WORKBENCH_WHERE ??
	`${process.env.HOME}/Work/miami-wind-obsidian-capture/where/1.15.1`;

/** One place's screenshot, as the page needs it. */
export interface Shot {
	/** The picture's file name, asked for at /where/<file>. */
	file: string;
	/** The picture's size in its own pixels. */
	size?: [number, number];
	/** The ring around the place: the middle of its line, in the picture's pixels. */
	circle?: [number, number, number, number];
	/** The ring's corner radius, in the picture's pixels. */
	round?: number;
}

/** index.json as the capture agent writes it. */
export interface Index {
	/**
	 * The inventory the screenshots were made from: the hash of its places (their ids, selectors,
	 * examples and what else they change), or of the whole file's bytes.
	 */
	inventory?: { sha256?: string; placesHash?: string; version?: string; generated?: string };
	deviceScale?: number;
	screens?: Record<string, { file: string; size?: [number, number] }>;
	places?: Record<string, { screen: string; circle?: number[]; round?: number }>;
}

const rect = (b: unknown): [number, number, number, number] | undefined =>
	Array.isArray(b) && b.length === 4 && b.every((n) => Number.isFinite(n))
		? (b as [number, number, number, number])
		: undefined;

/** Every place's screenshot in an index, by place id. */
export function shots(index: Index): Record<string, Shot> {
	const out: Record<string, Shot> = {};
	for (const [place, p] of Object.entries(index.places ?? {})) {
		const screen = index.screens?.[p.screen];
		if (!screen) continue;
		out[place] = {
			file: screen.file,
			size: screen.size,
			circle: rect(p.circle),
			round: Number.isFinite(p.round) ? p.round : undefined,
		};
	}
	return out;
}

/** The folder's index, or an empty one when there is no folder (a fresh clone, CI). */
/**
 * The places nothing can take a screenshot of (a Sync account is needed, say), by place id, each
 * with the reason in a few words: the capture agent's no-picture.json, beside the index.
 */
export function readNoPicture(folder = WHERE_FOLDER): {
	placesHash?: string;
	reasons: Record<string, string>;
} {
	const path = `${folder}/no-picture.json`;
	if (!existsSync(path)) return { reasons: {} };
	const read = JSON.parse(readFileSync(path, "utf8")) as {
		inventory?: { placesHash?: string };
		places?: { id: string; reason: string }[];
	};
	return {
		placesHash: read.inventory?.placesHash,
		reasons: Object.fromEntries((read.places ?? []).map((p) => [p.id, p.reason])),
	};
}

export function readIndex(folder = WHERE_FOLDER): Index {
	const path = `${folder}/index.json`;
	return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Index) : {};
}

// The index, read again only when the file changes.
let read:
	| { folder: string; mtime: number; shots: Record<string, Shot>; files: Set<string> }
	| undefined;
function current(folder: string): NonNullable<typeof read> {
	const path = `${folder}/index.json`;
	const mtime = existsSync(path) ? statSync(path).mtimeMs : 0;
	if (read?.folder !== folder || read.mtime !== mtime) {
		const found = shots(readIndex(folder));
		read = {
			folder,
			mtime,
			shots: found,
			files: new Set(Object.values(found).map((s) => s.file)),
		};
	}
	return read;
}

/** Every place's screenshot on hand, by place id: what the page is told. */
export const available = (folder = WHERE_FOLDER): Record<string, Shot> => current(folder).shots;

/**
 * One picture's bytes, by its file name, or undefined. Only a file the index names, and only
 * when it really sits inside the folder.
 */
export function picture(file: string, folder = WHERE_FOLDER): Uint8Array | undefined {
	if (!current(folder).files.has(file) || !existsSync(`${folder}/${file}`)) return undefined;
	const real = realpathSync(`${folder}/${file}`);
	if (!real.startsWith(realpathSync(folder) + sep) || !statSync(real).isFile()) return undefined;
	return readFileSync(real);
}

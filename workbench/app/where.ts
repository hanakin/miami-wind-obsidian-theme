// The screenshots of places: where each place is in Obsidian, shot by the capture agent twice,
// in default Obsidian and under the released Miami Wind theme, in the same state. They are large,
// so they are not in the repository. The workbench reads them from one folder:
//
//   WORKBENCH_WHERE        the folder with index.json and the pictures
//   WORKBENCH_WHERE_BEFORE the earlier set, shot in default Obsidian only: the picture of a place
//                          the newer set could not show under both themes
//   WORKBENCH_NO_PICTURE   the list of places nothing can picture, when it is not in that folder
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
	`${process.env.HOME}/Work/miami-wind-obsidian-capture/where-miami-wind/1.2.2`;
const BEFORE_FOLDER =
	process.env.WORKBENCH_WHERE_BEFORE ??
	`${process.env.HOME}/Work/miami-wind-obsidian-capture/where/1.15.1`;
// A picture from the earlier set is asked for under this start of its name.
const BEFORE = "before.";
const NO_PICTURE =
	process.env.WORKBENCH_NO_PICTURE ??
	`${process.env.HOME}/Work/miami-wind-obsidian-capture/where/1.15.1/no-picture.json`;

type Rect = [number, number, number, number];
/** One side's picture of a place: the file, and the ring to draw on it. */
export interface Side {
	/** The picture's file name, asked for at /where/<file>. */
	file: string;
	/** The picture's size in its own pixels. */
	size?: [number, number];
	/** The ring around the place: the middle of its line, in the picture's pixels. */
	circle?: Rect;
	/** The ring's corner radius, in the picture's pixels. */
	round?: number;
}

/** One place's screenshots, as the page needs them: default Obsidian, and the same under the theme. */
export interface Shot extends Side {
	/** The part of both pictures to show: what the place sits in, with a little around it. */
	crop?: Rect;
	/** The same screen under the released theme. */
	theme?: Side & {
		/** True where the theme does not reach (the vault chooser): both sides look the same. */
		unthemed?: boolean;
	};
}

/** index.json as the capture agent writes it. */
export interface Index {
	/**
	 * The inventory the screenshots were made from: the hash of its places (their ids, selectors,
	 * examples and what else they change), or of the whole file's bytes.
	 */
	inventory?: { sha256?: string; placesHash?: string; version?: string; generated?: string };
	deviceScale?: number;
	/** The theme the second picture of each place was shot under. */
	theme?: { name?: string; version?: string };
	screens?: Record<string, { file: string; size?: [number, number] }>;
	places?: Record<
		string,
		{
			screen: string;
			circle?: number[];
			round?: number;
			crop?: number[];
			theme?: { screen?: string; circle?: number[]; round?: number; unthemed?: boolean };
		}
	>;
	/** Places the capture agent could not picture under both themes, each with its reason. */
	skipped?: { id: string; reason?: string }[];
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
		const themed = p.theme?.screen ? index.screens?.[p.theme.screen] : undefined;
		out[place] = {
			file: screen.file,
			size: screen.size,
			circle: rect(p.circle),
			round: Number.isFinite(p.round) ? p.round : undefined,
			crop: rect(p.crop),
			...(themed
				? {
						theme: {
							file: themed.file,
							size: themed.size,
							circle: rect(p.theme?.circle),
							round: Number.isFinite(p.theme?.round) ? p.theme?.round : undefined,
							...(p.theme?.unthemed ? { unthemed: true } : {}),
						},
					}
				: {}),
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
	const path = existsSync(`${folder}/no-picture.json`) ? `${folder}/no-picture.json` : NO_PICTURE;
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
		const index = readIndex(folder);
		const found = shots(index);
		// A place the set could not show under both themes keeps its default picture from the
		// earlier set: the view then shows that side and says the other has none.
		const before = index.skipped?.length ? shots(readIndex(BEFORE_FOLDER)) : {};
		for (const { id } of index.skipped ?? []) {
			const older = before[id];
			if (!found[id] && older) {
				found[id] = { ...older, file: BEFORE + older.file, crop: undefined, theme: undefined };
			}
		}
		read = {
			folder,
			mtime,
			shots: found,
			files: new Set(
				Object.values(found).flatMap((s) => [s.file, ...(s.theme ? [s.theme.file] : [])]),
			),
		};
	}
	return read;
}

/** Every place's screenshot on hand, by place id: what the page is told. */
export const available = (folder = WHERE_FOLDER): Record<string, Shot> => current(folder).shots;

/** Where one picture is on disk, or undefined: only a file the index names, inside its folder. */
function pathOf(file: string, folder: string): string | undefined {
	if (!current(folder).files.has(file)) return undefined;
	const [from, name] = file.startsWith(BEFORE)
		? [BEFORE_FOLDER, file.slice(BEFORE.length)]
		: [folder, file];
	if (!existsSync(`${from}/${name}`)) return undefined;
	const real = realpathSync(`${from}/${name}`);
	return real.startsWith(realpathSync(from) + sep) && statSync(real).isFile() ? real : undefined;
}

/** True when the picture is on hand. */
export const pictured = (file: string, folder = WHERE_FOLDER): boolean =>
	pathOf(file, folder) !== undefined;

/**
 * One picture's bytes, by its file name, or undefined. Only a file the index names, and only
 * when it really sits inside the folder.
 */
export function picture(file: string, folder = WHERE_FOLDER): Uint8Array | undefined {
	const real = pathOf(file, folder);
	return real ? readFileSync(real) : undefined;
}

/** The theme the second picture of each place was shot under, as it is named: "Miami Wind 1.2.2". */
export function themeOf(folder = WHERE_FOLDER): string {
	const theme = readIndex(folder).theme;
	return [theme?.name, theme?.version].filter(Boolean).join(" ");
}

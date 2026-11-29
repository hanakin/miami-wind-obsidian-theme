// The screenshots of places: where each place is in Obsidian, shot by the capture agent with no
// theme and listed in an index by place id ("button/dialog-cancel"). They are large, so they are
// not in the repository. The workbench reads them from one folder:
//
//   WORKBENCH_WHERE   the folder with index.json and the pictures
//
// On a server that folder is a copy made when the workbench is deployed, so the pages do not
// depend on the machine the pictures were shot on.
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { sep } from "node:path";

export const WHERE_FOLDER =
	process.env.WORKBENCH_WHERE ??
	`${process.env.HOME}/Work/miami-wind-obsidian-capture/where/1.15.1`;

interface Index {
	pictures: Record<string, { placement: string; file: string }>;
}

// The index, read again only when the file changes.
let read: { mtime: number; files: Map<string, string> } | undefined;
function files(folder: string): Map<string, string> {
	const path = `${folder}/index.json`;
	if (!existsSync(path)) return new Map();
	const mtime = statSync(path).mtimeMs;
	if (read?.mtime !== mtime) {
		const index = JSON.parse(readFileSync(path, "utf8")) as Index;
		read = {
			mtime,
			files: new Map(Object.values(index.pictures ?? {}).map((p) => [p.placement, p.file])),
		};
	}
	return read.files;
}

/**
 * The screenshot of one place, by the place's id, or undefined when there is none. Only a file
 * the index names, and only when it really sits inside the folder.
 */
export function picture(place: string, folder = WHERE_FOLDER): Uint8Array | undefined {
	const file = files(folder).get(place);
	if (!file || !existsSync(`${folder}/${file}`)) return undefined;
	const real = realpathSync(`${folder}/${file}`);
	if (!real.startsWith(realpathSync(folder) + sep) || !statSync(real).isFile()) return undefined;
	return readFileSync(real);
}

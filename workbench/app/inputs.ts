// Content hashes of the captures: what the organization check's cache depends on.
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

// The hash of a file's bytes as they are now: read every time, never remembered by size or date.
function fileHash(path: string): string | undefined {
	try {
		return statSync(path).isFile() ? sha(readFileSync(path)) : undefined;
	} catch {
		return undefined;
	}
}

/** The content hash of each capture's own file, by id: what the organization cache depends on. */
export function fixtureHashes(root: string, fixtures: { id: string; file: string }[]): string[] {
	return fixtures.map(
		(f) => `${f.id}:${fileHash(`${root}capture/fixtures/${f.file}`) ?? "missing"}`,
	);
}

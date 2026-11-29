import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterAll, expect, it } from "vitest";
import { picture } from "./where.ts";

const base = mkdtempSync(`${tmpdir()}/mw-where-`);
afterAll(() => rmSync(base, { recursive: true, force: true }));
const folder = `${base}/where`;
mkdirSync(folder);
writeFileSync(`${base}/secret.png`, "secret");
writeFileSync(`${folder}/button.dialog-cancel.png`, "png bytes");
symlinkSync(`${base}/secret.png`, `${folder}/link.png`);
writeFileSync(
	`${folder}/index.json`,
	JSON.stringify({
		pictures: {
			"button/dialog-cancel": {
				placement: "button/dialog-cancel",
				file: "button.dialog-cancel.png",
			},
			"button/gone": { placement: "button/gone", file: "gone.png" },
			"button/outside": { placement: "button/outside", file: "../secret.png" },
			"button/linked": { placement: "button/linked", file: "link.png" },
		},
	}),
);

it("gives a place's screenshot by the place's id", () => {
	expect(Buffer.from(picture("button/dialog-cancel", folder) ?? "").toString()).toBe("png bytes");
});

it("gives nothing for a place with no picture, and never a file outside the folder", () => {
	for (const place of ["button/unknown", "button/gone", "button/outside", "button/linked"]) {
		expect(picture(place, folder), place).toBeUndefined();
	}
	// With no folder at all (CI, a fresh clone) there are simply no pictures.
	expect(picture("button/dialog-cancel", `${base}/nowhere`)).toBeUndefined();
});

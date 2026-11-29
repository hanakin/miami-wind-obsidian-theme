import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterAll, expect, it } from "vitest";
import { available, picture } from "./where.ts";

const base = mkdtempSync(`${tmpdir()}/mw-where-`);
afterAll(() => rmSync(base, { recursive: true, force: true }));
const folder = `${base}/where`;
mkdirSync(folder);
writeFileSync(`${base}/secret.png`, "secret");
writeFileSync(`${folder}/settings.png`, "png bytes");
symlinkSync(`${base}/secret.png`, `${folder}/link.png`);
writeFileSync(
	`${folder}/index.json`,
	JSON.stringify({
		deviceScale: 2,
		screens: {
			settings: { file: "settings.png", size: [1800, 1400] },
			gone: { file: "gone.png" },
			outside: { file: "../secret.png" },
			linked: { file: "link.png" },
		},
		places: {
			"button/clear": { screen: "settings", circle: [1230, 470, 120, 80], round: 40 },
			"button/view": { screen: "settings" },
			"button/gone": { screen: "gone" },
			"button/outside": { screen: "outside" },
			"button/linked": { screen: "linked" },
			"button/lost": { screen: "no-such-screen" },
		},
	}),
);

it("lists each place's screenshot: the screen it is on and the ring to draw there", () => {
	const found = available(folder);
	expect(found["button/clear"]).toEqual({
		file: "settings.png",
		size: [1800, 1400],
		circle: [1230, 470, 120, 80],
		round: 40,
	});
	// Two places on one screen share its picture. One with no ring designed has none drawn.
	expect(found["button/view"]?.file).toBe("settings.png");
	expect(found["button/view"]?.circle).toBeUndefined();
	expect(found["button/lost"]).toBeUndefined();
});

it("gives a picture's bytes by file name, and never a file the index does not name or one outside", () => {
	expect(Buffer.from(picture("settings.png", folder) ?? "").toString()).toBe("png bytes");
	for (const file of ["index.json", "gone.png", "../secret.png", "link.png", "secret.png"]) {
		expect(picture(file, folder), file).toBeUndefined();
	}
	// With no folder at all (CI, a fresh clone) there are simply no pictures.
	expect(available(`${base}/nowhere`)).toEqual({});
	expect(picture("settings.png", `${base}/nowhere`)).toBeUndefined();
});

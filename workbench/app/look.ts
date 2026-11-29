// Says in plain words how one placement of a component looks different from the component
// itself. Both looks are read from the live pictures (frame.ts), so the sentence is true for
// the theme on screen and changes as the theme is edited.

/** A few computed CSS values of one element, by property name. */
export type Look = Record<string, string>;

/** One way a placement differs: the words, and the color it is about when there is one. */
export interface Difference {
	text: string;
	color?: string;
}

const px = (value: string | undefined) => Number.parseFloat(value ?? "") || 0;
const clear = (color: string | undefined) =>
	!color || color === "transparent" || /^rgba\(.*,\s*0\)$/.test(color) || /\/\s*0\)$/.test(color);
const bordered = (look: Look) =>
	px(look["border-top-width"]) > 0 &&
	look["border-top-style"] !== "none" &&
	!clear(look["border-top-color"]);
const round = (n: number) => `${Math.round(n * 10) / 10}px`;

/** What differs between the component (`base`) and one placement of it (`here`). Empty: nothing. */
export function differs(base: Look, here: Look): Difference[] {
	const out: Difference[] = [];
	const [bg, bgBase] = [here["background-color"], base["background-color"]];
	if (clear(bg) !== clear(bgBase)) {
		out.push(clear(bg) ? { text: "no background" } : { text: "a background", color: bg });
	} else if (!clear(bg) && bg !== bgBase) out.push({ text: "another background", color: bg });

	if (here.color !== base.color) out.push({ text: "another text color", color: here.color });

	if (bordered(here) !== bordered(base)) {
		out.push(
			bordered(here)
				? { text: "a border", color: here["border-top-color"] }
				: { text: "no border" },
		);
	} else if (bordered(here) && here["border-top-color"] !== base["border-top-color"]) {
		out.push({ text: "another border color", color: here["border-top-color"] });
	}

	const [radius, radiusBase] = [
		px(here["border-top-left-radius"]),
		px(base["border-top-left-radius"]),
	];
	if (radius !== radiusBase) {
		out.push({ text: `${radius > radiusBase ? "rounder" : "squarer"} corners (${round(radius)})` });
	}

	const sides = ["padding-top", "padding-right", "padding-bottom", "padding-left"];
	const room = (look: Look) => sides.reduce((sum, side) => sum + px(look[side]), 0);
	if (sides.some((side) => px(here[side]) !== px(base[side]))) {
		const [v, h] = [px(here["padding-top"]), px(here["padding-left"])];
		const amount = room(here) === room(base) ? "other" : room(here) > room(base) ? "more" : "less";
		out.push({ text: `${amount} room inside (${round(v)} ${round(h)})` });
	}

	const [height, heightBase] = [px(here.height), px(base.height)];
	if (Math.abs(height - heightBase) >= 1) {
		out.push({ text: `${height > heightBase ? "taller" : "shorter"} (${round(height)})` });
	}

	const [size, sizeBase] = [px(here["font-size"]), px(base["font-size"])];
	if (size !== sizeBase) {
		out.push({ text: `${size > sizeBase ? "larger" : "smaller"} text (${round(size)})` });
	}
	const [weight, weightBase] = [px(here["font-weight"]), px(base["font-weight"])];
	if (weight !== weightBase)
		out.push({ text: weight > weightBase ? "bolder text" : "lighter text" });

	const [shadow, shadowBase] = [here["box-shadow"] ?? "none", base["box-shadow"] ?? "none"];
	if ((shadow === "none") !== (shadowBase === "none")) {
		out.push({ text: shadow === "none" ? "no shadow" : "a shadow" });
	} else if (shadow !== shadowBase) out.push({ text: "another shadow" });

	if (px(here.opacity) !== px(base.opacity) && here.opacity !== undefined) {
		out.push({ text: `faded (${Math.round(px(here.opacity) * 100)}%)` });
	}
	return out;
}

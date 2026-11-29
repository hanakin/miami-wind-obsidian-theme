import { expect, it } from "vitest";
import { differs, type Look } from "./look.ts";

const button: Look = {
	"background-color": "rgb(49, 50, 68)",
	color: "rgb(205, 214, 244)",
	"border-top-color": "rgb(205, 214, 244)",
	"border-top-width": "0px",
	"border-top-style": "none",
	"border-top-left-radius": "5px",
	"padding-top": "4px",
	"padding-right": "12px",
	"padding-bottom": "4px",
	"padding-left": "12px",
	height: "30px",
	"font-size": "13px",
	"font-weight": "400",
	"box-shadow": "rgba(0, 0, 0, 0.3) 0px 1px 2px 0px",
	opacity: "1",
};

it("says nothing when a placement looks like the component", () => {
	expect(differs(button, { ...button })).toEqual([]);
});

it("says what differs in plain words, with the color where there is one", () => {
	const here: Look = {
		...button,
		"background-color": "rgba(0, 0, 0, 0)",
		color: "rgb(34, 211, 238)",
		"border-top-width": "1px",
		"border-top-style": "solid",
		"border-top-color": "rgb(69, 71, 90)",
		"border-top-left-radius": "8px",
		"padding-left": "6px",
		"padding-right": "6px",
		height: "24.5px",
		"font-size": "12px",
		"font-weight": "600",
		"box-shadow": "none",
		opacity: "0.5",
	};
	expect(differs(button, here)).toEqual([
		{ text: "no background" },
		{ text: "another text color", color: "rgb(34, 211, 238)" },
		{ text: "a border", color: "rgb(69, 71, 90)" },
		{ text: "rounder corners (8px)" },
		{ text: "less room inside (4px 6px)" },
		{ text: "shorter (24.5px)" },
		{ text: "smaller text (12px)" },
		{ text: "bolder text" },
		{ text: "no shadow" },
		{ text: "faded (50%)" },
	]);
});

it("does not call an unseen border a border", () => {
	// A border with a width but no color, or a color but no width, is not there to see.
	const clear = {
		...button,
		"border-top-width": "1px",
		"border-top-style": "solid",
		"border-top-color": "rgba(0, 0, 0, 0)",
	};
	expect(differs(button, clear)).toEqual([]);
	const background = { ...button, "background-color": "rgb(1, 2, 3)" };
	expect(differs(button, background)).toEqual([
		{ text: "another background", color: "rgb(1, 2, 3)" },
	]);
});

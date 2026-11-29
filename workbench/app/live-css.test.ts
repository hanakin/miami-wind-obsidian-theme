import { expect, it } from "vitest";
import { liveCss } from "./live-css.ts";

it("keeps the real state and adds the mark that holds it", () => {
	expect(liveCss(".a:hover .b { color: red }")).toBe(
		'.a:is(:hover, [data-capture-state~="hover"]) .b { color: red }',
	);
	expect(liveCss("button:focus-visible, button:active { color: red }")).toBe(
		'button:is(:focus-visible, [data-capture-state~="focus-visible"]), button:is(:active, [data-capture-state~="active"]) { color: red }',
	);
	// :focus is not read as the start of :focus-visible or :focus-within.
	expect(liveCss(".a:focus-within { color: red }")).toContain(
		'[data-capture-state~="focus-within"]',
	);
	expect(liveCss(".a:not(:hover) { color: red }")).toBe(
		'.a:not(:is(:hover, [data-capture-state~="hover"])) { color: red }',
	);
});

it("leaves alone what cannot take a mark", () => {
	const untouched = [
		".a::-webkit-scrollbar-thumb:hover { color: red }",
		".a::before { color: red }",
		".a:visited { color: red }",
		".hover\\:x { color: red }",
		"@media (hover: hover) { .a { color: red } }",
	];
	for (const css of untouched) expect(liveCss(css), css).toBe(css);
});

it("for a phone capture, keeps the finger's rules and drops the mouse's", () => {
	const css =
		"@media (hover: none) { .a { color: red } } @media (hover: hover) { .b { color: blue } } @media (pointer: coarse) { .c { color: green } } @media (max-width: 600px) { .d { color: black } }";
	const phone = liveCss(css, true);
	expect(phone).toContain(".a { color: red }");
	expect(phone).toContain(".c { color: green }");
	expect(phone).not.toContain(".b");
	expect(phone).not.toContain("hover: none");
	expect(phone).toContain("@media (max-width: 600px)");
	// On a desktop capture the browser's own answer stands.
	expect(liveCss(css)).toBe(css);
});

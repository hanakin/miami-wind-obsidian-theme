// A stylesheet for a live picture. Real states keep working (point at a button and :hover
// applies, as in Obsidian), and each state can also be held from outside with a mark on the
// element, so the page can show "hover" or "pressed" while you look at your code:
//
//   .a:hover   becomes   .a:is(:hover, [data-capture-state~="hover"])
//
// Both alternatives weigh the same as the pseudo-class alone, so the cascade is unchanged. The
// marks are the ones capture/ already uses for its saved states.
import postcss, { type AtRule, type Rule } from "postcss";

const STATE = /(?<!:):(hover|active|focus-visible|focus-within|focus)(?![\w-])/g;
// A state written after a pseudo-element (a scrollbar thumb's :hover) cannot sit inside :is().
const AFTER_PSEUDO_ELEMENT = /::[\w-]+(\([^)]*\))?[^\s,>+~]*:(hover|active|focus)/;

/**
 * `touch` is for a capture taken on a phone or tablet: rules Obsidian keeps for a finger
 * (hover: none, pointer: coarse) apply and the ones for a mouse do not, whatever the browser
 * showing the picture has. The same choice capture's own replay makes (replayCss).
 */
export function liveCss(css: string, touch = false): string {
	const root = postcss.parse(css);
	if (touch) {
		root.walkAtRules("media", (rule: AtRule) => {
			const query = rule.params.replace(/\s+/g, "");
			const mouse = /^\((any-)?(hover:hover|pointer:fine)\)$/.test(query);
			const finger = /^\((any-)?(hover:none|pointer:coarse)\)$/.test(query);
			if (finger) rule.replaceWith(rule.nodes ?? []);
			else if (mouse) rule.remove();
		});
	}
	root.walkRules((rule: Rule) => {
		STATE.lastIndex = 0;
		if (!STATE.test(rule.selector)) return;
		rule.selectors = rule.selectors.map((one) =>
			AFTER_PSEUDO_ELEMENT.test(one)
				? one
				: one.replace(
						STATE,
						(_m, state: string) => `:is(:${state}, [data-capture-state~="${state}"])`,
					),
		);
	});
	return root.toString();
}

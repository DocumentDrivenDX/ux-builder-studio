/* The studio's one door to what ux-builder doesn't publish yet. ux-builder decides
   how a brand is composed on a design system and whether a palette is good; the
   studio only asks. Everything else it uses comes from ux-builder's packages by name
   (@ux-builder/ui, tokens, visuals, engine, and ui/blueprint for the UX rules).

   When ux-builder publishes these, this file imports them by name and nothing else
   changes. test/layers.test.ts keeps every other file out of vendor/. */

// @ts-ignore: ux-builder's composition (plain JS, no types).
export { composeOn, resolveAll } from "../../../vendor/ux-builder/packages/tokens/compose-core.mjs";
// @ts-ignore: ux-builder's theme checks (plain JS, no types).
export { CHECKS as THEME_CHECKS, checkAppearance, checkTheme, isRed } from "../../../vendor/ux-builder/tools/theme-rules.mjs";
// @ts-ignore: ux-builder's contrast measure (plain JS, no types).
export { ratio, solid } from "../../../vendor/ux-builder/tools/contrast.mjs";

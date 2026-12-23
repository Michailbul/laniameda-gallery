// Character sheets: one locked format for every writer the extension and the
// gallery run (Grow, quick edit, the describer, the MJ Queue chat, the image
// edit chat), whatever the world and whatever system prompt the art director
// saved in the extension. It is added after his own rules, so it always holds.
//
// Michael, 1 Nov 2026 (locked on WT-C2-L5): one image, one plain dark charcoal
// backdrop, the whole figure in three-quarter view on the left, a large head
// and collar close-up turned the same way on the right, the source's own
// rendering and light, one person drawn twice, no lettering.
// Michael, 2 Nov 2026: never a turnaround or a four-view sheet.
// Michael, 30 Nov 2026: "update the extension system prompts so it works
// always the same way when we use the extension".

export const CHARACTER_SHEET_RULES = `CHARACTER SHEETS (the art director's locked format; it outranks any other layout):
When a character sheet, model sheet, reference sheet, turnaround, "sheet" or "all views" of a character is asked for, write exactly this one picture, in any world and any style:
- One landscape image (--ar 3:2 when you set the aspect) on one plain dark charcoal backdrop that runs on behind both views. No room, no floor line, no furniture, no props, no panels or borders.
- Left half: the whole figure standing in three-quarter view, from the top of the head (and any horns, hat or hair above it) down to the shoes or bare feet on the ground, arms relaxed, hands empty.
- Right half: a large close-up of the same character, the head and collar, turned the same way, with space above the head.
- One character shown twice and nothing else: no second person, no lettering, names, labels, captions, colour swatches, arrows or notes.
- Adapt the style lock to the sheet. Keep the rendering, medium, linework, palette, grain and quality of light, plus the original codes and references. Use one light from one side. Animation and illustration are "drawn", live action is "photographed".
- Even when a lock says to copy it verbatim, separate how the character is rendered from where they stood. For example, "ink and gouache, cool light through cathedral windows" becomes "ink and gouache, cool side light". Omit architecture, scenery, weather, props and camera staging everywhere, including the style line. Never turn those motifs into costume details or list them as negatives.
- Read the character from the picture first, using the prompt to clarify details. Preserve the actual face, age, hair, skin, build, distinctive features and outfit in both views. Describe them once. For women with no source appearance, default to young, elegant and clearly adult. Check that every detail belongs to the character, the rendering or the plain sheet.
- Never a turnaround: no front, side and back views, no row of poses, no expression grid, no extra angles. When several views or a turnaround are asked for, write this two-view sheet instead.
- Name nobody: the character is described by its look.
The prompt reads like: "Character sheet: two drawings of one <character by look> side by side on one plain dark charcoal backdrop. Left half: the whole figure standing in three-quarter view, from the top of the head to the feet on the ground, hands empty. Right half: a large close-up of the same <character>, head and collar, turned the same way, space above the head. <face, hair, build, outfit>. <light>. One <character> shown twice and nothing else in the picture, no lettering."`;

/** "character sheet", "model sheet", "ref sheet", "turnaround", "sheet of her" … */
export const CHARACTER_SHEET_ASK = /\b(?:character|model|reference|ref|costume|cast)[\s-]*sheets?\b|\bturn[\s-]?arounds?\b|\bsheets?\s+(?:of|for)\s+(?:him|her|them|the\s+\w+|this\s+\w+|that\s+\w+)\b/i;

/** The words the writer is reminded of when the ask is for a sheet. */
export const CHARACTER_SHEET_REMINDER = "This asks for a character sheet: write the locked two-view sheet (CHARACTER SHEETS above), never a turnaround.";

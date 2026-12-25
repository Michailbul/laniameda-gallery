// Which frames share a row, and which small sections share a line, so that
// every row fills the page (Michael, 24 Dec 2026: no empty space). Planned from
// the frames' aspect ratios alone, so the server render is already the final
// layout. A plan is a list of CSS widths; frames keep their shape, and frames
// in one row come out equally tall.

const GAP = 4; // --gap in review.css
const SECTION_GAP = 20;
// Below this share of a normal row a line is left short: one small portrait
// must not be blown up to the full width of the page.
const FLOOR = 0.5;

/** Splits widths-to-be (in order) into rows as close to `target` as they can get. */
function split(sizes: number[], target: number): number[][] {
  const best: Array<{ cost: number; from: number }> = [{ cost: 0, from: 0 }];
  for (let end = 1; end <= sizes.length; end += 1) {
    let sum = 0;
    let found = { cost: Infinity, from: end - 1 };
    for (let from = end - 1; from >= 0; from -= 1) {
      sum += sizes[from]!;
      // Whole numbers: the server and the browser must break a tie the same way.
      const cost = best[from]!.cost + Math.round(Math.log(sum / target) ** 2 * 1e5);
      if (cost < found.cost) found = { cost, from };
      if (sum > target * 2.5) break;
    }
    best.push(found);
  }
  const rows: number[][] = [];
  for (let end = sizes.length; end > 0; end = best[end]!.from) {
    rows.unshift(Array.from({ length: end - best[end]!.from }, (_, at) => best[end]!.from + at));
  }
  return rows;
}

const total = (values: number[]) => values.reduce((sum, value) => sum + value, 0);
const css = (share: number, gaps: number, own = 0) =>
  `calc((100% - ${gaps}px) * ${share.toFixed(5)} + ${(own - 0.05).toFixed(2)}px)`;

export type RowPlan = {
  /** Per section: its width on the line. */
  sections: Array<{ width: string; share: number }>;
  /** Per section, per frame: its width in the section, and its share of the page for `sizes`. */
  frames: Array<Array<{ width: string; share: number }>>;
};

/**
 * @param groups each section's aspect ratios, in order
 * @param targets each section's normal row, as a sum of aspect ratios
 */
export function planRows(groups: number[][], targets: number[]): RowPlan {
  const plan: RowPlan = { sections: [], frames: [] };
  const oneRow = groups.map((ratios, at) => split(ratios, targets[at]!).length === 1);
  for (let start = 0; start < groups.length;) {
    let end = start + 1;
    if (oneRow[start]) while (end < groups.length && oneRow[end]) end += 1;
    const target = Math.max(...targets.slice(start, end));
    // A run of one-row sections: they share lines the way frames share rows.
    for (const line of split(groups.slice(start, end).map(total), target)) {
      const members = line.map((at) => start + at);
      const sum = Math.max(total(members.map((at) => total(groups[at]!))), oneRow[start] ? target * FLOOR : 0);
      const gaps = total(members.map((at) => (groups[at]!.length - 1) * GAP)) + (members.length - 1) * SECTION_GAP;
      for (const at of members) {
        const ratios = groups[at]!;
        if (!oneRow[at]) {
          plan.sections[at] = { width: "100%", share: 1 };
          plan.frames[at] = [];
          for (const row of split(ratios, targets[at]!)) {
            const rowSum = total(row.map((item) => ratios[item]!));
            for (const item of row) {
              const share = ratios[item]! / rowSum;
              plan.frames[at]!.push({ width: css(share, (row.length - 1) * GAP), share });
            }
          }
          continue;
        }
        const own = total(ratios);
        plan.sections[at] = { width: css(own / sum, gaps, (ratios.length - 1) * GAP), share: own / sum };
        plan.frames[at] = ratios.map((ratio) => ({ width: css(ratio / own, (ratios.length - 1) * GAP), share: ratio / sum }));
      }
    }
    start = end;
  }
  return plan;
}

import { slugOf, type ReviewFolder, type ReviewItem } from "./review-client";

// A virtual view, never a folder to upload or move frames into. Folder slugs
// are slugified, so the leading ~ cannot collide with an actual character.
export const MAIN_CAST = "~cast";

// Folder notes are shared by every published round. Use a round's own
// "Group · Name · Description" caption for its cast instead. Match the
// name to the folder so an unrelated caption cannot rename a character.
function member(folder: ReviewFolder, item: ReviewItem) {
  const [area, name, ...description] = item.note?.split(" · ") ?? [];
  if (!area || !name || !description.length || slugOf(name) !== slugOf(folder.name)) return null;
  return { ...folder, area, name, note: description.join(" · ") };
}

export function characterNav(
  folders: ReviewFolder[],
  byFolder: Map<string, ReviewItem[]>,
  isDiscarded: (id: string) => boolean,
) {
  const counts = new Map<string, number>();
  const discarded = new Map<string, number>();
  const groups = new Map<string, ReviewFolder[]>();
  const cast = new Map<string, ReviewItem[]>();
  let total = 0;
  let castCount = 0;
  let hasLineup = false;
  let hasMember = false;
  for (const folder of folders) {
    if (folder.section !== "characters") continue;
    const items = byFolder.get(folder.id) ?? [];
    const current = items.filter((item) => !isDiscarded(item.assetId));
    counts.set(folder.id, current.length);
    discarded.set(folder.id, items.length - current.length);
    total += current.length;

    const ensemble = folder.area?.trim().toLowerCase() === "lineups";
    let role: ReviewFolder | null = null;
    const sheets: ReviewItem[] = [];
    for (const item of current) {
      const entry = ensemble ? folder : member(folder, item);
      if (!entry || (role && entry.area !== role.area)) continue;
      role = entry;
      sheets.push(item);
    }
    if (!role?.area) continue;
    if (ensemble) hasLineup = true;
    else hasMember = true;
    const group = groups.get(role.area) ?? [];
    group.push(role);
    groups.set(role.area, group);
    cast.set(role.id, sheets);
    castCount += sheets.length;
  }

  // Put the comparisons together, then pair single sheets without gaps.
  // Stable sorting preserves the project's order inside each group.
  const areas = [...groups].map(([area, rows]) => ({
    area,
    folders: rows.sort((a, b) => cast.get(b.id)!.length - cast.get(a.id)!.length),
  }));
  const roster = areas.flatMap((group) => group.folders);
  const names = new Map(roster.map((row) => [row.id as string, row]));
  return { counts, discarded, total, cast, castCount, hasRoster: hasLineup && hasMember, areas, roster, names };
}

export type CharacterNav = ReturnType<typeof characterNav>;

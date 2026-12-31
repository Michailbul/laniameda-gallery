import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { GalleryNarrowing, GalleryRoute } from "@/lib/gallery-routes";
import type { MediaKind, MenuFilterItem, SortOrder } from "@/components/gallery/filter-bar";
import type { SearchFolder, SearchStepReading } from "@/lib/search-instructions";

/** One picture a collection shows on its cover. `src` is always a still. */
export type HomeCover = { src: string; width?: number; height?: number };

/** A world, a collection or a folder inside one, ready to be drawn. */
export type HomeCollection = {
  id: string;
  name: string;
  description?: string;
  parentId?: string;
  /** Heading a folder stands under inside its world (Styles, Places, Cast…). */
  group?: string;
  /** Pieces filed right here, not counting its folders. */
  count: number;
  /** Folders inside. */
  childCount: number;
  isWorld: boolean;
  /** Its pieces are kept out of the main grid. */
  hidden: boolean;
  /** Best first; empty when the collection has no picture yet. */
  covers: HomeCover[];
  href: string;
};

export type HomeGroup = { key: string; label: string; items: HomeCollection[] };

/** A page or view to open from a menu. Has `href` (a page) or `onOpen` (a view). */
export type HomePlace = {
  key: string;
  label: string;
  hint?: string;
  icon: LucideIcon;
  href?: string;
  onOpen?: () => void;
  active?: boolean;
};

export type HomeTab = { key: string; label: string; active: boolean; count?: number; href?: string; onOpen?: () => void };

/** What a collection's menu can do. Missing handler: not offered. */
export type HomeCollectionAction = {
  key: string;
  label: string;
  hint?: string;
  icon: LucideIcon;
  /** Set on switches: shows a tick when on. */
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
  /** Asked before it runs: publishing never happens on one stray click. */
  confirm?: { title: string; body: string; button: string };
  onSelect?: () => void;
};

/**
 * The world's styles while a folder of it is open. On a style's own page a
 * pick opens that style; in any other folder it shows only the pieces of that
 * folder made in the style. null leaves: every style.
 */
export type HomeStyles = { items: HomeCollection[]; activeId: string | null; /** A pick opens the style instead of narrowing this folder. */ opens: boolean; select: (id: string | null) => void };

export type HomeUser = { name: string; handle?: string; photoUrl?: string | null; initial: string };

export type HomeSearch = {
  /** The kept steps and how each was read ("Dear Annete", "no cars"). */
  steps: string[];
  readings: SearchStepReading[];
  loading: boolean;
  error?: string;
  note?: string;
  history: string[][];
  /** Worlds and collections a search can name. */
  folders: SearchFolder[];
  /** The place a new search stays inside, when one is open. */
  scope: { id: string; name: string; folderIds: string[] } | null;
  /** Shows the pieces for these words in the grid. `everywhere` leaves the open world. */
  run: (steps: string[], options?: { everywhere?: boolean }) => void;
  removeStep: (index: number) => void;
  /** Leaves the search, keeps the place. */
  clear: () => void;
};

export type HomeFilters = {
  items: MenuFilterItem[];
  selected: string[];
  excluded: string[];
  toggle: (id: string) => void;
  exclude: (id: string) => void;
  mediaKind: MediaKind | null;
  setMediaKind: (kind: MediaKind | null) => void;
  likedOnly: boolean;
  setLikedOnly: (on: boolean) => void;
  sortOrder: SortOrder;
  setSortOrder: (order: SortOrder) => void;
  /** Randomize (or re-shuffle) the masonry grid immediately. */
  randomize: () => void;
  /** Hover/focus hint to pre-warm the next random slice and its thumbnails. */
  onRandomizeIntent?: () => void;
  zoom: number;
  setZoom: (zoom: number) => void;
  /** How many filters are on. */
  activeCount: number;
  clear: () => void;
  /** The full panel: saved views, leave-out, similar, chip editor, publish. */
  more: ReactNode;
};

/**
 * Everything a version of the main page needs. The dashboard owns the data and
 * the handlers; a version only decides how it looks. `view`:
 *   home        "/" with nothing narrowed: the walls, then the newest pieces
 *   pieces      one grid: /pieces, a filter, or a search from anywhere
 *   collection  a world, a collection or a folder is open
 *   place       a library view (Moodboards, Skills…): `content` is the whole page
 */
export type HomeModel = {
  view: "home" | "pieces" | "collection" | "place";
  /** The page's heading: "Inspiration", "Cassandra", "Moodboards". */
  title: string;
  user: HomeUser | null;
  /** False until the first covers are known; a wall shows its skeleton. */
  ready: boolean;
  worlds: HomeCollection[];
  collections: HomeCollection[];
  /** Top-level collections kept off the walls: empty, or hidden from the gallery. */
  rest: HomeCollection[];
  /** Every world, collection and folder, for lookups and search. */
  all: HomeCollection[];

  /** The open root world or collection, and the open folder inside it. */
  root: HomeCollection | null;
  folder: HomeCollection | null;
  /** The folders of the open world by heading; inside a style, the folders holding it. Empty inside any other folder. */
  groups: HomeGroup[];
  /** Every folder of the open root by heading, whatever is open. For side lists. */
  rootGroups: HomeGroup[];
  /** The open world's own views, most used first. `moreTabs` is the quiet rest. */
  tabs: HomeTab[];
  moreTabs: HomeTab[];
  /** The Folders tab is showing: draw `groups` above `content`. */
  showGroups: boolean;
  /** Set when the open folder can be read one style at a time. A world can have 90: never draw them all at once. */
  styles: HomeStyles | null;
  /** `content` is the pieces grid: draw the search summary and the filters above it. */
  showFilters: boolean;
  /** Small widgets a world brings along (its public page, its soundtrack). */
  extras: ReactNode;

  go: (route: GalleryRoute, narrowing?: GalleryNarrowing) => void;
  open: (id: string) => void;
  goHome: () => void;
  goPieces: () => void;

  /** The few main destinations: Home, All pieces, Inspiration. */
  main: HomePlace[];
  /** Moodboards, Skills, Stories, Bookmarks, Motion, Cinematography. */
  library: HomePlace[];
  /** Midjourney queue, Swipe, Director review, Publications. */
  tools: HomePlace[];
  /** Behind the profile picture: Settings, Agent keys, public page. */
  account: HomePlace[];
  /** Pages out of use: Tasks, Decisions, Newspaper, Storybooks, YouTube. Only the profile menu lists them. */
  archivedPages: HomePlace[];
  signOut?: () => void;

  addPieces: () => void;
  createCollection?: (name: string) => Promise<string | null>;
  createFolder?: (parentId: string, name: string) => Promise<string | null>;
  rename?: (id: string, name: string) => Promise<void> | void;
  remove?: (id: string) => Promise<void> | void;
  actionsFor: (collection: HomeCollection) => HomeCollectionAction[];
  /** Pieces dragged from the grid and dropped on a cover or a row. */
  dropPieces?: (collectionId: string, assetIds: string[]) => void;

  search: HomeSearch;
  filters: HomeFilters;
  /** The grid's own notices (search failed, published…). */
  notices: ReactNode;
  /** A round of choosing pieces for a moodboard is on. */
  picking: ReactNode;
};

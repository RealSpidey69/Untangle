export type Trail = { id: string; name: string; itemIds: string[] };
export type Viewport = { x: number; y: number; zoom: number };
export type Filters = {
  trailId: string;
  tag: string;
  status: "active" | "all" | "readLater" | "archived";
  focusId: string;
  depth: number;
};
export type SavedView = Filters & {
  id: string;
  name: string;
  viewport: Viewport;
  positions: { id: string; x: number; y: number }[];
};
export const defaultFilters: Filters = {
  trailId: "",
  tag: "",
  status: "active",
  focusId: "",
  depth: 1,
};

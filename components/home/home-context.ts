"use client";

import { createContext } from "react";
import type { HomeModel } from "./types";

/** The page's model, for parts drawn inside the grid rather than by a version. */
export const HomeContext = createContext<HomeModel | null>(null);

/** How many neighbours stand beside the pieces, so the wall under them starts with the next one. */
export const BesideContext = createContext<{ count: number; set: (count: number) => void }>({ count: 0, set: () => {} });

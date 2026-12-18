'use client';

import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';

type Tabs = { node: ReactNode; placed: boolean; setPlaced: (placed: boolean) => void };
const CatalogTabsContext = createContext<Tabs>({ node: null, placed: false, setPlaced: () => undefined });

/** Lets each inventory screen draw the section tabs right under its own title. */
export function CatalogTabsProvider({ tabs, children }: { tabs: ReactNode; children: ReactNode }) {
  const [placed, setPlaced] = useState(false);
  return <CatalogTabsContext.Provider value={{ node: tabs, placed, setPlaced }}>{children}</CatalogTabsContext.Provider>;
}

export function CatalogTabs() {
  const { node, setPlaced } = useContext(CatalogTabsContext);
  useLayoutEffect(() => { setPlaced(true); return () => setPlaced(false); }, [setPlaced]);
  return node;
}

/** Keeps the tabs reachable while a screen loads or when it failed. */
export function CatalogTabsFallback() {
  const { node, placed } = useContext(CatalogTabsContext);
  return placed ? null : node;
}

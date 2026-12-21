import { Download, History, House, Layers, List, Map, Menu, Plus, Settings, Trash2, Upload, type LucideIcon } from "lucide-react";
import { text } from "@/text";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  group: "records" | "data" | "app";
  /** Shows the number of borewells beside the label. */
  showCount?: boolean;
}

/** Where the Borewells list keeps its search, filters and sorting for this run of the app, so "Back to Borewells" finds them. */
export const LIST_SEARCH_KEY = "strata-borewells-search";

export const NAV: NavItem[] = [
  { to: "/", label: text.nav.home, icon: House, group: "records" },
  { to: "/borewells", label: text.nav.borewells, icon: List, group: "records", showCount: true },
  { to: "/map", label: text.nav.map, icon: Map, group: "records" },
  { to: "/section", label: text.nav.section, icon: Layers, group: "records" },
  { to: "/new", label: text.nav.newBorewell, icon: Plus, group: "data" },
  { to: "/import", label: text.nav.import, icon: Upload, group: "data" },
  { to: "/export", label: text.nav.export, icon: Download, group: "data" },
  { to: "/activity", label: text.nav.activity, icon: History, group: "app" },
  { to: "/recycle-bin", label: text.nav.recycleBin, icon: Trash2, group: "app" },
  { to: "/settings", label: text.nav.settings, icon: Settings, group: "app" },
];

/** The phone's bottom bar. */
export const PHONE_NAV: NavItem[] = [
  { to: "/borewells", label: text.nav.borewells, icon: List, group: "records" },
  { to: "/map", label: text.nav.map, icon: Map, group: "records" },
  { to: "/new", label: text.nav.newShort, icon: Plus, group: "data" },
  { to: "/more", label: text.nav.more, icon: Menu, group: "app" },
];

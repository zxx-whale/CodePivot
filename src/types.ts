export type Theme = "system" | "light" | "dark";
export type Page =
  | "home"
  | "resources"
  | "projects"
  | "websites"
  | "tools"
  | "desk"
  | "storage"
  | "settings";
export interface Preferences {
  theme: Theme;
  accent: "blue" | "green" | "orange";
  compact: boolean;
  reducedMotion: boolean;
  highContrast: boolean;
  shortcut: string;
  lastPage: Page;
}
export interface AppInfo {
  dataDir: string;
  dbVersion: number;
  version: string;
  preferences: Preferences;
  shortcutError: string | null;
}
export const defaultPreferences: Preferences = {
  theme: "system",
  accent: "blue",
  compact: false,
  reducedMotion: false,
  highContrast: false,
  shortcut: "Alt+Space",
  lastPage: "home",
};

export const THEME_KEY = 'gambit:theme';

export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

export function parseTheme(raw: string | null | undefined): Theme {
  return raw === 'light' || raw === 'dark' ? raw : 'system';
}

export function themeAttribute(theme: Theme, renderMode: boolean): 'light' | 'dark' | null {
  if (renderMode) return 'dark';
  return theme === 'system' ? null : theme;
}

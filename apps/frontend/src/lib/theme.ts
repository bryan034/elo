export type Theme = 'light' | 'dark';
export type ThemePreference = Theme | 'system';

export const themeCookie = 'elo-theme';
export const systemDarkQuery = '(prefers-color-scheme: dark)';

const listeners = new Set<() => void>();

export function parseThemePreference(value: string | null | undefined): ThemePreference {
 return value === 'dark' || value === 'system' ? value : 'light';
}

export function resolveTheme(preference: ThemePreference, systemDark: boolean): Theme {
 if (preference === 'system') return systemDark ? 'dark' : 'light';
 return preference;
}

export function currentThemePreference(): ThemePreference {
 return parseThemePreference(document.documentElement.dataset.themePreference);
}

export function setThemePreference(preference: ThemePreference) {
 const root = document.documentElement;
 root.dataset.themePreference = preference;
 root.dataset.theme = resolveTheme(preference, window.matchMedia(systemDarkQuery).matches);
 const secure = window.location.protocol === 'https:' ? '; Secure' : '';
 document.cookie = `${themeCookie}=${preference}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
 listeners.forEach(listener => listener());
}

export function subscribeTheme(listener: () => void) {
 listeners.add(listener);
 return () => { listeners.delete(listener); };
}

export const themeBootScript = `(function(){var d=document.documentElement,m=matchMedia(${JSON.stringify(systemDarkQuery)});function a(){if(d.dataset.themePreference==='system')d.dataset.theme=m.matches?'dark':'light'}a();m.addEventListener('change',a)})()`;

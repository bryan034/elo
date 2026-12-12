export type Theme = 'light' | 'dark';

export const themes: readonly Theme[] = ['light', 'dark'];
export const themeCookie = 'elo-theme';

const listeners = new Set<() => void>();

export function parseTheme(value: string | null | undefined): Theme {
 return value === 'dark' ? 'dark' : 'light';
}

export function currentTheme(): Theme {
 return parseTheme(document.documentElement.dataset.theme);
}

export function setTheme(theme: Theme) {
 document.documentElement.dataset.theme = theme;
 const secure = window.location.protocol === 'https:' ? '; Secure' : '';
 document.cookie = `${themeCookie}=${theme}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
 listeners.forEach(listener => listener());
}

export function subscribeTheme(listener: () => void) {
 listeners.add(listener);
 return () => { listeners.delete(listener); };
}

import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { currentThemePreference, parseThemePreference, resolveTheme, setThemePreference, themeBootScript, themeCookie } from './theme';

function mockSystem(dark: boolean) {
 vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: dark })));
}

beforeEach(() => { document.documentElement.removeAttribute('data-theme'); document.documentElement.removeAttribute('data-theme-preference'); });
afterEach(() => { vi.unstubAllGlobals(); document.cookie = `${themeCookie}=; Path=/; Max-Age=0`; });

test('unknown or missing values fall back to light', () => {
 expect(parseThemePreference(undefined)).toBe('light');
 expect(parseThemePreference('purple')).toBe('light');
 expect(parseThemePreference('dark')).toBe('dark');
 expect(parseThemePreference('system')).toBe('system');
});

test('system follows the device while light and dark ignore it', () => {
 expect(resolveTheme('system', true)).toBe('dark');
 expect(resolveTheme('system', false)).toBe('light');
 expect(resolveTheme('light', true)).toBe('light');
 expect(resolveTheme('dark', false)).toBe('dark');
});

test('choosing System stores the preference and applies the device theme', () => {
 mockSystem(true);
 setThemePreference('system');
 expect(currentThemePreference()).toBe('system');
 expect(document.documentElement.dataset.theme).toBe('dark');
 expect(document.cookie).toContain(`${themeCookie}=system`);
});

test('choosing Light keeps light on a dark device', () => {
 mockSystem(true);
 setThemePreference('light');
 expect(currentThemePreference()).toBe('light');
 expect(document.documentElement.dataset.theme).toBe('light');
});

test('boot script resolves system before paint and tracks device changes', () => {
 let change: () => void = () => {};
 const query = { matches: true, addEventListener: (_: string, fn: () => void) => { change = fn; } };
 vi.stubGlobal('matchMedia', () => query);
 document.documentElement.dataset.themePreference = 'system';
 document.documentElement.dataset.theme = 'light';
 new Function(themeBootScript)();
 expect(document.documentElement.dataset.theme).toBe('dark');
 query.matches = false;
 change();
 expect(document.documentElement.dataset.theme).toBe('light');
 document.documentElement.dataset.themePreference = 'dark';
 query.matches = false;
 change();
 expect(document.documentElement.dataset.theme).toBe('light');
});

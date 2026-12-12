import { beforeEach, expect, it, vi } from 'vitest';
import { currentTheme, parseTheme, setTheme, subscribeTheme } from './theme';

beforeEach(() => {
 delete document.documentElement.dataset.theme;
 document.cookie = 'elo-theme=; Path=/; Max-Age=0';
});

it('falls back to light for anything except dark', () => {
 expect(parseTheme('dark')).toBe('dark');
 expect(parseTheme('light')).toBe('light');
 expect(parseTheme('system')).toBe('light');
 expect(parseTheme('')).toBe('light');
 expect(parseTheme(undefined)).toBe('light');
 expect(parseTheme(null)).toBe('light');
});

it('reads the theme applied to the document', () => {
 expect(currentTheme()).toBe('light');
 document.documentElement.dataset.theme = 'dark';
 expect(currentTheme()).toBe('dark');
});

it('applies, stores and announces a theme change', () => {
 const listener = vi.fn();
 const unsubscribe = subscribeTheme(listener);
 setTheme('dark');
 expect(document.documentElement.dataset.theme).toBe('dark');
 expect(document.cookie).toContain('elo-theme=dark');
 expect(listener).toHaveBeenCalledTimes(1);
 unsubscribe();
 setTheme('light');
 expect(document.documentElement.dataset.theme).toBe('light');
 expect(listener).toHaveBeenCalledTimes(1);
});

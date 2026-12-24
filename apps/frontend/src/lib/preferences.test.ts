import { afterEach, expect, test } from 'vitest';
import { currentMotion, pipShown, prefersReducedMotion, setMotion, setPipShown, setStartPage, startPage } from './preferences';

afterEach(() => { localStorage.clear(); delete document.documentElement.dataset.motion; });

test('start page falls back to Home for missing or unknown values', () => {
 expect(startPage()).toBe('/dashboard');
 setStartPage('/roadmap');
 expect(startPage()).toBe('/roadmap');
 localStorage.setItem('elo.start-page', 'https://example.test');
 expect(startPage()).toBe('/dashboard');
 setStartPage('/dashboard');
 expect(localStorage.getItem('elo.start-page')).toBeNull();
});

test('Pip shows until it is hidden on this browser', () => {
 expect(pipShown()).toBe(true);
 setPipShown(false);
 expect(pipShown()).toBe(false);
 setPipShown(true);
 expect(pipShown()).toBe(true);
});

test('reduce motion marks the page and is remembered in a cookie', () => {
 expect(currentMotion()).toBe('device');
 expect(prefersReducedMotion()).toBe(false);
 setMotion('reduce');
 expect(document.documentElement.dataset.motion).toBe('reduce');
 expect(document.cookie).toContain('elo-motion=reduce');
 expect(prefersReducedMotion()).toBe(true);
 setMotion('device');
 expect(currentMotion()).toBe('device');
 expect(document.cookie).toContain('elo-motion=device');
});

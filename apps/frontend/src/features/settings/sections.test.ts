import { expect, test } from 'vitest';
import { settingsSection } from './sections';

test('only known sections below /settings have their own page', () => {
 expect(settingsSection('account')?.href).toBe('/settings/account');
 expect(settingsSection('plan')).toBeUndefined();
 expect(settingsSection('roadmap')).toBeUndefined();
});

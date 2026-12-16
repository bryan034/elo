export const settingsSections = [
 { id: 'plan', href: '/settings', label: 'Plan & billing', icon: 'crown' },
 { id: 'general', href: '/settings/general', label: 'General', icon: 'settings' },
 { id: 'study', href: '/settings/study', label: 'Study & calendar', icon: 'cal' },
 { id: 'notifications', href: '/settings/notifications', label: 'Notifications', icon: 'bell' },
 { id: 'privacy', href: '/settings/privacy', label: 'Privacy & data', icon: 'lock' },
 { id: 'account', href: '/settings/account', label: 'Account', icon: 'user' },
] as const;

export type SettingsSection = typeof settingsSections[number]['id'];

export const settingsSection = (id: string) => settingsSections.find(section => section.id === id && id !== 'plan');

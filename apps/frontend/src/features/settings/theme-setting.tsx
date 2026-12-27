"use client";
import { useId, useSyncExternalStore } from 'react';
import { currentThemePreference, setThemePreference, subscribeTheme, type ThemePreference } from '@/lib/theme';

const options: { id: ThemePreference; label: string; hint: string }[] = [
 { id: 'light', label: 'Light', hint: 'Bright surfaces with dark text.' },
 { id: 'dark', label: 'Dark', hint: 'Dim surfaces that are easier on the eyes at night.' },
 { id: 'system', label: 'System', hint: "Matches your device's light or dark setting." },
];

export function ThemeSetting() {
 const preference = useSyncExternalStore(subscribeTheme, currentThemePreference, () => 'light' as ThemePreference);
 const name = useId();
 return <section className="card settings-card" aria-labelledby={`${name}-title`}>
  <div className="settings-card-copy">
   <h2 id={`${name}-title`}>Theme</h2>
   <p>Applies across elo and is remembered on this browser.</p>
  </div>
  <fieldset className="theme-options">
   <legend className="visually-hidden">Theme</legend>
   {options.map(option => <label key={option.id} className="theme-option">
    <input type="radio" name={name} value={option.id} checked={preference === option.id} onChange={() => setThemePreference(option.id)} />
    <span className="theme-preview" data-preview={option.id} aria-hidden="true"><i /><i /><i /></span>
    <span className="theme-option-name">{option.label}</span>
    <span className="theme-option-hint">{option.hint}</span>
   </label>)}
  </fieldset>
 </section>;
}

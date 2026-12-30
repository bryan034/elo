import { useId } from 'react';

export function SettingSwitch({ label, hint, checked, disabled, onChange }: {
 label: string; hint: string; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void;
}) {
 const id = useId();
 return <label className="settings-switch">
  <span>
   <strong id={`${id}-label`}>{label}</strong>
   <span id={`${id}-hint`}>{hint}</span>
  </span>
  <input type="checkbox" role="switch" aria-labelledby={`${id}-label`} aria-describedby={`${id}-hint`} checked={checked} disabled={disabled} aria-busy={disabled}
   onChange={event => onChange(event.target.checked)}/>
 </label>;
}

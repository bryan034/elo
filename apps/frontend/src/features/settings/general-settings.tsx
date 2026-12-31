"use client";
import Image from 'next/image';
import { useId } from 'react';
import { useTour } from '@/features/tour/tour-provider';
import { currentMotion, pipShown, setMotion, setPipShown, setStartPage, startPage, startPages, usePreference } from '@/lib/preferences';
import { SettingSwitch } from './setting-switch';
import { ThemeSetting } from './theme-setting';
import { ProductFeedback } from './product-feedback';

export function GeneralSettings() {
 const { startTour } = useTour();
 const id = useId();
 const motion = usePreference(currentMotion, 'device');
 const pip = usePreference(pipShown, true);
 const start = usePreference(startPage, '/dashboard');
 return <>
  <ThemeSetting/>
  <section className="card settings-card" aria-labelledby={`${id}-browser`}>
   <div className="settings-card-copy"><h2 id={`${id}-browser`}>On this browser</h2><p>These choices are remembered on this browser only.</p></div>
   <label className="settings-select">
    <span><strong>Start page</strong><span>Where elo opens after you sign in.</span></span>
    <select value={start} onChange={event => setStartPage(event.target.value)}>{startPages.map(page => <option key={page.href} value={page.href}>{page.label}</option>)}</select>
   </label>
   <SettingSwitch label="Reduce motion" hint="Turn off animations and smooth scrolling. elo also follows your device’s setting." checked={motion === 'reduce'} onChange={on => setMotion(on ? 'reduce' : 'device')}/>
   <SettingSwitch label="Show Pip" hint="Keep Pip’s floating helper in the corner of each page." checked={pip} onChange={setPipShown}/>
  </section>
  <section className="settings-tour">
   <Image src="/brand/pip-avatar.webp" alt="" width={56} height={56} unoptimized draggable={false}/>
   <div className="settings-card-copy"><h2>Take Pip’s tour</h2><p>See how elo turns a career goal into a weekly plan.</p></div>
   <button type="button" className="btn ghost" onClick={() => startTour('settings')}>Give me a tour</button>
  </section>
  <ProductFeedback/>
 </>;
}

'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { IntroBay } from './intro-bay';
import { animateIntro } from './intro-motion';

const seenKey = 'elo.intro-seen';
const reducedMotion = '(prefers-reduced-motion: reduce)';
const prepare = `try {
 if (!location.hash && !localStorage.getItem('${seenKey}') &&
     !sessionStorage.getItem('elo.session') && !sessionStorage.getItem('elo.pending-logout-marker') &&
     document.documentElement.dataset.motion !== 'reduce' && !matchMedia('${reducedMotion}').matches) {
  document.currentScript.dataset.play = 'true';
 }
} catch {}`;

export function LandingIntro({ nonce }: { nonce?: string }) {
 const marker = useRef<HTMLScriptElement>(null);
 const scene = useRef<SVGSVGElement>(null);
 const [playing, setPlaying] = useState(false);

 useLayoutEffect(() => {
  const script = marker.current;
  if (!script?.dataset.play) return;
  delete script.dataset.play;
  if (window.scrollY || document.activeElement !== document.body) return;
  try {
   localStorage.setItem(seenKey, '1');
   setPlaying(true);
  } catch {
   return;
  }
 }, []);

 useLayoutEffect(() => {
  if (!playing || !scene.current) return;
  const finish = () => setPlaying(false);
  const motion = matchMedia(reducedMotion);
  const timer = window.setTimeout(finish, 4600);
  const events = ['resize', 'scroll', 'keydown', 'hashchange', 'pagehide'];
  events.forEach(event => window.addEventListener(event, finish));
  motion.addEventListener('change', finish);
  const stop = animateIntro(scene.current, finish);
  return () => {
   stop();
   clearTimeout(timer);
   events.forEach(event => window.removeEventListener(event, finish));
   motion.removeEventListener('change', finish);
  };
 }, [playing]);

 return <>
  <script ref={marker} nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: prepare }}/>
  {playing && <div className="landing-intro">
   <svg ref={scene} aria-hidden="true" width="100%" height="100%">
    <defs>
     <linearGradient id="intro-rim">
      <stop stopColor="var(--mint-line)"/><stop offset=".18" stopColor="var(--mint)"/>
      <stop offset=".55" stopColor="var(--phone-glow)"/><stop offset="1" stopColor="var(--mint-line-strong)"/>
     </linearGradient>
     <radialGradient id="intro-glass" cy=".3" r=".72">
      <stop stopColor="var(--mint-mist)"/><stop offset=".45" stopColor="var(--mint-line)"/><stop offset="1" stopColor="var(--mint)"/>
     </radialGradient>
    </defs>
    <IntroBay/>
    <circle className="intro-dawn" cx="75%" cy="48%" fill="url(#bay-glow)"/>
    {[0, 1].map(i => <path key={i} className="intro-trail" pathLength="1" fill="none" stroke="var(--mint-line)" strokeWidth="3" strokeLinecap="round"/>)}
    {[0, 1, 2].map(i => <g key={i} className="intro-pad">
     <ellipse rx="177" ry="97" fill="url(#bay-glow)"/>
     <path d="M-97 0V19A97 34 0 0 0 97 19V0" fill="url(#intro-rim)" stroke="var(--mint-line)" strokeWidth="1.4"/>
     <ellipse rx="97" ry="34" fill="url(#intro-glass)" stroke="var(--white)" strokeWidth="3"/>
     <ellipse rx="78" ry="26" fill="none" stroke="var(--white)" strokeWidth="1.5"/>
     <ellipse rx="49" ry="15" fill="var(--forest)" opacity=".22"/>
     <ellipse className="intro-ring" rx="97" ry="34" fill="none" stroke="var(--growing-bg)" strokeWidth="2"/>
     <use className="intro-star" href="#bay-star"/>
     {Array.from({length: 13}, (_, j) => <circle key={j} className="intro-spark" r={j % 3 + 1.5} fill="var(--growing-bg)"/>)}
    </g>)}
    <image className="intro-logo" href={document.documentElement.dataset.theme === 'dark' ? '/brand/elo-logo-dark.svg' : '/brand/elo-logo.svg'}/>
    <image className="intro-pip" href="/brand/pip-the-sprout.svg?pose=wave#wave" x="-.5" y="-.935" width="1" height="1"/>
   </svg>
   <button type="button" onClick={() => setPlaying(false)}>Skip intro <span aria-hidden="true">›</span></button>
  </div>}
 </>;
}

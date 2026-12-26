const sequence = (count: number) => Array.from({ length: count }, (_, i) => i);

function Skyline() {
 return <>
  {sequence(52).map(i => {
   const height = 18 + (i * 37 % 83);
   return <g key={i} transform={`translate(${i * 20 - 20} ${360 - height})`}>
    <rect width="26" height={height} fill="var(--ink)" opacity=".48"/>
    <rect width="22" height={height} fill="url(#bay-windows)" opacity=".55"/>
   </g>;
  })}
  <g transform="translate(106 266)" stroke="var(--mint-line)" fill="none" opacity=".8">
   <circle r="69" strokeWidth="2"/><circle r="63"/>
   {sequence(24).map(i => <g key={i} transform={`rotate(${i * 15})`}>
    <path d="M0 0V-64" opacity=".5"/>
    <rect x="-4" y="-71" width="8" height="4" rx="2" fill="var(--growing-bg)" stroke="none"/>
   </g>)}
   <path d="M-26 96 0 0l27 96" strokeWidth="4"/>
  </g>
  <g transform="translate(828 202)" fill="var(--phone-glow)" stroke="var(--mint-line)">
   {[0, 53, 106].map(x => <g key={x} transform={`translate(${x} 0)`}>
    <path d="M0 8H32Q48 100 32 157H-5Q12 56 0 8Z"/>
    <path d="M0 8H27Q41 115 29 157H-5Q12 56 0 8Z" fill="url(#bay-windows)" opacity=".56"/>
   </g>)}
   <path d="M-18-1Q64-13 161-4L154 6 129 10H5Q-12 10-18-1Z"/>
   <path d="M-17-1Q54-12 160-4" stroke="var(--growing-bg)" strokeWidth="3"/>
   <path d="M18-6v-10m4 10v-13m79 13v-12m6 12v-9"/>
  </g>
 </>;
}

export function IntroBay() {
 let seed = 23;
 const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
 return <g className="intro-bay">
  <defs>
   <linearGradient id="bay-sky" gradientUnits="userSpaceOnUse" x1="0" y1="-420" x2="0" y2="365">
    <stop stopColor="var(--black)"/><stop offset=".6" stopColor="var(--ink)"/>
    <stop offset=".89" stopColor="var(--phone-glow)"/><stop offset="1" stopColor="var(--mint-line-strong)"/>
   </linearGradient>
   <linearGradient id="bay-water" gradientUnits="userSpaceOnUse" x1="0" y1="360" x2="0" y2="1300">
    <stop stopColor="var(--forest)"/><stop offset=".09" stopColor="var(--phone-glow)"/>
    <stop offset=".32" stopColor="var(--ink)"/><stop offset="1" stopColor="var(--black)"/>
   </linearGradient>
   <pattern id="bay-windows" width="8" height="10" patternUnits="userSpaceOnUse">
    <path stroke="var(--growing-bg)" strokeWidth="1.5" d="M0 2h2m2 4h2"/><path stroke="var(--mint-line)" d="M0 6h2"/>
   </pattern>
   <radialGradient id="bay-light">
    <stop stopColor="var(--white)"/><stop offset=".12" stopColor="var(--growing-bg)"/><stop offset=".52" stopColor="var(--warn-line-strong)" stopOpacity=".26"/>
    <stop offset="1" stopColor="var(--warn-line-strong)" stopOpacity="0"/>
   </radialGradient>
   <radialGradient id="bay-glow">
    <stop stopColor="var(--mint-line)"/><stop offset="1" stopColor="var(--mint)" stopOpacity="0"/>
   </radialGradient>
   <path id="bay-star" d="M0-14Q1-1 10 0Q1 1 0 14Q-1 1-10 0Q-1-1 0-14" fill="var(--growing-bg)"/>
  </defs>
  <rect x="-900" y="-1500" width="2800" height="1860" fill="url(#bay-sky)"/>
  <ellipse cx="370" cy="66" rx="720" ry="98" transform="rotate(-13 370 66)" fill="url(#bay-glow)" opacity=".23"/>
  {sequence(195).map(i => <circle key={i} cx={random()*1300-150} cy={random()*990-700} r={random()*1.6+.4} fill="var(--white)" opacity={random()*.7+.3}/>)}
  <g transform="translate(705 -205)">
   <circle r="167" fill="url(#bay-glow)" opacity=".52"/>
   <path d="M19-44A51 51 0 1 0 46 31Q-26 32 19-44" fill="var(--growing-bg)"/>
   <use href="#bay-star" x="46" y="-25"/>
  </g>
  <Skyline/>
  <rect x="-900" y="360" width="2800" height="1500" fill="url(#bay-water)"/>
  <path d="M-900 360H1900" stroke="var(--mint-line)" strokeWidth="3"/>
  {sequence(240).map(i => <ellipse key={i} cx={random()*1100-50} cy={364+random()**3*510} rx={random()*18+2} ry={random()+.5}
   fill={i%3 ? 'var(--mint-line)' : 'var(--growing-bg)'} opacity={random()*.42}/>)}
  <g className="intro-leaves">
  {[1,-1].map(side => <g key={side} transform={`translate(${side===1 ? 0 : 1000} 0) scale(${side} 1)`}>
   {sequence(30).map(i => <path key={i} d="M0 0Q-72-98 0-180Q54-109 0 0" fill={i<14 ? 'var(--phone-glow)' : 'var(--ink)'}
    transform={`translate(${random()*185-40} ${520+i*6}) rotate(${random()*95-40}) scale(${random()*.7+.55})`}/>)}
  </g>)}
  </g>
  {sequence(36).map(i => <circle key={i} className="intro-firefly" cx={random()*1000} cy={random()*530+30} r={random()*13+5}
   fill="url(#bay-light)" style={{ animationDelay: `-${random()*3}s` }}/>)}
 </g>;
}

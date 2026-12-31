import Image from 'next/image';

function Skyline() {
 return <g fill="none" stroke="var(--forest)" strokeWidth="1.6" opacity=".32" strokeLinecap="round" strokeLinejoin="round">
  <path d="M42 226h510M93 215v-39h18v39m7 0v-61l27-11v72m7 0v-48h17v48m10 0v-89l17-8v97m8 0v-63h20v63"/>
  <path d="M239 215q8-39 6-110h17q9 68-1 110m23 0q6-47 4-110h17q8 66-1 110m23 0q6-42 4-110h17q9 60-1 110M225 95q81-9 144-3l-5 8-30 5h-91q-10 0-18-10Z"/>
  <path d="M255 105q4 59-6 110m48-110q4 59-6 110m49-110q4 59-6 110m-88-125v-4m9 4v-8m7 8v-5m71 6v-9m5 9v-9m5 9v-9"/>
  <g transform="translate(99 125)">
   <circle r="54"/><circle r="48"/><circle r="4"/>
   {Array.from({length: 12}, (_, i) => <g key={i} transform={`rotate(${i * 30})`}>
    <path d="M0-4v-44" strokeWidth=".9"/><rect x="-5" y="-57" width="10" height="5" rx="2.5" fill="var(--mint-mist)"/>
   </g>)}
   <path d="M-24 99 0 0l26 99"/>
  </g>
  <path d="M165 60h58m-50 0a9 9 0 0 1 11-10 14 14 0 0 1 27 2q8 0 9 8m63-19h26m77 17h18"/>
 </g>;
}

export function CareerPath() {
 return <div className="career-path" aria-hidden="true">
  <svg viewBox="0 0 600 478" fill="none">
   <defs>
    <linearGradient id="trail-edge" x1="0" y1="1" x2="1" y2="0">
     <stop stopColor="var(--mint-line-strong)"/><stop offset=".6" stopColor="var(--forest)"/><stop offset="1" stopColor="var(--mint)"/>
    </linearGradient>
    <path id="trail" d="M128 375c72 56 365 49 356-26-8-66-249-23-249-87 0-43 130-47 232-99"/>
    <pattern id="map-dots" width="28" height="22" patternUnits="userSpaceOnUse">
     <circle cx="2" cy="2" r="1.6" fill="var(--forest)" opacity=".25"/>
    </pattern>
   </defs>
   <Skyline/>
   <ellipse cx="312" cy="332" rx="287" ry="134" fill="url(#map-dots)"/>
   <g strokeLinecap="round">
    <use href="#trail" stroke="var(--forest)" strokeWidth="80" transform="translate(0 17)" opacity=".10"/>
    <use href="#trail" stroke="url(#trail-edge)" strokeWidth="76" transform="translate(0 9)"/>
    <use href="#trail" stroke="var(--mint-line-strong)" strokeWidth="76"/>
    <use href="#trail" stroke="var(--white)" strokeWidth="73"/>
    <use href="#trail" stroke="var(--forest)" strokeWidth="3" strokeDasharray="7 11" opacity=".62"/>
   </g>
   <ellipse cx="128" cy="390" rx="91" ry="43" fill="var(--forest)" opacity=".14"/>
   <path d="M38 367v13a90 41 0 0 0 180 0v-13" fill="url(#trail-edge)"/>
   <ellipse cx="128" cy="367" rx="90" ry="41" fill="var(--ready-bg)" stroke="var(--mint-line-strong)" strokeWidth="2"/>
   <ellipse cx="128" cy="367" rx="71" ry="31" stroke="var(--mint)" strokeWidth="2"/>
   <ellipse cx="128" cy="368" rx="45" ry="15" fill="var(--forest)" opacity=".16"/>
   <g transform="translate(392 391)">
    <circle r="18" fill="var(--forest)"/>
    <path d="m-8 0 5 5 11-12" stroke="var(--white)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"/>
   </g>
   <circle cx="247" cy="276" r="14" fill="var(--mint-line)" stroke="var(--forest)" strokeWidth="3"/>
   <circle cx="247" cy="276" r="5" fill="var(--forest)"/>
   <path d="M402 162v10a66 29 0 0 0 132 0v-10" fill="url(#trail-edge)"/>
   <ellipse cx="468" cy="162" rx="66" ry="29" fill="var(--mint)" stroke="var(--forest)" strokeWidth="1.5"/>
   <ellipse cx="468" cy="162" rx="46" ry="18" fill="var(--mint-mist)"/>
   <path d="M468 160V41" stroke="var(--ink)" strokeWidth="5" strokeLinecap="round"/>
   <path d="M468 49c33-22 63 21 98-1l-9 28 9 24c-35 22-65-21-98 1Z" fill="var(--forest)" stroke="var(--ink)" strokeWidth="2" strokeLinejoin="round"/>
   <path d="m494 72 10 10 18-18" fill="none" stroke="var(--white)" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
  <Image className="access-welcome-pip" src="/brand/pip-the-sprout.svg?pose=wave#wave" width={190} height={190} alt="" unoptimized loading="eager"/>
  <span className="path-role">Data analyst</span>
  <span className="path-task">Practise SQL joins</span>
 </div>;
}

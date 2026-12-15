export function Avatar({ name, photo }: { name: string; photo?: string | null }) {
 if (photo) return <img className="network-avatar" src={photo} alt=""/>;
 const words = name.trim().split(/\s+/);
 const letters = [words[0], ...(words.length > 1 ? [words.at(-1)!] : [])].map(word => Array.from(word)[0]).join('');
 return <span className="network-avatar" aria-hidden="true">{letters.toUpperCase() || '…'}</span>;
}

export function Cover() {
 return <div className="network-cover member-cover" aria-hidden="true">
  <svg viewBox="0 0 320 100" preserveAspectRatio="none" fill="none" stroke="currentColor" strokeWidth=".8">
   {Array.from({ length: 32 }, (_, i) => <path key={i} d={`M-10 ${i * 5 - 35} C120 ${170 - i * 4} 175 ${-95 + i * 4} 340 ${i * 5 - 24}`}/>)}
  </svg>
 </div>;
}

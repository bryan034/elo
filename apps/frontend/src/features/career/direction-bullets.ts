const words=(text:string)=>text.split(/\s+/).filter(Boolean).length;

export function directionBullets(text:string,limit=3):string[]{
 const clauses=text.split(/(?<!\b(?:e\.g|i\.e|etc|vs)\.)(?<=[.!?])\s+(?=[A-Z])/).flatMap(sentence=>sentence.split(/\s*;\s*/)).flatMap(clause=>{
  const at=clause.search(/,\s+and\s+/);
  if(at<0)return [clause];
  const [head,tail]=[clause.slice(0,at),clause.slice(at).replace(/^,\s+and\s+/,'')];
  return words(head)>=3&&words(tail)>=3?[head,tail]:[clause];
 });
 const bullets=clauses.map(clause=>clause.trim().replace(/[.;,]+$/,'')).filter(Boolean).map(clause=>clause[0].toUpperCase()+clause.slice(1));
 return bullets.length?bullets.slice(0,limit):[text.trim()].filter(Boolean);
}

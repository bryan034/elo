import { LEGAL_UPDATED, LEGAL_VERSIONS, legalDocuments, type LegalBlock, type LegalDocumentId } from './documents';

function rich(text: string) {
 return text.split('**').map((part, index) => index % 2 ? <strong key={index}>{part}</strong> : part);
}

function Block({ block }: { block: LegalBlock }) {
 if (typeof block === 'string') return <p>{rich(block)}</p>;
 if ('list' in block) {
  const List = block.ordered ? 'ol' : 'ul';
  return <List>{block.list.map(item => <li key={item}>{rich(item)}</li>)}</List>;
 }
 return <div className="legal-table"><table>
  <thead><tr>{block.table.head.map(cell => <th key={cell} scope="col">{cell}</th>)}</tr></thead>
  <tbody>{block.table.rows.map(row => <tr key={row[0]}>{row.map((cell, index) => <td key={index}>{rich(cell)}</td>)}</tr>)}</tbody>
 </table></div>;
}

export function LegalVersionLine({ doc }: { doc: LegalDocumentId }) {
 return <p className="legal-version">Version {LEGAL_VERSIONS[`${doc}_version`]} · Last updated {LEGAL_UPDATED}</p>;
}

export function LegalDocument({ doc, heading: Heading }: { doc: LegalDocumentId; heading: 'h2' | 'h3' }) {
 const { intro, sections } = legalDocuments[doc];
 return <div className="legal-doc">
  {intro.map((block, index) => <Block key={index} block={block}/>)}
  {sections.map(section => <section key={section.heading}>
   <Heading>{section.heading}</Heading>
   {section.blocks.map((block, index) => <Block key={index} block={block}/>)}
  </section>)}
 </div>;
}

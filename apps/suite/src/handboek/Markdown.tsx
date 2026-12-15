// Een kleine weergave van precies de markdown die het handboek gebruikt: koppen,
// alinea's, lijsten, tabellen en **vet**. Geen bibliotheek: de inhoud is van ons,
// en zo komt er geen HTML uit de tekst op de pagina (alles gaat als tekst door React).
import type { ReactNode } from 'react';
import { anker } from './inhoud';

function inline(t: string): ReactNode[] {
  return t.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((s, i) =>
    s.startsWith('**') && s.endsWith('**') ? <strong key={i}>{s.slice(2, -2)}</strong> : s);
}

const cellen = (r: string) => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());

export function Markdown({ tekst, voorvoegsel }: { tekst: string; voorvoegsel: string }) {
  const regels = tekst.split('\n');
  const uit: ReactNode[] = [];
  let i = 0;
  while (i < regels.length) {
    const r = regels[i];
    if (!r.trim()) { i++; continue; }
    const kop = r.match(/^(#{1,3}) (.+)$/);
    if (kop) {
      const n = kop[1].length, id = n === 1 ? voorvoegsel : `${voorvoegsel}-${anker(kop[2])}`;
      const H = (n === 1 ? 'h2' : n === 2 ? 'h3' : 'h4') as 'h2' | 'h3' | 'h4';
      uit.push(<H key={i} id={id}>{inline(kop[2])}</H>);
      i++; continue;
    }
    if (r.startsWith('|')) {
      const blok: string[] = [];
      while (i < regels.length && regels[i].startsWith('|')) blok.push(regels[i++]);
      const [hoofd, , ...rijen] = blok;
      uit.push(
        <div key={i} className="hb-tabel"><table>
          <thead><tr>{cellen(hoofd).map((c, j) => <th key={j}>{inline(c)}</th>)}</tr></thead>
          <tbody>{rijen.map((rij, k) => <tr key={k}>{cellen(rij).map((c, j) => <td key={j}>{inline(c)}</td>)}</tr>)}</tbody>
        </table></div>);
      continue;
    }
    if (/^(- |\d+\. )/.test(r)) {
      const genummerd = /^\d+\. /.test(r), items: string[] = [];
      while (i < regels.length && /^(- |\d+\. )/.test(regels[i])) items.push(regels[i++].replace(/^(- |\d+\. )/, ''));
      const L = genummerd ? 'ol' : 'ul';
      uit.push(<L key={i}>{items.map((t, j) => <li key={j}>{inline(t)}</li>)}</L>);
      continue;
    }
    const alinea: string[] = [];
    while (i < regels.length && regels[i].trim() && !/^(#|\||- |\d+\. )/.test(regels[i])) alinea.push(regels[i++]);
    uit.push(<p key={i}>{inline(alinea.join(' '))}</p>);
  }
  return <>{uit}</>;
}

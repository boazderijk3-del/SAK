// Welke programma's er voor gebruikers ZIJN (Boaz, 24-12-2026, beslissingen.md #39).
//
// Wie met SAK werkt, ziet alleen SAK: één merk, geen Phylax of Ophanim ernaast.
// De programmakeuze is niet weg. Zet een programma hier op `beschikbaar: true`
// zodra het af is, dan krijgt wie er een rol in heeft vanzelf weer de keuze
// tussen programma's en de suitenaam in de kop. Een programma dat nog niet
// bestaat tonen is ruis; een link ernaar (/phylax) liep op niets uit.
import type { Gebruiker } from './sessie/sessie';
import type { Programma } from './seed';

export const BESCHIKBAAR: Record<Programma, boolean> = { phylax: false, sak: true, ophanim: false };

/** ALLEEN TIJDENS ONTWIKKELEN: `localStorage['tweak-programmas'] = 'phylax,sak'`
 *  zet de programmakeuze aan, zodat S4/S5 te toetsen blijven. In de productiebouw
 *  valt deze tak weg (`import.meta.env.DEV` is dan false). */
function beschikbaar(p: Programma): boolean {
  if (import.meta.env.DEV) {
    const t = typeof localStorage !== 'undefined' ? localStorage.getItem('tweak-programmas') : null;
    if (t) return t.split(',').includes(p);
  }
  return BESCHIKBAAR[p];
}

/** De programma's die deze gebruiker echt kan openen: beschikbaar én een rol. */
export function eigenProgrammas(g: Gebruiker | null | undefined): Programma[] {
  if (!g) return [];
  return (['phylax', 'sak', 'ophanim'] as Programma[]).filter(p => beschikbaar(p) && !!g.rollen[p]);
}

/** De suite (programmakeuze, "Phylax · SAK · Ophanim") pas bij twee of meer programma's. */
export function suiteZichtbaar(g: Gebruiker | null | undefined): boolean {
  return eigenProgrammas(g).length > 1;
}

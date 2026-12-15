// Het handboek (Boaz, 15-12-2026): één bron in markdown, naast de code, zodat elke
// PR die een scherm verandert ook de tekst kan bijwerken. De app toont het op
// /sak/handboek; printen of "bewaar als PDF" maakt er een document van.
import algemeen from './algemeen.md?raw';
import beveiliger from './beveiliger.md?raw';
import dagkracht from './dagkracht.md?raw';

export type Hoofdstuk = { id: string; titel: string; voor: string; tekst: string };

const titel = (md: string) => md.match(/^# (.+)$/m)?.[1] ?? '';

/** Op volgorde van lezen. `voor` staat in de inhoudsopgave: voor wie het is. */
export const HOOFDSTUKKEN: Hoofdstuk[] = [
  { id: 'algemeen', voor: 'Iedereen', tekst: algemeen },
  { id: 'telefoon', voor: 'Beveiliging, EHBO en andere werkplekken op de telefoon', tekst: beveiliger },
  { id: 'dagkracht', voor: 'Dagkrachten met een QR-code of dienstcode', tekst: dagkracht },
].map(h => ({ ...h, titel: titel(h.tekst) }));

/** Een anker uit een kop: "Als het misgaat" → "als-het-misgaat". */
export const anker = (t: string) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Voorbeelddata uit het prototype (docs/handoff/suite/prototype/Suite Start.dc.html).
// Het pakket zegt: "Voorbeelddata is verzonnen. Gebruik die als seed- en testdata."
// Zodra de API er is komt dit daarvandaan; de vorm blijft gelijk.

export type Opdrachtgever = { id: string; naam: string };
export type Programma = 'phylax' | 'sak' | 'ophanim';

export const OPDRACHTGEVERS: Opdrachtgever[] = [
  { id: 'all', naam: 'Alle opdrachtgevers' },
  { id: 'K-ODY', naam: 'S.V. Odysseus' },
  { id: 'K-MOJO', naam: 'Mojo Concerts' },
];

export const SAK_TEGELS = [
  { naam: 'Meldkamer', onder: 'Meldingen, incidenten, register', pad: '/sak/meldkamer' },
  // Was 'Kaart' (/sak/kaart): die route bestaat niet, de tegel stuurde terug naar "/".
  { naam: 'Dashboard', onder: 'Tellers en bezetting', pad: '/sak/dashboard' },
  { naam: 'Beheer', onder: 'Rollen, inventaris, plattegronden', pad: '/sak/beheer' },
  { naam: 'Mobiel', onder: 'App voor beveiligers', pad: '/sak/mobiel' },
];

const PROGRAMMANAAM: Record<Programma, string> = { phylax: 'Phylax', sak: 'SAK', ophanim: 'Ophanim' };

/** De rijen van het accountscherm, uit de INGELOGDE gebruiker. Eerst stond hier
 *  vaste voorbeeldtekst ("M. de Vries", "Phylax: onderzoeker"), ook als er
 *  iemand anders met andere rollen was ingelogd. */
export const ACCOUNT_RIJEN = (g: { naam: string; email: string; rollen: Partial<Record<Programma, string>>;
                                   wachtwoordGewijzigd?: string | null }) => [
  { k: 'Naam', v: g.naam, a: '' },
  { k: 'E-mailadres', v: g.email, a: '' },
  { k: 'Wachtwoord', a: 'Wijzigen',
    v: g.wachtwoordGewijzigd
      ? `Laatst gewijzigd ${new Date(g.wachtwoordGewijzigd).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' }).replace('.', '')}`
      : 'Laatst gewijzigd 14 aug 2026' },
  { k: 'Tweestapsverificatie', v: 'Aan · authenticator-app', a: 'Beheren' },
  { k: 'Toegang', a: '',
    v: (Object.keys(PROGRAMMANAAM) as Programma[]).filter(p => g.rollen[p])
         .map(p => `${PROGRAMMANAAM[p]}: ${g.rollen[p]}`).join(' · ') || 'Geen programma' },
];

export const SESSIES = [
  { apparaat: 'Chrome op macOS', meta: 'deze sessie · Utrecht · nu', actie: 'Huidig', huidig: true },
  { apparaat: 'SAK Mobiel op iPhone', meta: 'Rotterdam · 2 uur geleden', actie: 'Afmelden', huidig: false },
];

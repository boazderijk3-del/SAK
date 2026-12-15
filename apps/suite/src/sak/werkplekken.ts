// Werkplekken naast beveiliging (Boaz, 13-12-2026). De rechten en welke rol
// bij welke werkplek hoort staan op de server (services/api/sak_api/werkplekken.py);
// de API geeft per persoon de werkplek mee. Hier alleen de namen, voor op het scherm.
export type Werkplek = 'beveiliging' | 'zorg' | 'schoonmaak' | 'sitecrew' | 'licht-geluid' | 'stroom' | 'kassa' | 'extern';
export const WERKPLEKNAAM: Record<Werkplek, string> = {
  beveiliging: 'Beveiliging', zorg: 'Zorg', schoonmaak: 'Schoonmaak', sitecrew: 'Site crew',
  'licht-geluid': 'Licht en geluid', stroom: 'Stroom', kassa: 'Kassa', extern: 'Extern',
};
export const WERKPLEKKEN = Object.keys(WERKPLEKNAAM) as Werkplek[];
/** Teams naast beveiliging en zorg: zij krijgen een eigen snelkeuze bij uitzetten. */
export const OVERIGE = WERKPLEKKEN.filter(w => w !== 'beveiliging' && w !== 'zorg');
/** Wat een plek op de telefoon mag. De server dwingt het af; de app verbergt wat niet mag. */
export type Rechten = { deur: boolean; gevonden: boolean; gevonden_toevoegen: boolean; onveilig?: boolean; iedereen: boolean; alarmen?: boolean };

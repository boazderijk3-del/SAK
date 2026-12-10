// Incidenten, personen, verhalen, uitvraag en gevonden voorwerpen
// (Boaz, 08-12-2026). Ophalen apart van tonen, zoals api.ts.
import { ApiFout } from './api';

export type Rol = 'dader' | 'slachtoffer' | 'getuige' | 'zorgvrager' | 'melder' | 'betrokkene';
export const ROLNAAM: Record<Rol, string> = {
  dader: 'Dader / verdachte', slachtoffer: 'Slachtoffer', getuige: 'Getuige',
  zorgvrager: 'Zorgvrager', melder: 'Melder', betrokkene: 'Betrokkene',
};
export const ROLLEN = Object.keys(ROLNAAM) as Rol[];

export type Ontologie = {
  hoofd: { naam: string; uitleg: string; voorlopig?: boolean;
    sub: { naam: string; groep: string; uitleg: string; medisch?: boolean; redenen: [string, string][] }[] }[];
};
export type FotoMeta = { tijd: string; door: string; incident: string | null; project: string | null; sha256: string };
export type SanctieSoort = 'Boete' | 'Ontzegging' | 'Ontzegging en boete' | 'Royement';
export type Sanctie = {
  id: string; soort: SanctieSoort; van: string; tot: string | null; bedrag: number | null; doorgegevenAan: string;
  reden: string; tijd: string; door: string | null; betaald: { tijd: string; door: string } | null;
  ingetrokken: { tijd: string; door: string; reden: string } | null; persoonId: string; incidentId: string | null;
  projectId: string | null; toestand: 'Actief' | 'Gaat in' | 'Boete open' | 'Afgelopen' | 'Ingetrokken';
  naam?: string; vereniging?: string; lidnummer?: string; incident?: string | null;
};
export type Persoon = {
  id: string; naam: string; voornaam: string; achternaam: string; geboortedatum: string | null;
  vereniging: string; lidnummer: string; signalement: string; foto: string | null; fotoMeta: FotoMeta | null;
  gemarkeerd: { door: string; tijd: string; reden: string } | null; geanonimiseerd: string | null;
  incidenten?: number; dossier?: boolean; rollen?: Rol[]; sancties?: Sanctie[];
};
export type Verhaal = {
  id: string; persoonId: string | null; rol: Rol | null; tekst: string; fotoIds: string[];
  aanvullingOp: string | null; tijd: string; door: string | null; geanonimiseerd: string | null;
};
export type Uitvraag = {
  id: string; tijd: string; aan: string; aanId: string; door: string; vraag: string;
  incidentId: string | null; meldingId: string | null; over: string;
  antwoord: { tijd: string; gezien: string; gedaan: string; afhandeling: string; fotoIds: string[] } | null;
};
export type IncidentRij = {
  id: string; nummer: string; tijd: string; titel: string; hoofd: string; sub: string; reden: string;
  status: 'Lopend' | 'Afgesloten'; medisch: boolean; projectId: string; geanonimiseerd: string | null;
  personen?: number; openUitvragen?: number;
};
export type Rapport = Partial<{
  opsteller: string; aanleiding: string; maatregelen: string; afloop: string; nazorg: string; overig: string;
  politie: boolean; politieReg: string; politieEenheid: string; ambulance: boolean; vervoerd: boolean;
  ziekenhuis: string; camerabeelden: boolean; geweld: boolean; geweldToelichting: string;
}>;
export type Incident = IncidentRij & {
  zicht: 'volledig' | 'teamleider' | 'ehbo'; toedracht: string; rapport: Rapport; rapportNodig: string[]; fotoIds: string[];
  meldingen: { id: string; nummer: string; tijd: string; type: string; prioriteit: string; locatie: string; status: string }[];
  personen: (Persoon & { rollen: Rol[] })[]; verhalen: Verhaal[]; uitvragen: Uitvraag[];
  log: { tijd: string; actie: string; door: string | null; details: Record<string, unknown> }[];
  project?: { naam: string; opdrachtgever: string; beveiliging: string | null };
  geexporteerd?: { door: string; tijd: string };
};
export type Voorwerp = {
  id: string; nummer: string; tijd: string; soort: string; omschrijving: string; vindplaats: string;
  fotoIds: string[]; door: string | null; projectId: string;
  opgehaald: { tijd: string; door: string; naam: string; notitie: string; telefoon?: string; legitimatie?: string; bewijs?: string } | null;
};

async function vraag<T>(pad: string, init?: RequestInit): Promise<T> {
  let r: Response;
  try {
    r = await fetch(pad, { credentials: 'same-origin', ...init, headers: { 'Content-Type': 'application/json' } });
  } catch {
    throw new ApiFout(0, 'Geen verbinding met de server.');
  }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new ApiFout(r.status, d?.detail?.fout ?? `Fout ${r.status}`);
  return d as T;
}
const zend = (methode: string, body?: unknown): RequestInit => ({ method: methode, body: body === undefined ? undefined : JSON.stringify(body) });
const I = (id: string) => `/api/sak/incidenten/${id}`;

export const inc = {
  ontologie: () => vraag<Ontologie>('/api/sak/ontologie'),
  lijst: (project: string) => vraag<{ incidenten: IncidentRij[] }>(`/api/sak/incidenten?project=${project}`).then(d => d.incidenten),
  detail: (id: string) => vraag<Incident>(I(id)),
  nieuw: (b: { id: string; melding?: string; project?: string; titel: string; hoofd?: string; sub?: string; reden?: string; toedracht?: string }) =>
    vraag<Incident>('/api/sak/incidenten', zend('POST', b)),
  wijzig: (id: string, b: Partial<{ titel: string; hoofd: string; sub: string; reden: string; toedracht: string; status: string; rapport: Rapport }>) =>
    vraag<Incident>(I(id), zend('PATCH', b)),
  koppel: (id: string, melding: string) => vraag<Incident>(`${I(id)}/meldingen`, zend('POST', { melding })),
  persoonErbij: (id: string, b: { persoon?: string; nieuw?: Partial<Persoon>; rollen: Rol[] }) =>
    vraag<Incident>(`${I(id)}/personen`, zend('POST', b)),
  rollen: (id: string, persoon: string, rollen: Rol[]) => vraag<Incident>(`${I(id)}/personen/${persoon}`, zend('PUT', { rollen })),
  ontkoppel: (id: string, persoon: string) => vraag<Incident>(`${I(id)}/personen/${persoon}`, zend('DELETE')),
  verhaal: (id: string, b: { id: string; persoon: string | null; rol: Rol | null; tekst: string; fotos: string[]; aanvullingOp?: string | null }) =>
    vraag<Incident>(`${I(id)}/verhalen`, zend('POST', b)),
  fotos: (id: string, fotos: string[]) => vraag<Incident>(`${I(id)}/fotos`, zend('POST', { fotos })),
  export: (id: string) => vraag<Incident>(`${I(id)}/export`, zend('POST')),
  personen: (q: string) => vraag<{ personen: Persoon[] }>(`/api/sak/personen?q=${encodeURIComponent(q)}`).then(d => d.personen),
  dossier: (id: string) => vraag<Persoon & { incidentenLijst: (IncidentRij & { rollen: Rol[] })[] }>(`/api/sak/personen/${id}`),
  persoonWijzig: (id: string, b: Partial<Persoon>) => vraag<Persoon>(`/api/sak/personen/${id}`, zend('PATCH', b)),
  persoonFoto: (id: string, foto: string, incident: string) =>
    vraag<{ foto: string; fotoMeta: FotoMeta }>(`/api/sak/personen/${id}/foto`, zend('POST', { foto, incident })),
  markeren: (id: string, gemarkeerd: boolean, reden: string) =>
    vraag<Persoon & { incidentenLijst: (IncidentRij & { rollen: Rol[] })[] }>(`/api/sak/personen/${id}/markeren`, zend('POST', { gemarkeerd, reden })),
  uitvragen: (b: { incident?: string; melding?: string }) =>
    vraag<{ uitvragen: Uitvraag[] }>(`/api/sak/uitvragen?${new URLSearchParams(b as Record<string, string>)}`).then(d => d.uitvragen),
  uitvraag: (b: { incident?: string; melding?: string; aan: string[]; vraag: string }) =>
    vraag<{ uitvragen: Uitvraag[] }>('/api/sak/uitvragen', zend('POST', b)).then(d => d.uitvragen),
};

export const sancties = {
  register: (project: string, stand: 'actief' | 'alle') =>
    vraag<{ sancties: Sanctie[] }>(`/api/sak/sancties?project=${project}&stand=${stand}`).then(d => d.sancties),
  opleggen: (persoon: string, b: { id: string; soort: SanctieSoort; van?: string; tot?: string; dagen?: number; bedrag?: number; doorgegevenAan?: string; reden: string; incident?: string; project?: string }) =>
    vraag<{ sancties: Sanctie[] }>(`/api/sak/personen/${persoon}/sancties`, zend('POST', b)).then(d => d.sancties),
  intrekken: (id: string, reden: string) => vraag<{ sancties: Sanctie[] }>(`/api/sak/sancties/${id}/intrekken`, zend('POST', { reden })).then(d => d.sancties),
  betaald: (id: string) => vraag<{ sancties: Sanctie[] }>(`/api/sak/sancties/${id}/betaald`, zend('POST')).then(d => d.sancties),
};
export type DeurPersoon = { id: string; naam: string; vereniging: string; lidnummer: string; foto: string | null; nietBinnen: boolean; sancties: { soort: string; tot: string | null }[] };

export const gevonden = {
  lijst: (project: string, q: string, stand: 'open' | 'opgehaald' | 'alle') =>
    vraag<{ gevonden: Voorwerp[]; soorten: string[]; aantal: { open: number; opgehaald: number } }>(
      `/api/sak/gevonden?${new URLSearchParams({ project, q, stand })}`),
  nieuw: (b: { id: string; project: string; soort: string; omschrijving: string; vindplaats: string; fotos: string[] }) =>
    vraag<Voorwerp>('/api/sak/gevonden', zend('POST', b)),
  opgehaald: (id: string, b: { naam: string; notitie: string; telefoon: string; legitimatie: string; bewijs: string }) =>
    vraag<Voorwerp>(`/api/sak/gevonden/${id}/opgehaald`, zend('POST', b)),
};

export const mobielInc = {
  lijst: () => vraag<{ incidenten: IncidentRij[] }>('/api/mobiel/incidenten').then(d => d.incidenten),
  detail: (id: string) => vraag<Incident>(`/api/mobiel/incidenten/${id}`),
  verhaal: (id: string, b: { id: string; persoon: string | null; rol: Rol | null; tekst: string; fotos: string[] }) =>
    vraag<Incident>(`/api/mobiel/incidenten/${id}/verhalen`, zend('POST', b)),
  uitvraag: (b: { incident?: string; melding?: string; aan: string[]; vraag: string }) =>
    vraag<{ uitvragen: Uitvraag[] }>('/api/mobiel/uitvragen', zend('POST', b)).then(d => d.uitvragen),
  mijnUitvragen: () => vraag<{ uitvragen: Uitvraag[] }>('/api/mobiel/uitvragen').then(d => d.uitvragen),
  antwoord: (id: string, b: { gezien: string; gedaan: string; afhandeling: string; fotos: string[] }) =>
    vraag<{ uitvragen: Uitvraag[] }>(`/api/mobiel/uitvragen/${id}`, zend('POST', b)),
  deur: (q: string) => vraag<{ personen: DeurPersoon[]; vandaag: string }>(`/api/mobiel/deur?q=${encodeURIComponent(q)}`),
  gevonden: (b: { id: string; soort: string; omschrijving: string; vindplaats: string; fotos: string[] }) =>
    vraag<Voorwerp>('/api/mobiel/gevonden', zend('POST', b)),
};

/** Audit 12: het onveranderde origineel eerst naar de server (eigen sha256, EXIF-opnametijd).
 *  Lukt dat niet (geen bereik, te groot), dan null: de foto gaat dan zonder, en de herkomst zegt dat. */
async function bewaarOrigineel(bestand: File): Promise<string | null> {
  try {
    const r = await fetch('/api/media/origineel', {
      method: 'POST', credentials: 'same-origin', body: bestand,
      headers: { 'content-type': 'application/octet-stream', ...(bestand.lastModified ? { 'x-bestandstijd': new Date(bestand.lastModified).toISOString() } : {}) },
    });
    return r.ok ? ((await r.json()) as { id: string }).id : null;
  } catch {
    return null;
  }
}

/** Een foto van het toestel, verkleind tot hoogstens 1600 px als jpeg (onder de 3 MB van de server).
 *  Met origineel: true wordt ook het origineel bewaard, en draagt de data-URL zijn id
 *  (data:image/jpeg;origineel=<id>;base64,…). */
export async function fotoNaarData(bestand: File, max = 1600, opties: { origineel?: boolean } = {}): Promise<string> {
  const orig = opties.origineel ? bewaarOrigineel(bestand) : Promise.resolve(null);
  const kopie = await verklein(bestand, max);
  const id = await orig;
  return id ? kopie.replace(/^data:image\/jpeg;/, `data:image/jpeg;origineel=${id};`) : kopie;
}

async function verklein(bestand: File, max: number): Promise<string> {
  const url = URL.createObjectURL(bestand);
  try {
    const img = await new Promise<HTMLImageElement>((ok, mis) => {
      const i = new Image(); i.onload = () => ok(i); i.onerror = () => mis(new Error('Deze foto kon niet worden gelezen.')); i.src = url;
    });
    const f = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * f); c.height = Math.round(img.naturalHeight * f);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const LOGTEKST: Record<string, string> = {
  aangemaakt: 'Incident aangemaakt', gewijzigd: 'Gewijzigd', rapport: 'Incidentrapport bijgewerkt',
  'melding.gekoppeld': 'Melding gekoppeld', 'persoon.toegevoegd': 'Persoon toegevoegd', 'persoon.rollen': 'Rollen aangepast',
  'persoon.ontkoppeld': 'Persoon ontkoppeld', 'persoon.gewijzigd': 'Personalia aangepast', 'persoon.foto': 'Foto van persoon',
  verhaal: 'Verhaal', fotos: "Foto's toegevoegd", uitvraag: 'Verslag gevraagd', 'uitvraag.antwoord': 'Verslag ontvangen',
  ingezien: 'Ingezien', export: 'Rapport geëxporteerd', 'dossier.gemarkeerd': 'Dossier gemarkeerd',
  'dossier.markering_eraf': 'Markering eraf', geanonimiseerd: 'Geanonimiseerd',
  sanctie: 'Sanctie opgelegd', 'sanctie.ingetrokken': 'Sanctie ingetrokken',
};

// Gegevenslaag van SAK Mobiel (personeel). Ziet nooit contactgegevens van een melder.
import type { Rechten, Werkplek } from './werkplekken';
import type { Bericht, Opdracht, OpdrachtStatus } from './api';
import { ApiFout } from './api';

export type MobielOpdracht = Opdracht & {
  melding: { nummer: string; type: string; prioriteit: string; locatie: string; tekst: string };
  /** Uitgezet door de centralist: dan kan de teamleider hem niet herverdelen. */
  vanCentralist: boolean;
};
export type Teamlid = { id: string; naam: string; rol: string; post: string; groep: string | null; status: string; opdracht: string | null };
export type MijnStand = {
  opdrachten: MobielOpdracht[]; nietBevestigd: MobielOpdracht[]; team: Teamlid[] | null;
  /** Alleen voor een teamleider: wat zijn team doet, en wat het laatste half uur is afgerond. */
  teamOpdrachten: MobielOpdracht[] | null; serverTijd: string;
};
export type Ik = { id: string; naam: string; plekken: {
  projectId: string; project: string; rol: string | null; post: string; groep: string | null; teamleider: string | null;
  /** Roepnaam voor de portofoon (roepnamen.py). Ontbreekt bij een bewaarde stand van vóór 15-12-2026. */
  roepnaam?: string | null;
  /** Werkplek en wat die mag (werkplekken.py). Ontbreekt bij een bewaarde stand van vóór 13-12-2026. */
  werkplek?: Werkplek | null; rechten?: Rechten;
  /** De publieke meldpagina van dit evenement, om aan gasten te laten zien. */
  meldpagina?: string | null;
  /** Meer dan de app (veld.py): de meldkamer zijn, in-/uitchecken en spullen, Beheer. */
  meldkamer?: boolean; service?: boolean; beheer?: boolean;
}[] };
/** Afgehandelde meldingen voor de teamleider (teamleider.py): zonder melder of contact. */
export type Afgehandeld = {
  id: string; nummer: string; tijd: string; type: string; prioriteit: 'P1' | 'P2' | 'P3'; categorie: string | null;
  locatie: string; tekst: string; status: 'Opgelost' | 'Afgewezen';
  afgehandeld: { door: string | null; tijd: string | null; notitie: string }; afloop: string | null;
  opdrachten: { titel: string; status: string; wie: string[] }[]; mijnTeam: boolean;
  notities: { tijd: string; door: string | null; tekst: string; via: string }[];
};
export type Toestemming = 'aan' | 'uit' | 'geweigerd' | 'onbekend';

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

export type MijnDing = { id: string; soort: string; code: string; staat: string; sinds: string };

export type Knop = 'rood' | 'oranje' | 'groen' | 'sanitair' | 'ehbo';
export type Hulpvraag = {
  id: string; nummer: string; knop: Knop; tijd: string; tekst: string; locatie: string;
  status: 'Nieuw' | 'In behandeling' | 'Opgelost' | 'Afgewezen';
  /** Wie in de meldkamer hem oppakte. */
  opgepakt: string | null;
  /** Alleen sanitair: het laatste antwoord van de centralist. */
  akkoord: { akkoord: boolean; naam: string; tijd: string; tekst: string } | null;
  zelfSluiten: boolean;
};

/** Open onveilige situaties voor het personeel (onveilig.py): geen melder, geen contact. */
export type OnveiligeSituatie = { id: string; nummer: string; tijd: string; locatie: string; omschrijving: string; fotos: string[] };

export const mobiel = {
  onveilig: () => vraag<{ situaties: OnveiligeSituatie[] }>('/api/mobiel/onveilig'),
  hulp: () => vraag<{ hulp: Hulpvraag[] }>('/api/mobiel/hulp').then(d => d.hulp),
  vraagHulp: (h: { id: string; knop: Knop; reden: string | null; tekst: string }) =>
    vraag<{ hulp: Hulpvraag[] }>('/api/mobiel/hulp', { method: 'POST', body: JSON.stringify(h) }).then(d => d.hulp),
  sluitHulp: (id: string) => vraag<{ hulp: Hulpvraag[] }>(`/api/mobiel/hulp/${id}/sluiten`, { method: 'POST' }).then(d => d.hulp),
  berichten: () => vraag<{ berichten: Bericht[] }>('/api/mobiel/berichten').then(d => d.berichten),
  stuur: (id: string, tekst: string, antwoordOp: string | null = null, media: string[] = []) =>
    vraag<{ berichten: Bericht[] }>('/api/mobiel/berichten', { method: 'POST', body: JSON.stringify({ id, tekst, antwoordOp, media }) }).then(d => d.berichten),
  materiaal: () => vraag<{ materiaal: MijnDing[] }>('/api/mobiel/materiaal'),
  kapot: (id: string, omschrijving: string, opdrachtId: string | null) =>
    vraag<{ materiaal: MijnDing[] }>(`/api/mobiel/materiaal/${id}/kapot`, { method: 'POST', body: JSON.stringify({ omschrijving, opdrachtId }) }),
  ik: () => vraag<Ik>('/api/mobiel/ik'),
  afgehandeld: () => vraag<{ meldingen: Afgehandeld[] }>('/api/mobiel/afgehandeld').then(d => d.meldingen),
  notitie: (id: string, tekst: string) =>
    vraag<{ meldingen: Afgehandeld[] }>(`/api/mobiel/meldingen/${id}/notities`, { method: 'POST', body: JSON.stringify({ tekst }) }).then(d => d.meldingen),
  standaardtaken: () => vraag<{ taken: { id: string; titel: string; locatie: string }[] }>('/api/mobiel/standaardtaken').then(d => d.taken),
  toestel: (s: { locatie: Toestemming; meldingen: Toestemming }) =>
    vraag<{ ok: boolean }>('/api/mobiel/toestel', { method: 'POST', body: JSON.stringify(s) }),
  stand: () => vraag<MijnStand>('/api/mobiel/opdrachten'),
  status: (id: string, status: OpdrachtStatus) =>
    vraag<MijnStand>(`/api/mobiel/opdrachten/${id}/status`, { method: 'POST', body: JSON.stringify({ status }) }),
  bevestigd: (id: string) => vraag<MijnStand>(`/api/mobiel/opdrachten/${id}/bevestigd`, { method: 'POST' }),
  overnemen: (id: string) => vraag<MijnStand>(`/api/mobiel/opdrachten/${id}/overnemen`, { method: 'POST' }),
  taak: (t: { id: string; meldingId: string; titel: string; locatie: string; toegewezen: string[]; standaardtaakId?: string | null }) =>
    vraag<MijnStand>('/api/mobiel/taken', { method: 'POST', body: JSON.stringify(t) }),
  herverdelen: (id: string, toegewezen: string[]) =>
    vraag<MijnStand>(`/api/mobiel/opdrachten/${id}/herverdelen`, { method: 'POST', body: JSON.stringify({ toegewezen }) }),
  terugzetverzoek: (id: string, status: OpdrachtStatus, reden: string) =>
    vraag<MijnStand>(`/api/mobiel/opdrachten/${id}/terugzetverzoek`, { method: 'POST', body: JSON.stringify({ status, reden }) }),
};

// Gegevenslaag van de meldkamer. Ophalen en tonen zijn gescheiden
// (architectuur.md §1): schermen roepen deze functies aan, en weten niet hoe.
import { useEffect, useRef, useState } from 'react';

export type Melding = {
  id: string; nummer: string; tijd: string; voorvalTijd: string;
  bron: 'publiek' | 'medewerker'; soort: string; plaats: 'club' | 'onderweg' | null;
  geo: { lat: number; lng: number } | null;
  type: string; prioriteit: 'P1' | 'P2' | 'P3'; locatie: string; tekst: string;
  status: 'Nieuw' | 'In behandeling' | 'Opgelost' | 'Afgewezen';
  projectId: string; fotos: number; door: string | null; melder: string | null;
  inBehandeling: { naam: string; tijd: string } | null;
  opgelost: { naam: string; tijd: string; notitie: string } | null;
  afgewezen: { naam: string; tijd: string } | null;
};
export type MeldingDetail = Melding & {
  contact: { anon: true } | { anon: false; naam: string; telefoon: string };
  fotoIds: string[];
  logboek: { tijd: string; actie: string; door: string | null; details: Record<string, unknown> }[];
  opdrachten: Opdracht[];
  serverTijd: string;
};
export type OpdrachtStatus = 'Uitgezet' | 'Ontvangen' | 'Onderweg' | 'Ter plaatse' | 'Afgerond';
export type Opdracht = {
  id: string; meldingId: string; projectId: string; titel: string; status: OpdrachtStatus;
  tijden: Partial<Record<OpdrachtStatus, string>>;
  toegewezen: { id: string; naam: string }[];
  ontvangen: { naam: string; tijd: string; via: string } | null;
  uitgezetDoor: string; uitgezetOp: string; termijnS: number;
  doorgezetOp: string | null; doorgezetNaar: { id: string; naam: string } | null;
};
export type Categorie = { sleutel: string; naam: string; icoon: string; type: string; prioriteit: string };
export type Telling = { tijd: string; in: number; uit: number; binnen: number; door: string | null };
export type Dashboard = {
  project: { id: string; naam: string; opdrachtgever: string; info: Record<string, string> };
  telling: Telling | null;
  laatste: (Melding & { categorie: string | null })[];
  statistiek: {
    vanaf: string; standaardUren: number | null; binnengekomen: number; opgelost: number; afgewezen: number; open: number;
    afgehandeldBinnenGrens: number; grensS: number; mediaanAfhandelS: number | null;
    perCategorie: { sleutel: string; naam: string; icoon: string; aantal: number }[]; overig: number;
  };
  categorieen: Categorie[]; plekken: string[]; serverTijd: string;
};
export type Personeelslid = { id: string; naam: string; rol: string; post: string; status: string; opdracht: string | null };
export type Opdrachtgever = { id: string; naam: string; projecten: { id: string; naam: string; pad: string }[] };

export class ApiFout extends Error {
  status: number;
  constructor(status: number, bericht: string) { super(bericht); this.status = status; }
}

async function vraag<T>(pad: string, init?: RequestInit): Promise<T> {
  let r: Response;
  try {
    r = await fetch(pad, { credentials: 'same-origin', ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  } catch {
    throw new ApiFout(0, 'Geen verbinding met de server.');
  }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new ApiFout(r.status, d?.detail?.fout ?? `Fout ${r.status}`);
  return d as T;
}

export const api = {
  projecten: () => vraag<{ opdrachtgevers: Opdrachtgever[] }>('/api/sak/projecten').then(d => d.opdrachtgevers),
  meldingen: (filter: { project?: string; opdrachtgever?: string }) => {
    const q = new URLSearchParams(Object.entries(filter).filter(([, v]) => v) as [string, string][]);
    return vraag<{ meldingen: Melding[] }>(`/api/sak/meldingen?${q}`).then(d => d.meldingen);
  },
  melding: (id: string) => vraag<MeldingDetail>(`/api/sak/meldingen/${id}`),
  behandelen: (id: string) => vraag<MeldingDetail>(`/api/sak/meldingen/${id}/behandelen`, { method: 'POST' }),
  oplossen: (id: string, notitie: string) =>
    vraag<MeldingDetail>(`/api/sak/meldingen/${id}/oplossen`, { method: 'POST', body: JSON.stringify({ notitie }) }),
  afwijzen: (id: string) => vraag<MeldingDetail>(`/api/sak/meldingen/${id}/afwijzen`, { method: 'POST' }),
  personeel: (project: string) =>
    vraag<{ personeel: Personeelslid[] }>(`/api/sak/personeel?project=${project}`).then(d => d.personeel),
  uitzetten: (melding: string, o: { id: string; titel: string; toegewezen: string[] }) =>
    vraag<MeldingDetail>(`/api/sak/meldingen/${melding}/opdrachten`, { method: 'POST', body: JSON.stringify(o) }),
  notitie: (id: string, tekst: string) =>
    vraag<MeldingDetail>(`/api/sak/meldingen/${id}/notities`, { method: 'POST', body: JSON.stringify({ tekst }) }),
  dashboard: (project: string) => vraag<Dashboard>(`/api/sak/dashboard/${project}`),
  telling: (project: string, totaalIn: number, totaalUit: number) =>
    vraag<Telling>('/api/sak/telling', { method: 'POST', body: JSON.stringify({ project, totaalIn, totaalUit }) }),
  registreer: (r: { id: string; project: string; categorie: string; locatie: string; tekst: string; afgehandeld: boolean }) =>
    vraag<{ id: string }>('/api/sak/registraties', { method: 'POST', body: JSON.stringify(r) }),
  opdrachtStatus: (opdracht: string, status: OpdrachtStatus) =>
    vraag<MeldingDetail>(`/api/sak/opdrachten/${opdracht}/status`, { method: 'POST', body: JSON.stringify({ status }) }),
};

/** m:ss, zoals de klok op het toestel (08-…). */
export function mmss(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

/** De live stroom. `verbonden` is pas true na een bericht van de server, en
 *  wordt false als er STIL_MS lang niets kwam (de server stuurt elke 10 s een
 *  hartslag). Een dode verbinding moet zichtbaar zijn, niet stil. */
const STIL_MS = 25_000;
export function useStroom(opMelding: () => void, adres = '/api/sak/stroom', soort = 'melding'): boolean {
  const [verbonden, setVerbonden] = useState(false);
  const cb = useRef(opMelding);
  cb.current = opMelding;
  useEffect(() => {
    let laatst = 0;
    let es: EventSource | null = null;
    const levend = () => { laatst = Date.now(); setVerbonden(true); };
    const open = () => {
      es?.close();
      es = new EventSource(adres);
      // Na (her)verbinden alles opnieuw ophalen: wat er in het gat gebeurde,
      // kwam niet via de stroom.
      es.addEventListener('hallo', () => { levend(); cb.current(); });
      es.addEventListener('hartslag', levend);
      es.addEventListener(soort, () => { levend(); cb.current(); });
      es.onerror = () => setVerbonden(false);
    };
    open();
    const wacht = setInterval(() => {
      if (Date.now() - laatst > STIL_MS) { setVerbonden(false); open(); }
    }, 5_000);
    return () => { clearInterval(wacht); es?.close(); };
  }, [adres, soort]);
  return verbonden;
}

// Tijd zoals het prototype (sak-store.js H.time/H.when/H.ago/H.dur).
export const tijd = (iso: string) => new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
export function wanneer(iso: string): string {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString()
    ? tijd(iso) : d.toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' }) + ' ' + tijd(iso);
}
export function geleden(iso: string, nu = Date.now()): string {
  const m = Math.round((nu - new Date(iso).getTime()) / 6e4);
  return m < 1 ? 'zojuist' : m < 60 ? m + ' min' : m < 1440 ? Math.floor(m / 60) + ' u ' + (m % 60) + ' m' : Math.floor(m / 1440) + ' d';
}
export function duur(ms: number): string {
  const m = Math.max(0, Math.round(ms / 6e4));
  return m < 60 ? m + ' min' : Math.floor(m / 60) + ' u ' + (m % 60) + ' min';
}

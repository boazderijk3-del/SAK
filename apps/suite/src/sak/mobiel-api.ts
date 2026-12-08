// Gegevenslaag van SAK Mobiel (personeel). Ziet nooit contactgegevens van een melder.
import type { Opdracht, OpdrachtStatus } from './api';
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
export type Ik = { id: string; naam: string; plekken: { projectId: string; project: string; rol: string | null; post: string; groep: string | null; teamleider: string | null }[] };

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

export const mobiel = {
  materiaal: () => vraag<{ materiaal: MijnDing[] }>('/api/mobiel/materiaal'),
  kapot: (id: string, omschrijving: string, opdrachtId: string | null) =>
    vraag<{ materiaal: MijnDing[] }>(`/api/mobiel/materiaal/${id}/kapot`, { method: 'POST', body: JSON.stringify({ omschrijving, opdrachtId }) }),
  ik: () => vraag<Ik>('/api/mobiel/ik'),
  stand: () => vraag<MijnStand>('/api/mobiel/opdrachten'),
  status: (id: string, status: OpdrachtStatus) =>
    vraag<MijnStand>(`/api/mobiel/opdrachten/${id}/status`, { method: 'POST', body: JSON.stringify({ status }) }),
  bevestigd: (id: string) => vraag<MijnStand>(`/api/mobiel/opdrachten/${id}/bevestigd`, { method: 'POST' }),
  overnemen: (id: string) => vraag<MijnStand>(`/api/mobiel/opdrachten/${id}/overnemen`, { method: 'POST' }),
  taak: (t: { id: string; meldingId: string; titel: string; locatie: string; toegewezen: string[] }) =>
    vraag<MijnStand>('/api/mobiel/taken', { method: 'POST', body: JSON.stringify(t) }),
  herverdelen: (id: string, toegewezen: string[]) =>
    vraag<MijnStand>(`/api/mobiel/opdrachten/${id}/herverdelen`, { method: 'POST', body: JSON.stringify({ toegewezen }) }),
  terugzetverzoek: (id: string, status: OpdrachtStatus, reden: string) =>
    vraag<MijnStand>(`/api/mobiel/opdrachten/${id}/terugzetverzoek`, { method: 'POST', body: JSON.stringify({ status, reden }) }),
};

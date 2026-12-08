// Gegevenslaag van SAK Mobiel (personeel). Ziet nooit contactgegevens van een melder.
import type { Opdracht, OpdrachtStatus } from './api';
import { ApiFout } from './api';

export type MobielOpdracht = Opdracht & {
  melding: { nummer: string; type: string; prioriteit: string; locatie: string; tekst: string };
};
export type Teamlid = { id: string; naam: string; rol: string; post: string; status: string; opdracht: string | null };
export type MijnStand = { opdrachten: MobielOpdracht[]; nietBevestigd: MobielOpdracht[]; team: Teamlid[] | null; serverTijd: string };
export type Ik = { id: string; naam: string; plekken: { projectId: string; project: string; rol: string; post: string; teamleider: string | null }[] };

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

export const mobiel = {
  ik: () => vraag<Ik>('/api/mobiel/ik'),
  stand: () => vraag<MijnStand>('/api/mobiel/opdrachten'),
  status: (id: string, status: OpdrachtStatus) =>
    vraag<MijnStand>(`/api/mobiel/opdrachten/${id}/status`, { method: 'POST', body: JSON.stringify({ status }) }),
  bevestigd: (id: string) => vraag<MijnStand>(`/api/mobiel/opdrachten/${id}/bevestigd`, { method: 'POST' }),
  overnemen: (id: string) => vraag<MijnStand>(`/api/mobiel/opdrachten/${id}/overnemen`, { method: 'POST' }),
};

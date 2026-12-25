// Portoverkeer (porto.py): live log van opgenomen uitzendingen, kastjes, aan/uit.
import { ApiFout } from './api';

export type Uitzending = {
  id: string; kastjeId: string; kastje: string | null; kanaal: string; begin: string; duurMs: number; ontvangen: string;
  audio: boolean; tekst: string | null; tekstStand: 'wacht' | 'klaar' | 'mislukt' | 'uit'; tekstFout: string | null;
  tekstDoor: string | null; roepnamen: { roepnaam: string; gebruikerId: string }[];
  nagelezen: string | null; nagelezenDoor: string | null; nagelezenOp: string | null;
  /** Bij welke meldingen deze regel al hoort (melding_log 'portolog'): id's, geen kopieën. */
  meldingen: { id: string; nummer: string }[];
};
export type Kastje = {
  id: string; naam: string; actief: boolean; aangemaakt: string; laatstGezien: string | null; verbonden: boolean;
  laatsteUitzending: string | null; stand: { wachtrij?: number; niveau?: number | null; versie?: string; bron?: string };
};
export type Portoverkeer = {
  project: { id: string; naam: string }; aan: boolean; gewijzigd: string | null;
  herkenner: { stand: 'aan' | 'uit' | 'fout'; door?: string; uitleg?: string };
  // Audio in de hele database (niet alleen dit evenement), en de grens waarboven SAK hem niet meer bewaart.
  opslag: { bytes: number; max: number; vol: boolean };
  kastjes: Kastje[]; uitzendingen: Uitzending[]; nu: string;
};

async function vraag<T>(pad: string, init?: RequestInit): Promise<T> {
  let r: Response;
  try {
    r = await fetch(pad, { credentials: 'same-origin', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  } catch {
    throw new ApiFout(0, 'Geen verbinding met de server.');
  }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new ApiFout(r.status, d?.detail?.fout ?? `Fout ${r.status}`);
  return d as T;
}

export const porto = {
  overzicht: (pid: string) => vraag<Portoverkeer>(`/api/sak/porto/${pid}`),
  aan: (pid: string, aan: boolean) => vraag<Portoverkeer>(`/api/sak/porto/${pid}/aan`, { method: 'PUT', body: JSON.stringify({ aan }) }),
  nieuwKastje: (pid: string, naam: string) =>
    vraag<{ id: string; naam: string; sleutel: string }>(`/api/sak/porto/${pid}/kastjes`, { method: 'POST', body: JSON.stringify({ naam }) }),
  intrekken: (kid: string) => vraag<Portoverkeer>(`/api/sak/porto/kastjes/${kid}/intrekken`, { method: 'POST' }),
  nalezen: (uid: string, tekst: string) =>
    vraag<Uitzending>(`/api/sak/porto/uitzendingen/${uid}/tekst`, { method: 'PUT', body: JSON.stringify({ tekst }) }),
  opnieuw: (uid: string) => vraag<Uitzending>(`/api/sak/porto/uitzendingen/${uid}/opnieuw`, { method: 'POST' }),
  /** Van een paar regels van het log meteen een melding maken, zonder AI. */
  melding: (pid: string, m: { uitzendingen: string[]; soort: string; prioriteit?: string | null; plek: string; tekst: string }) =>
    vraag<{ id: string; nummer: string }>(`/api/sak/porto/${pid}/melding`, { method: 'POST', body: JSON.stringify(m) }),
  /** Regels van het log bij een bestaande melding zetten. */
  koppel: (melding: string, uitzendingen: string[]) =>
    vraag<{ id: string; nummer: string }>('/api/sak/porto/koppel', { method: 'POST', body: JSON.stringify({ melding, uitzendingen }) }),
  audio: (uid: string) => `/api/sak/porto/uitzendingen/${uid}/audio`,
};

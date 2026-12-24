// Camerabeeld en bodycams (beeld.py): bronnen, aan/uit, kijksleutels.
import { ApiFout } from './api';

export type Soort = 'vast' | 'bodycam' | 'drone' | 'telefoon';
export type Bron = {
  id: string; naam: string; soort: Soort; positie: string; pad: string;
  dragerId: string | null; drager: string | null; roepnaam: string | null; actief: boolean;
  live: boolean; liveSinds: string | null; gestopt: string | null;
  gezien: boolean; gezienDoor: string | null; gezienOp: string | null; geluid: boolean;
};
export type Mediadienst =
  | { stand: 'niet ingesteld'; uitleg: string }
  | { stand: 'kwijt'; adres: string; sinds: string | null; uitleg: string }
  | { stand: 'ok'; adres: string; gecontroleerd: string };
export type Opslag = { ingesteld: boolean; opslaan: boolean; bewaarDagen: number; meldingDagen: number };
export type Beeld = {
  project: { id: string; naam: string; actief: boolean }; aan: boolean; mediadienst: Mediadienst; bronnen: Bron[]; nu: string;
  opslag: Opslag;
};
export type Opname = {
  id: string; begin: string; duurMs: number; bytes: number; stand: 'upload' | 'klaar' | 'mislukt';
  bewarenTot: string; meldingId: string | null; meldingNummer: number | null;
};
export type NieuweBron = {
  id: string; naam: string; soort: Soort; pad: string; sleutel: string;
  zenden: { whip?: string; rtsp?: string; srt?: string; rtmp?: string };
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

export const SOORTNAAM: Record<Soort, string> = { vast: 'Vaste camera', bodycam: 'Bodycam', drone: 'Drone', telefoon: 'Telefoon' };
export const SOORTICOON: Record<Soort, string> = { vast: 'videocam', bodycam: 'video_camera_front', drone: 'flight', telefoon: 'smartphone' };

export const beeld = {
  overzicht: (pid: string) => vraag<Beeld>(`/api/sak/beeld/${pid}`),
  aan: (pid: string, aan: boolean) => vraag<Beeld>(`/api/sak/beeld/${pid}/aan`, { method: 'PUT', body: JSON.stringify({ aan }) }),
  nieuw: (pid: string, b: { naam: string; soort: Soort; positie: string; dragerId: string | null; geluid: boolean }) =>
    vraag<NieuweBron>(`/api/sak/beeld/${pid}/bronnen`, { method: 'POST', body: JSON.stringify(b) }),
  wijzig: (bid: string, b: { naam: string; positie: string; dragerId: string | null; geluid: boolean }) =>
    vraag<Beeld>(`/api/sak/beeld/bronnen/${bid}`, { method: 'PUT', body: JSON.stringify(b) }),
  intrekken: (bid: string) => vraag<Beeld>(`/api/sak/beeld/bronnen/${bid}/intrekken`, { method: 'POST' }),
  opnames: (bid: string) => vraag<{ opnames: Opname[]; opslag: boolean }>(`/api/sak/beeld/bronnen/${bid}/opnames`),
  bewaren: (oid: string, meldingId: string | null = null) =>
    vraag<Opname>(`/api/sak/beeld/opnames/${oid}/bewaren`, { method: 'POST', body: JSON.stringify({ meldingId }) }),
  zetOpslag: (pid: string, o: Omit<Opslag, 'ingesteld'>) =>
    vraag<Beeld>(`/api/sak/beeld/${pid}/opslag`, { method: 'PUT', body: JSON.stringify(o) }),
  download: (oid: string) => `/api/sak/beeld/opnames/${oid}/download`,
  kijken: (bid: string) => vraag<{ whep: string; sleutel: string; geldigTot: string; geluid: boolean }>(`/api/sak/beeld/bronnen/${bid}/kijken`, { method: 'POST' }),
  // Personeel: zelf streamen met één knop (beeld.py, zelf_starten).
  mijn: () => vraag<{ evenementen: { projectId: string; aan: boolean; kan: boolean; waarom: string | null }[] }>('/api/mobiel/beeld'),
  zelf: (pid: string) => vraag<{ bron: string; naam: string; whip: string; sleutel: string; geluid: boolean }>(`/api/mobiel/beeld/${pid}/start`, { method: 'POST' }),
  luisteren: (bid: string) => vraag<{ ok: boolean }>(`/api/sak/beeld/bronnen/${bid}/luisteren`, { method: 'POST' }),
};

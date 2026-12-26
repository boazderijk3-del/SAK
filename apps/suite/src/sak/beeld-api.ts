// Camerabeeld en bodycams (beeld.py): bronnen, aan/uit, kijksleutels.
import { ApiFout } from './api';

export type Soort = 'vast' | 'bodycam' | 'drone' | 'telefoon';
export type Bron = {
  id: string; naam: string; soort: Soort; positie: string; pad: string;
  dragerId: string | null; drager: string | null; roepnaam: string | null; actief: boolean;
  live: boolean; liveSinds: string | null; gestopt: string | null;
  gezien: boolean; gezienDoor: string | null; gezienOp: string | null; geluid: boolean;
  geldigTot: string | null; uitgenodigd: string | null;
  viaQr: string | null;
  aan: boolean;   // uit = gepauzeerd in Bediening: zenden en live kijken weigert
  ai: boolean;    // doet mee met AI in beeld (als dat voor het evenement aan staat)
  opslag: 'ok' | 'stokt' | null;   // live en wordt bewaard, of: live maar er komt geen nieuw stuk bij       // via de QR-code: naam zelf ingevuld, niet gecontroleerd     // cameralink via WhatsApp: tot wanneer, naar welk nummer (laatste 4)
  // Vaste camera via het camerakastje (camera_kastje.py). Het wachtwoord komt nooit terug, alleen óf het er is.
  kastje: { id: string; naam: string | null; gezien: string | null; online: boolean } | null;
  lan?: { merk: Merk; adres: string; poort: number; pad: string; gebruiker: string | null; wachtwoord: boolean };
  kastjeStand?: { stand: 'zendt' | 'fout' | 'wacht' | 'uit'; fout: string } | null;
  kastjeStandOp?: string | null;
  test?: { gevraagd: string | null; op: string | null;
    uitslag: { ok: boolean; fout: string; codec: string; breed: number | null; hoog: number | null; geluid: string; let_op?: string } | null };
};
export type Merk = 'reolink' | 'hikvision' | 'dahua' | 'anders';
export type MerkInfo = { naam: string; poort: number; paden: { pad: string; naam: string }[]; stappen: string[] };
export type Kastje = { id: string; naam: string; actief: boolean; versie: string; gezien: string | null; online: boolean; cameras: number };
export type Kastjes = { kastjes: Kastje[]; merken: Record<Merk, MerkInfo>; klaar: { srt: boolean; hoofdsleutel: boolean; mediadienst: boolean } };
export type NieuwKastje = { id: string; naam: string; sleutel: string; sak: string; ophalen: string; starten: string };
export type Lan = { kastjeId: string; merk: Merk; adres: string; poort: number; pad: string; gebruiker: string; wachtwoord?: string };
export type Mediadienst =
  | { stand: 'niet ingesteld'; uitleg: string }
  | { stand: 'kwijt'; adres: string; sinds: string | null; uitleg: string }
  | { stand: 'ok'; adres: string; gecontroleerd: string; schijfVrijMb?: number; schijf?: 'krap' };
export type Knipsel = {
  id: string; soort: 'video' | 'foto' | 'rustig'; van: string; tot: string; stand: 'wacht' | 'bezig' | 'klaar' | 'mislukt';
  fout: string | null; bytes: number; gemaakt: string; bewarenTot: string; door: string | null;
};
export type BeeldQr = { id: string; naam: string; maxZenders: number; tot: string; ingetrokken: string | null; geldig: boolean; zenders: number; live: number };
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
  kastje?: boolean;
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

// Zoeken met AI in opgeslagen beeld (beeld_ai.py). Een treffer is goud tot een mens oordeelt.
export type AiStand = { aan: boolean; ingesteld: boolean; waarom: string; model: string; maandKosten: number; maandLimiet: number; opslag: boolean };
export type Treffer = { id: string; bronId: string; bron: string; tijd: string; opnameId: string; opnameBegin: string; mate: 'sterk' | 'mogelijk'; waarom: string; oordeel: 'klopt' | 'klopt niet' | null; oordeelDoor: string | null };
export type Zoekopdracht = {
  id: string; soort: 'zoek' | 'beschrijf' | 'gesproken'; vraag: string; reden: 'vermissing' | 'incident'; van: string; tot: string;
  stand: 'beelden' | 'kijkt' | 'klaar' | 'mislukt' | 'limiet' | 'gestopt'; fout: string; model: string; kosten: number; schatting: number;
  beelden: number; gedaan: number; gemaakt: string; door: string | null; beschrijving: { tijd: string; tekst: string }[] | null; twijfel: string;
  treffers: Treffer[];
};
export type ZoekVraag = { soort: 'zoek' | 'beschrijf' | 'gesproken'; vraag: string; kenteken?: string; reden: 'vermissing' | 'incident'; bronIds: string[]; van: string; tot: string };
export type Schatting = { beelden: number; schatting: number; model: string; max: number; maandOver: number };

// BOLO op live beeld (beeld_bolo.py): AI kijkt mee op de live camera's; een treffer is goud tot een mens oordeelt.
export type BoloTreffer = { id: string; bronId: string; bron: string; tijd: string; gezienTot: string | null; mate: 'sterk' | 'mogelijk'; waarom: string;
  oordeel: 'klopt' | 'klopt niet' | null; oordeelDoor: string | null; meldingId: string | null; meldingNummer: number | null };
export type BoloReden = 'agressor' | 'vermissing' | 'incident';
export type Bolo = {
  id: string; vraag: string; reden: BoloReden; stand: 'loopt' | 'gestopt' | 'verlopen' | 'limiet';
  waarom: string;   // waarom de AI nu niet meekijkt; leeg = hij kijkt mee
  tot: string; gemaakt: string; door: string | null; klaarOp: string | null; laatstBekeken: string | null;
  model: string; kosten: number; schatting: number; bekeken: number; camera_s: number; kijkt: number; alleCamera_s: boolean;
  meldingId: string | null; meldingNummer: number | null; soort: string | null; volgt: boolean; volgenTot: string | null;
  aanvullingen: { tijd: string; door: string; naam: string | null; tekst: string }[];
  treffers: BoloTreffer[];
};
export type BoloStand = { bolo: Bolo[]; ai: AiStand; interval: number; soorten: { sleutel: string; naam: string }[];
  meldingen: { id: string; nummer: number; tekst: string; locatie: string | null }[] };
export type BoloVraag = { vraag: string; reden: BoloReden; minuten: number; bronIds: string[] | null; meldingId: string | null; soort: string | null };
export type BoloSchatting = { camera_s: number; beelden: number; schatting: number; model: string; maandOver: number; minutenTotPlafond: number | null };

export type Gewist = { gewist: number; knipsels: number; overgeslagenMelding: number };

export const SOORTNAAM: Record<Soort, string> = { vast: 'Vaste camera', bodycam: 'Bodycam', drone: 'Drone', telefoon: 'Telefoon' };
export const SOORTICOON: Record<Soort, string> = { vast: 'videocam', bodycam: 'video_camera_front', drone: 'flight', telefoon: 'smartphone' };

export const beeld = {
  overzicht: (pid: string) => vraag<Beeld>(`/api/sak/beeld/${pid}`),
  aan: (pid: string, aan: boolean) => vraag<Beeld>(`/api/sak/beeld/${pid}/aan`, { method: 'PUT', body: JSON.stringify({ aan }) }),
  nieuw: (pid: string, b: { naam: string; soort: Soort; positie: string; dragerId: string | null; geluid: boolean; lan?: Lan }) =>
    vraag<NieuweBron>(`/api/sak/beeld/${pid}/bronnen`, { method: 'POST', body: JSON.stringify(b) }),
  wijzig: (bid: string, b: { naam: string; positie: string; dragerId: string | null; geluid: boolean }) =>
    vraag<Beeld>(`/api/sak/beeld/bronnen/${bid}`, { method: 'PUT', body: JSON.stringify(b) }),
  // Bediening: één of meer camera's tegelijk (elke camera een eigen regel in het logboek).
  zet: (pid: string, ids: string[], x: { aan?: boolean; geluid?: boolean; ai?: boolean }) =>
    vraag<Beeld>(`/api/sak/beeld/${pid}/bronnen`, { method: 'PUT', body: JSON.stringify({ ids, ...x }) }),
  kastjes: (pid: string) => vraag<Kastjes>(`/api/sak/beeld/${pid}/kastjes`),
  nieuwKastje: (pid: string, naam: string) => vraag<NieuwKastje>(`/api/sak/beeld/${pid}/kastjes`, { method: 'POST', body: JSON.stringify({ naam }) }),
  kastjeIntrekken: (kid: string) => vraag<Kastjes>(`/api/sak/beeld/kastjes/${kid}/intrekken`, { method: 'POST' }),
  zetLan: (bid: string, lan: Lan) => vraag<Beeld>(`/api/sak/beeld/bronnen/${bid}/lan`, { method: 'PUT', body: JSON.stringify(lan) }),
  testVerbinding: (bid: string) => vraag<Beeld>(`/api/sak/beeld/bronnen/${bid}/test`, { method: 'POST' }),
  intrekken: (bid: string) => vraag<Beeld>(`/api/sak/beeld/bronnen/${bid}/intrekken`, { method: 'POST' }),
  opnames: (bid: string) => vraag<{ opnames: Opname[]; opslag: boolean }>(`/api/sak/beeld/bronnen/${bid}/opnames`),
  bewaren: (oid: string, meldingId: string | null = null) =>
    vraag<Opname>(`/api/sak/beeld/opnames/${oid}/bewaren`, { method: 'POST', body: JSON.stringify({ meldingId }) }),
  zetOpslag: (pid: string, o: Omit<Opslag, 'ingesteld'>) =>
    vraag<Beeld>(`/api/sak/beeld/${pid}/opslag`, { method: 'PUT', body: JSON.stringify(o) }),
  download: (oid: string) => `/api/sak/beeld/opnames/${oid}/download`,
  // Bekijken in de app: dezelfde opname, inline (beeld.bekeken in het logboek).
  bekijk: (oid: string) => `/api/sak/beeld/opnames/${oid}/download?bekijken=1`,
  ai: (pid: string) => vraag<AiStand>(`/api/sak/beeld/${pid}/ai`),
  zetAi: (pid: string, aan: boolean) => vraag<AiStand>(`/api/sak/beeld/${pid}/ai`, { method: 'PUT', body: JSON.stringify({ aan }) }),
  zoekopdrachten: (pid: string) => vraag<{ zoekopdrachten: Zoekopdracht[]; ai: AiStand }>(`/api/sak/beeld/${pid}/zoeken`),
  schatting: (pid: string, z: ZoekVraag) => vraag<Schatting>(`/api/sak/beeld/${pid}/zoeken`, { method: 'POST', body: JSON.stringify({ ...z, alleenSchatting: true }) }),
  zoeken: (pid: string, z: ZoekVraag) => vraag<Schatting & { id: string }>(`/api/sak/beeld/${pid}/zoeken`, { method: 'POST', body: JSON.stringify(z) }),
  stopZoeken: (zid: string) => vraag<{ ok: boolean }>(`/api/sak/beeld/zoeken/${zid}/stoppen`, { method: 'POST' }),
  oordeel: (tid: string, oordeel: 'klopt' | 'klopt niet' | null) =>
    vraag<{ ok: boolean }>(`/api/sak/beeld/treffers/${tid}/oordeel`, { method: 'POST', body: JSON.stringify({ oordeel }) }),
  trefferBeeld: (tid: string) => `/api/sak/beeld/treffers/${tid}/beeld`,
  bolo: (pid: string) => vraag<BoloStand>(`/api/sak/beeld/${pid}/bolo`),
  boloSchatting: (pid: string, b: BoloVraag) => vraag<BoloSchatting>(`/api/sak/beeld/${pid}/bolo`, { method: 'POST', body: JSON.stringify({ ...b, alleenSchatting: true }) }),
  boloStart: (pid: string, b: BoloVraag) => vraag<BoloSchatting & { bolo: Bolo }>(`/api/sak/beeld/${pid}/bolo`, { method: 'POST', body: JSON.stringify(b) }),
  boloAanvullen: (bid: string, tekst: string) => vraag<Bolo>(`/api/sak/beeld/bolo/${bid}/aanvullen`, { method: 'POST', body: JSON.stringify({ tekst }) }),
  boloStop: (bid: string) => vraag<{ ok: boolean }>(`/api/sak/beeld/bolo/${bid}/stoppen`, { method: 'POST' }),
  boloOordeel: (tid: string, oordeel: 'klopt' | 'klopt niet') =>
    vraag<{ ok: boolean; meldingId: string | null; meldingNummer: number | null }>(`/api/sak/beeld/bolo-treffers/${tid}/oordeel`, { method: 'POST', body: JSON.stringify({ oordeel }) }),
  boloBeeld: (tid: string) => `/api/sak/beeld/bolo-treffers/${tid}/beeld`,
  // Wissen (alleen de beheerder). Een grote wisactie slaat beeld bij een melding over.
  wisOpname: (oid: string, ookBijMelding = false) =>
    vraag<Gewist>(`/api/sak/beeld/opnames/${oid}/wissen`, { method: 'POST', body: JSON.stringify({ bevestigd: true, ookBijMelding }) }),
  wisBron: (bid: string) => vraag<Gewist>(`/api/sak/beeld/bronnen/${bid}/wissen`, { method: 'POST', body: JSON.stringify({ bevestigd: true }) }),
  wisEvenement: (pid: string) => vraag<Gewist>(`/api/sak/beeld/${pid}/wissen`, { method: 'POST', body: JSON.stringify({ bevestigd: true }) }),
  kijken: (bid: string) => vraag<{ whep: string; sleutel: string; geldigTot: string; geluid: boolean; terug: string; pad: string }>(`/api/sak/beeld/bronnen/${bid}/kijken`, { method: 'POST' }),
  // Personeel: zelf streamen met één knop (beeld.py, zelf_starten).
  mijn: () => vraag<{ evenementen: { projectId: string; aan: boolean; kan: boolean; waarom: string | null }[] }>('/api/mobiel/beeld'),
  zelf: (pid: string) => vraag<{ bron: string; naam: string; whip: string; sleutel: string; geluid: boolean }>(`/api/mobiel/beeld/${pid}/start`, { method: 'POST' }),
  // Cameralink via WhatsApp: per persoon, tijdelijk, in te trekken (beeld.py, uitnodigen).
  uitnodigen: (pid: string, u: { id: string; contact?: string; telefoon?: string; naam?: string; minuten: number; geluid: boolean }) =>
    vraag<{ bron: Bron; status: string }>(`/api/sak/beeld/${pid}/uitnodigen`, { method: 'POST', body: JSON.stringify(u) }),
  // Knippen en foto's: de beeldserver maakt ze (knippen.sh); downloaden staat in het logboek.
  knippen: (bid: string, k: { soort: 'video' | 'foto' | 'rustig'; van: string; tot?: string }) =>
    vraag<Knipsel>(`/api/sak/beeld/bronnen/${bid}/knippen`, { method: 'POST', body: JSON.stringify(k) }),
  // Rustig beeld bij het bekijken: één gestabiliseerde kopie per opname, de beeldserver maakt hem.
  rustig: (oid: string) => vraag<Knipsel>(`/api/sak/beeld/opnames/${oid}/rustig`, { method: 'POST' }),
  knipsel: (eid: string) => vraag<Knipsel>(`/api/sak/beeld/knipsels/${eid}`),
  knipsels: (bid: string) => vraag<{ knipsels: Knipsel[] }>(`/api/sak/beeld/bronnen/${bid}/knipsels`),
  knipselDownload: (eid: string) => `/api/sak/beeld/knipsels/${eid}/download`,
  knipselBekijk: (eid: string) => `/api/sak/beeld/knipsels/${eid}/download?bekijken=1`,
  qrLijst: (pid: string) => vraag<{ qr: BeeldQr[] }>(`/api/sak/beeld/${pid}/qr`),
  qrMaken: (pid: string, q: { naam: string; uren: number; maxZenders: number }) =>
    vraag<BeeldQr & { link: string; svg: string }>(`/api/sak/beeld/${pid}/qr`, { method: 'POST', body: JSON.stringify(q) }),
  qrIntrekken: (qid: string) => vraag<BeeldQr>(`/api/sak/beeld/qr/${qid}/intrekken`, { method: 'POST' }),
  luisteren: (bid: string) => vraag<{ ok: boolean }>(`/api/sak/beeld/bronnen/${bid}/luisteren`, { method: 'POST' }),
};

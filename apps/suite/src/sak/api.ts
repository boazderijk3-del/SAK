import { uuid7 } from './uuid7';
import type { Werkplek } from './werkplekken';
import { kijkVersie } from '../versie';
// Gegevenslaag van de meldkamer. Ophalen en tonen zijn gescheiden
// (architectuur.md §1): schermen roepen deze functies aan, en weten niet hoe.
import { useEffect, useRef, useState } from 'react';

export type Melding = {
  id: string; nummer: string; tijd: string; voorvalTijd: string;
  bron: 'publiek' | 'medewerker' | 'whatsapp'; soort: string; plaats: 'club' | 'onderweg' | null;
  geo: { lat: number; lng: number } | null;
  type: string; prioriteit: 'P1' | 'P2' | 'P3'; locatie: string; tekst: string;
  status: 'Nieuw' | 'In behandeling' | 'Opgelost' | 'Afgewezen' | 'Samengevoegd';
  projectId: string; fotos: number; door: string | null; doorId?: string | null; melder: string | null;
  categorie?: string | null;
  /** Soort en kanaal (audit punt 4). Geen soort = goud: daar moet een mens naar kijken. */
  categorieNaam?: string | null; kanaal?: string | null; kanaalNaam?: string | null;
  /** Samenvoegen (audit punt 3): hoe vaak gemeld (zichzelf + erbij), en waar hij bij hoort. */
  aantal?: number; hoortBij?: { id: string; nummer: string } | null;
  /** Uit een standaardtaak (standaardtaken.py). */
  standaardtaakId?: string | null;
  inBehandeling: { naam: string; tijd: string } | null;
  opgelost: { naam: string; tijd: string; notitie: string; via?: 'medewerker' } | null;
  afgewezen: { naam: string; tijd: string; reden?: 'geen' | 'vals' } | null;
  afloop: string | null; afloopNaam: string | null;
  ongelezen?: number;
  /** Verdieping bij een hulpknop (verdieping.py). null: niet van toepassing. */
  positie?: HulpPositie | null;
};
export type HulpPositie = {
  verdieping: number | null; of: number | null; tekst: string; naam: string; uitleg: string; gemeten: string | null;
  herkomst: { gemeten?: string; hpa?: number; hoogte_m?: number; ijk?: { tijd: string; verdieping: number; bron: string };
    referentie?: { tijd: string; hpa: number } };
  /** false: verdieping staat uit voor dit evenement, alleen GPS. Ontbreekt bij een oude rij: aan. */
  verdiepingAan?: boolean;
  /** GPS op het moment van de tik (Boaz 13-12-2026), of de reden dat er geen is. */
  gps?: { lat: number; lng: number; nauwkeurigheid: number | null; tijd: string | null } | null;
  gpsUitleg?: string | null;
  bron?: 'app' | 'browser' | 'noodknop';
};
export type Afloop = { sleutel: string; naam: string; afsluitbaar: boolean };
export type MeldingDetail = Melding & {
  contact: { anon: true } | { anon: false; naam: string; telefoon: string };
  fotoIds: string[];
  logboek: { tijd: string; actie: string; door: string | null; details: Record<string, unknown> }[];
  opdrachten: Opdracht[];
  serverTijd: string;
  incident: { id: string; nummer: string; titel: string } | null;
  verslagen: Verslag[];
  gesprekken?: Gesprek[];
  whatsappTaken?: WhatsappTaak[];
  erbij?: Melding[];
  /** Melding van een meldpagina: het AI-voorstel voor soort, plek en prioriteit (18-12-2026). */
  ai?: AiVoorstel | null;
};
export type Verslag = {
  id: string; opdrachtId: string; tijd: string; door: string; niets: boolean; tekst: string;
  personen: { rol: string; naam?: string; omschrijving?: string }[]; vervolg: boolean; vervolgTekst: string; fotoIds: string[];
  afloop: string | null; afloopNaam: string | null;
};
export type Herkomst = {
  regels: { tijd: string; wat: string; kanaal: string; door: string; noot?: string; details?: Record<string, unknown> }[];
  fotos: { id: string; tijd: string; mime: string; grootte: number; sha256: string | null; door: string;
    origineel: { sha256: string; grootte: number; mime: string } | null; opname: string | null; opnameBron: 'exif' | 'bestand' | null; bekeken: { tijd: string; door: string | null }[] }[];
  via: string[];
  keten?: { ok: boolean; lengte: number; kop: string | null; fouten: { id: number; volgnr?: number; fout: string }[] };
};
export type OpdrachtStatus = 'Uitgezet' | 'Ontvangen' | 'Onderweg' | 'Ter plaatse' | 'Afgerond' | 'Ingetrokken';
export type Opdracht = {
  id: string; meldingId: string; projectId: string; titel: string; status: OpdrachtStatus;
  tijden: Partial<Record<OpdrachtStatus, string>>;
  toegewezen: { id: string; naam: string }[];
  ontvangen: { naam: string; tijd: string; via: string } | null;
  uitgezetDoor: string; uitgezetOp: string; termijnS: number;
  doorgezetOp: string | null; doorgezetNaar: { id: string; naam: string } | null;
  /** Een teamleider vraagt de centralist om terug te zetten. */
  verzoek: { id: string; naam: string; tijd: string; status: OpdrachtStatus; reden: string } | null;
};
export type Categorie = { sleutel: string; naam: string; icoon: string; type: string; prioriteit: string };
export type Telling = { tijd: string; in: number; uit: number; binnen: number; door: string | null;
  ingangen?: { ingang: string; tijd: string; in: number; uit: number; binnen: number; door: string | null }[] };
export type Dashboard = {
  project: { id: string; naam: string; opdrachtgever: string; info: Record<string, string> };
  telling: Telling | null;
  laatste: (Melding & { categorie: string | null })[];
  statistiek: {
    vanaf: string; standaardUren: number | null; binnengekomen: number; opgelost: number; afgewezen: number; open: number;
    afgehandeldBinnenGrens: number; grensS: number; mediaanAfhandelS: number | null;
    perCategorie: { sleutel: string; naam: string; icoon: string; aantal: number; kanalen?: Record<string, number> }[]; overig: number;
    zonderSoort?: number; samengevoegd?: number;
  };
  categorieen: Categorie[]; plekken: string[]; serverTijd: string;
};
export type Personeelslid = {
  id: string; naam: string; rol: string; post: string; groepId: string | null; groep: string | null;
  /** Roepnaam voor de portofoon (roepnamen.py); null = nog niet toegewezen. */
  roepnaam?: string | null;
  status: string; opdracht: string | null;
  /** Werkplek van de rol (werkplekken.ts); null bij een onbekende rol. */
  werkplek: Werkplek | null;
};
export type Opdrachtgever = { id: string; naam: string; projecten: { id: string; naam: string; pad: string }[] };
/** In welke ruimte je zit (ruimte.py). null: meldkamer vanuit het veld. */
export type RuimteStand = {
  naam: string; hoofd: boolean; superadmin: boolean;
  /** Systeem, WhatsApp-nummer en website: superadmin of beheerder in de hoofdruimte. */
  systeem: boolean;
  noodtoegang: { ruimte: string; tot: string; reden: string } | null;
};

export type BeheerPersoon = {
  id: string; naam: string; email: string | null; soort: 'vast' | 'project'; rol: string | null;
  positieId: string | null; positie: string; groepId: string | null; groep: string | null;
  /** Klaargezet = uit de lijst klaargezet (klaarzetten.py), nog niet aangemeld: geen pincode, geen opdrachten. */
  stand: 'Actief' | 'Wacht op rol' | 'Klaargezet' | 'Ingetrokken';
  /** Roepnaam voor de portofoon (roepnamen.py); null = nog niet toegewezen. */
  roepnaam: string | null;
  ingetrokken: { naam: string; tijd: string; reden: string } | null; aangemeld: string; laatstGescand: string | null; laatstVerbonden: string | null; online: boolean;
  /** Het puntje (Boaz 13-12-2026): meldingen = er is een push-abonnement; locatie zegt de telefoon zelf. */
  meldingen: 'aan' | 'uit' | 'geweigerd'; locatie: 'aan' | 'uit' | 'geweigerd' | 'onbekend';
};
/** Klaargezet werk (standaardtaken.py). Met elkeMin komt hij vanzelf terug als herhalen aan staat. */
export type Standaardtaak = {
  id: string; projectId: string; titel: string; locatie: string; tekst: string; prioriteit: Prio;
  elkeMin: number | null; van: string | null; tot: string | null; herhalen: boolean; volgende: string | null;
  laatst: { id: string; nummer: string; tijd: string; status: string } | null;
};
export type StandaardInvoer = { titel: string; locatie: string; tekst: string; prioriteit: Prio; elkeMin: number | null; van: string | null; tot: string | null };
export type Positie = { id: string; naam: string; soort: 'Post' | 'Ruimte' };
export type Groep = {
  id: string; naam: string; leden: number; teamleiders: string[];
  /** Groepscode voor WhatsApp: wie het SAK-nummer appt met deze code, komt in deze groep. */
  whatsappCode?: string | null; werkplek?: string | null; whatsapp?: number;
};
export type Beheer = {
  project: { id: string; naam: string; opdrachtgever: string };
  /** hoofd beveiliging: indelen en intrekken; service: alleen in-/uitchecken (veld.py). */
  ik: { id: string; rol: 'beheerder' | 'centralist' | 'hoofd beveiliging' | 'teamleider' | 'service' };
  toegang: { code: string; open: boolean } | null;
  rollen: string[]; personeel: BeheerPersoon[]; posities: Positie[]; groepen: Groep[];
  /** De rollen gebundeld per werkplek, in de volgorde van de keuzelijst. */
  werkplekken: { id: Werkplek; naam: string; rollen: string[] }[];
  scans: { tijd: string; soort: 'aangemeld' | 'ingecheckt'; naam: string }[];
};
export type NieuwAccount = { wachtwoord: string; otpauth: string; qr: string };
/** Eén regel uit een ingelezen lijst, zoals de server hem beoordeelt (klaarzetten.py). */
export type LijstRegel = {
  regel: number | null; naam: string; rol: string | null; groep: string | null; positie: string | null; roepnaam: string | null;
  status: 'nieuw' | 'bijwerken' | 'fout'; meldingen: string[]; nieuweGroep: boolean; nieuwePositie: boolean;
};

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
  standaardtaken: (project: string) => vraag<{ taken: Standaardtaak[] }>(`/api/sak/standaardtaken?project=${project}`).then(d => d.taken),
  standaardNieuw: (project: string, t: StandaardInvoer) =>
    vraag<{ taken: Standaardtaak[] }>('/api/sak/standaardtaken', post({ id: uuid7(), project, ...t })).then(d => d.taken),
  standaardWijzig: (id: string, t: StandaardInvoer) =>
    vraag<{ taken: Standaardtaak[] }>(`/api/sak/standaardtaken/${id}`, { method: 'PUT', body: JSON.stringify(t) }).then(d => d.taken),
  standaardWeg: (id: string) => vraag<{ taken: Standaardtaak[] }>(`/api/sak/standaardtaken/${id}`, { method: 'DELETE' }).then(d => d.taken),
  standaardHerhalen: (id: string, aan: boolean) =>
    vraag<{ taken: Standaardtaak[] }>(`/api/sak/standaardtaken/${id}/herhalen`, post({ aan })).then(d => d.taken),
  standaardZetten: (id: string, meldingId: string, toegewezen: string[] = []) =>
    vraag<MeldingDetail>(`/api/sak/standaardtaken/${id}/zetten`, post({ meldingId, toegewezen })),
  projecten: () => vraag<{ opdrachtgevers: Opdrachtgever[] }>('/api/sak/projecten').then(d => d.opdrachtgevers),
  projectenEnRuimte: () => vraag<{ opdrachtgevers: Opdrachtgever[]; ruimte: RuimteStand | null }>('/api/sak/projecten'),
  meldingen: (filter: { project?: string; opdrachtgever?: string }) => {
    const q = new URLSearchParams(Object.entries(filter).filter(([, v]) => v) as [string, string][]);
    return vraag<{ meldingen: Melding[] }>(`/api/sak/meldingen?${q}`).then(d => d.meldingen);
  },
  melding: (id: string) => vraag<MeldingDetail>(`/api/sak/meldingen/${id}`),
  behandelen: (id: string) => vraag<MeldingDetail>(`/api/sak/meldingen/${id}/behandelen`, { method: 'POST' }),
  oplossen: (id: string, notitie: string, afloop: string | null = null) =>
    vraag<MeldingDetail>(`/api/sak/meldingen/${id}/oplossen`, { method: 'POST', body: JSON.stringify({ notitie, afloop }) }),
  heropenen: (id: string, reden: string) =>
    vraag<MeldingDetail>(`/api/sak/meldingen/${id}/heropenen`, { method: 'POST', body: JSON.stringify({ reden }) }),
  afloop: () => vraag<{ afloop: Afloop[] }>('/api/sak/afloop').then(d => d.afloop),
  afwijzen: (id: string, reden: 'geen' | 'vals' = 'geen') =>
    vraag<MeldingDetail>(`/api/sak/meldingen/${id}/afwijzen`, { method: 'POST', body: JSON.stringify({ reden }) }),
  personeel: (project: string) =>
    vraag<{ personeel: Personeelslid[] }>(`/api/sak/personeel?project=${project}`).then(d => d.personeel),
  uitzetten: (melding: string, o: { id: string; titel: string; toegewezen: string[] }) =>
    vraag<MeldingDetail>(`/api/sak/meldingen/${melding}/opdrachten`, { method: 'POST', body: JSON.stringify(o) }),
  notitie: (id: string, tekst: string, via: string) =>
    vraag<MeldingDetail>(`/api/sak/meldingen/${id}/notities`, { method: 'POST', body: JSON.stringify({ tekst, via }) }),
  herkomst: (id: string) => vraag<Herkomst>(`/api/sak/meldingen/${id}/herkomst`),
  dashboard: (project: string) => vraag<Dashboard>(`/api/sak/dashboard/${project}`),
  info: (project: string, info: Record<string, string>) =>
    vraag<Dashboard>(`/api/sak/dashboard/${project}/info`, { method: 'PUT', body: JSON.stringify(info) }),
  telling: (project: string, totaalIn: number, totaalUit: number) =>
    vraag<Telling>('/api/sak/telling', { method: 'POST', body: JSON.stringify({ project, totaalIn, totaalUit }) }),
  soorten: (id: string) => vraag<{ soorten: { sleutel: string; naam: string; icoon: string }[] }>(`/api/sak/meldingen/${id}/soorten`).then(d => d.soorten),
  soortZetten: (id: string, categorie: string) =>
    vraag<MeldingDetail>(`/api/sak/meldingen/${id}/soort`, { method: 'POST', body: JSON.stringify({ categorie }) }),
  dubbel: (id: string) => vraag<{ kandidaten: (Melding & { redenen: string[] })[] }>(`/api/sak/meldingen/${id}/dubbel`).then(d => d.kandidaten),
  hoortBij: (id: string, bij: string) =>
    vraag<MeldingDetail>(`/api/sak/meldingen/${id}/samenvoegen`, { method: 'POST', body: JSON.stringify({ bij }) }),
  losmaken: (id: string) => vraag<MeldingDetail>(`/api/sak/meldingen/${id}/losmaken`, { method: 'POST' }),
  registreer: (r: { id: string; project: string; categorie: string; locatie: string; tekst: string; afgehandeld: boolean; kanaal?: string }) =>
    vraag<{ id: string }>('/api/sak/registraties', { method: 'POST', body: JSON.stringify(r) }),
  opdrachtStatus: (opdracht: string, status: OpdrachtStatus) =>
    vraag<MeldingDetail>(`/api/sak/opdrachten/${opdracht}/status`, { method: 'POST', body: JSON.stringify({ status }) }),
  herverdelen: (opdracht: string, toegewezen: string[]) =>
    vraag<MeldingDetail>(`/api/sak/opdrachten/${opdracht}/toewijzen`, { method: 'POST', body: JSON.stringify({ toegewezen }) }),
  opdrachtIntrekken: (opdracht: string) => vraag<MeldingDetail>(`/api/sak/opdrachten/${opdracht}/intrekken`, { method: 'POST' }),
  verzoekAfwijzen: (opdracht: string) => vraag<MeldingDetail>(`/api/sak/opdrachten/${opdracht}/verzoek/afwijzen`, { method: 'POST' }),
  overdragen: (id: string, aan: string, notitie: string) =>
    vraag<MeldingDetail>(`/api/sak/meldingen/${id}/overdragen`, { method: 'POST', body: JSON.stringify({ aan, notitie }) }),
  sanitair: (id: string, akkoord: boolean, tekst = '') =>
    vraag<MeldingDetail>(`/api/sak/meldingen/${id}/sanitair`, { method: 'POST', body: JSON.stringify({ akkoord, tekst }) }),
  berichten: (project: string) => vraag<Berichtenstand>(`/api/sak/berichten?project=${project}`),
  stuurBericht: (b: { id: string; project: string; aan: 'iedereen' | 'groep' | 'persoon' | 'samen' | 'werkplek'; aanId: string | null; werkplek?: Werkplek | null; tekst: string; prioriteit: Prio | null; antwoordOp?: string | null; media?: string[] }) =>
    vraag<Berichtenstand>('/api/sak/berichten', { method: 'POST', body: JSON.stringify(b) }),
  samenvoegen: (project: string, groepen: string[], naam: string) =>
    vraag<Berichtenstand>('/api/sak/samenvoegingen', { method: 'POST', body: JSON.stringify({ project, groepen, naam }) }),
  splitsen: (id: string) => vraag<Berichtenstand>(`/api/sak/samenvoegingen/${id}/splitsen`, { method: 'POST' }),
};

export type Prio = 'P1' | 'P2' | 'P3';
/** Een bericht in de P2000-lijst. `aan`: iedereen, een groep, een persoon, of (van personeel) de meldkamer. */
export type Bericht = {
  id: string; tijd: string; van: string; vanId: string; vanMeldkamer: boolean;
  aan: 'iedereen' | 'groep' | 'persoon' | 'meldkamer' | 'samen' | 'werkplek'; aanId: string | null; aanNaam: string;
  aanWerkplek?: string | null;
  tekst: string; prioriteit: Prio | null;
  /** Alleen bij een samenvoeging: is die inmiddels weer gesplitst? */
  gesplitst: boolean | null;
  /** Het eerste bericht van de draad waar dit een reactie op is. */
  antwoordOp: string | null;
  media: { id: string; mime: string }[];
  /** Getikt op de telefoon, als dat merkbaar eerder was dan binnen (wachtrij). */
  getikt?: string | null;
};
/** Groepen die samen aan één opdracht werken: een bericht gaat naar allemaal. */
export type Samenvoeging = { id: string; naam: string; groepIds: string[]; groepen: string[]; titel: string; gemaakt: string };
export type Berichtenstand = { berichten: Bericht[]; samenvoegingen: Samenvoeging[] };

const B = (pid: string) => `/api/sak/beheer/${pid}`;
const post = (body?: unknown): RequestInit => ({ method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
export const beheer = {
  veld: (pid: string) => vraag<{ teamleiders: boolean; gewijzigd: string | null; door: string | null }>(`${B(pid)}/veldmeldkamer`),
  veldZetten: (pid: string, teamleiders: boolean) =>
    vraag<{ teamleiders: boolean; gewijzigd: string | null; door: string | null }>(`${B(pid)}/veldmeldkamer`, { method: 'PUT', body: JSON.stringify({ teamleiders }) }),
  overzicht: (pid: string) => vraag<Beheer>(B(pid)),
  toegang: (pid: string, b: { open?: boolean; nieuweCode?: boolean }) => vraag<{ code: string; open: boolean }>(`${B(pid)}/toegang`, post(b)),
  qrAdres: (pid: string, code: string) => `${B(pid)}/qr.svg?c=${code}`,
  plaatsen: (pid: string, gid: string, p: { rol: string | null; positieId: string | null; groepId: string | null }) =>
    vraag<{ personeel: BeheerPersoon[] }>(`${B(pid)}/personeel/${gid}`, { method: 'PUT', body: JSON.stringify(p) }),
  roepnaam: (pid: string, gid: string, roepnaam: string | null) =>
    vraag<{ personeel: BeheerPersoon[] }>(`${B(pid)}/personeel/${gid}/roepnaam`, { method: 'PUT', body: JSON.stringify({ roepnaam }) }),
  roepnamenVoorstellen: (pid: string) => vraag<{ gezet: number; personeel: BeheerPersoon[] }>(`${B(pid)}/roepnamen/voorstellen`, post()),
  groep: (pid: string, naam: string) => vraag<Beheer>(`${B(pid)}/groepen`, post({ naam })),
  groepWeg: (pid: string, id: string) => vraag<Beheer>(`${B(pid)}/groepen/${id}`, { method: 'DELETE' }),
  groepCode: (pid: string, id: string, code: string | null, werkplek: string | null) =>
    vraag<Beheer>(`${B(pid)}/groepen/${id}/whatsapp`, { method: 'PUT', body: JSON.stringify({ code, werkplek }) }),
  intrekken: (pid: string, gid: string, reden: string) =>
    vraag<{ personeel: BeheerPersoon[] }>(`${B(pid)}/personeel/${gid}/intrekken`, post({ reden })),
  herstellen: (pid: string, gid: string) => vraag<{ personeel: BeheerPersoon[] }>(`${B(pid)}/personeel/${gid}/herstellen`, post()),
  allesIntrekken: (pid: string) =>
    vraag<{ ingetrokken: number; personeel: BeheerPersoon[] }>(`${B(pid)}/projectaccounts/intrekken`, post()),
  vast: (pid: string, b: { naam: string; email: string; soort: string; rol: string | null }) =>
    vraag<{ bestond: boolean; nieuw: NieuwAccount | null; personeel: BeheerPersoon[] }>(`${B(pid)}/vast`, post(b)),
  positie: (pid: string, naam: string, soort: string) => vraag<Beheer>(`${B(pid)}/posities`, post({ naam, soort })),
  positiesVanMeldpagina: (pid: string) => vraag<Beheer>(`${B(pid)}/posities/van-meldpagina`, post()),
  positieWeg: (pid: string, id: string) => vraag<Beheer>(`${B(pid)}/posities/${id}`, { method: 'DELETE' }),
  // Het bestand zelf als body: de server leest Excel en CSV, de browser niets.
  lijstLezen: (pid: string, bestand: File) =>
    vraag<{ rijen: LijstRegel[]; kolommen: Record<string, string>; genegeerd: string[] }>(`${B(pid)}/klaarzetten/lezen`,
      { method: 'POST', body: bestand, headers: { 'Content-Type': 'application/octet-stream' } }),
  klaarzetten: (pid: string, rijen: LijstRegel[]) =>
    vraag<{ nieuw: number; bijgewerkt: number; personeel: BeheerPersoon[] }>(`${B(pid)}/klaarzetten`, post({ rijen })),
  sjabloonAdres: (pid: string) => `${B(pid)}/klaarzetten/sjabloon.xlsx`,
};

export type Defect = { id: string; tijd: string; omschrijving: string; door: string; meldingId: string | null; opdrachtId: string | null; melding: string | null };
export type Ding = {
  id: string; soort: string; code: string; omschrijving: string; staat: 'Werkend' | 'Defect' | 'Weg'; defecten: Defect[];
  uitgifte: { id: string; gebruikerId: string; naam: string; sinds: string; projectId: string; ditProject: boolean } | null;
};
export type Voorraad = { soorten: string[]; materiaal: Ding[] };
const M = (id: string) => `/api/sak/materiaal/${id}`;
export const materiaal = {
  overzicht: (project: string | null) => vraag<Voorraad>(`/api/sak/materiaal${project ? `?project=${project}` : ''}`),
  toevoegen: (soort: string, codes: string) =>
    vraag<Voorraad & { toegevoegd: number; bestondAl: string[] }>('/api/sak/materiaal', post({ soort, codes })),
  uitgeven: (id: string, project: string, gebruiker: string) => vraag<Voorraad>(`${M(id)}/uitgeven`, post({ project, gebruiker })),
  innemen: (id: string, werkend: boolean, omschrijving = '') => vraag<Voorraad>(`${M(id)}/innemen`, post({ werkend, omschrijving })),
  kapot: (id: string, omschrijving: string, melding: string) => vraag<Voorraad>(`${M(id)}/kapot`, post({ omschrijving, melding: melding || null })),
  soort: (naam: string) => vraag<Voorraad>('/api/sak/materiaal/soorten', post({ naam })),
  afhandelen: (id: string, afhandeling: 'Gerepareerd' | 'Vervangen' | 'Afgeschreven') => vraag<Voorraad>(`${M(id)}/afhandelen`, post({ afhandeling })),
};

export const inchecken = {
  /** lijst: er staan nog accounts klaar (klaarzetten.py); wie erop staat kan ook aanmelden als het dicht is. */
  info: (code: string) => vraag<{ project: string; opdrachtgever: string; open: boolean; lijst?: boolean }>(`/api/inchecken/${encodeURIComponent(code)}`),
  aanmelden: (code: string, naam: string, pincode: string) =>
    vraag<{ ok: true }>(`/api/inchecken/${encodeURIComponent(code)}/aanmelden`, post({ naam, pincode })),
  inloggen: (code: string, naam: string, pincode: string) =>
    vraag<{ ok: true }>(`/api/inchecken/${encodeURIComponent(code)}/inloggen`, post({ naam, pincode })),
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
/** `soort`: één of meer soorten gebeurtenissen; de callback krijgt mee welke ('hallo' na (her)verbinden). */
export function useStroom(opMelding: (soort: string, data?: string) => void, adres = '/api/sak/stroom', soort: string | string[] = 'melding'): boolean {
  const soorten = (Array.isArray(soort) ? soort : [soort]).join(',');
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
      // Na een herstart van de server ook kijken of er een nieuwe versie is.
      es.addEventListener('hallo', () => { levend(); cb.current('hallo'); void kijkVersie(); });
      es.addEventListener('hartslag', levend);
      for (const s of soorten.split(',')) es.addEventListener(s, e => { levend(); cb.current(s, (e as MessageEvent).data); });
      // De server sluit de stroom als de toegang is ingetrokken: haal op, dan ziet het scherm dat.
      es.addEventListener('uitgelogd', () => cb.current('uitgelogd'));
      es.onerror = () => setVerbonden(false);
    };
    open();
    const wacht = setInterval(() => {
      if (Date.now() - laatst > STIL_MS) { setVerbonden(false); open(); }
    }, 5_000);
    return () => { clearInterval(wacht); es?.close(); };
  }, [adres, soorten]);
  return verbonden;
}

// Tijd zoals het prototype (sak-store.js H.time/H.when/H.ago/H.dur).
export const tijd = (iso: string) => new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
/** Met seconden (audit punt 1): om later naast camerabeelden te leggen. */
export const tijdSec = (iso: string) => new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
/** "getikt 23:41:07 · binnen 23:45:12" als de tik merkbaar eerder was (wachtrij), anders null. */
export function getiktBinnen(getikt: unknown, binnen: string): string | null {
  if (typeof getikt !== 'string') return null;
  if (Math.abs(new Date(binnen).getTime() - new Date(getikt).getTime()) < 2000) return null;
  return `getikt ${tijdSec(getikt)} · binnen ${tijdSec(binnen)}`;
}
/** Altijd met datum (Boaz 09-12-2026: berichten net als meldingen): "9 dec 00:29". */
export const datumTijd = (iso: string) =>
  new Date(iso).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' }).replace('.', '') + ' ' + tijd(iso);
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

// ---------------------------------------------------------------- gesprekken (melders, WhatsApp)
export type GesprekBericht = {
  id: string; tijd: string; richting: 'in' | 'uit'; door: string | null; tekst: string; snelknop: string | null;
  status: 'ontvangen' | 'wacht' | 'bezig' | 'verstuurd' | 'afgeleverd' | 'gelezen' | 'mislukt'; fout: string | null;
  /** Vanzelf verstuurd bij een wijziging van de melding (opgepakt, onderweg, afgehandeld, ...). */
  automatisch?: string | null;
  /** Telefoon: het stukje geluid achter deze regel (af te spelen). De tekst is uitgeschreven door een machine. */
  fragment?: string;
};
/** Eén keer bellen naar de telefoonlijn (telefoon.py). */
export type TelefoonOproep = {
  id: string; begin: string; uitkomst: 'gaat over' | 'in gesprek' | 'gemist' | 'voicemail' | 'opgenomen' | 'opgehangen';
  opgenomen: string | null; opgenomenDoor: string | null; einde: string | null; duurS: number | null;
  /** Of het live uitschrijven meeliep: geen = er kwam geen geluid binnen, dus ook geen tekst. */
  stroom: 'loopt' | 'klaar' | 'geen'; fragmenten: number; spraakS: number;
};
export type TelefoonLijn = {
  id: string; nummer: string; naam: string; project: { id: string; naam: string } | null; aan: boolean;
  begroeting: string; standaardBegroeting: string; doorschakelen: { naam: string; nummer: string }[];
  belduur: number; voicemail: boolean; gewijzigd: string;
};
export type TelefoonStand = {
  aangesloten: boolean; lijnen: TelefoonLijn[]; herkenner: { stand: 'aan' | 'uit' | 'fout'; door?: string; uitleg?: string };
  webhooks: { binnen: string; status: string };
};
export const telefoonApi = {
  lees: () => vraag<TelefoonStand>('/api/sak/telefoon'),
  opslaan: (b: { nummer: string; naam: string; project: string | null; aan: boolean; begroeting: string;
    doorschakelen: { naam: string; nummer: string }[]; belduur: number; voicemail: boolean }) =>
    vraag<TelefoonStand>('/api/sak/telefoon', { method: 'PUT', body: JSON.stringify(b) }),
  audio: (fragment: string) => `/api/sak/telefoon/fragmenten/${fragment}/audio`,
};
export type Gesprek = {
  id: string; kanaal: 'web' | 'whatsapp' | 'telefoon'; oproepen?: TelefoonOproep[]; meldingId: string | null; soort: 'melding' | 'informatie' | 'bericht' | 'personeel' | null;
  naam: string; gemaakt: string; laatstIn: string | null; gesloten: string | null; ongelezen: number; telefoon: string | null;
  venster?: { open: boolean; tot: string | null; sjabloon: boolean }; berichten?: GesprekBericht[]; laatst?: string | null;
  /** Iemand van het eigen team (contact voor taken via WhatsApp). */
  contact?: { id: string; naam: string; groep: string; groepNaam: string; afgemeld: boolean } | null;
  taken?: WhatsappTaak[];
  /** Geheugen (15-12-2026): vastgezet, uit de meldkamer gehaald, laatst weer geopend. */
  bewaard?: string | null; verwijderd?: string | null; heropend?: string | null;
  /** Eerdere gesprekken met hetzelfde nummer die nog bestaan (bv. bewaard bij een vorig evenement). */
  eerder?: { id: string; evenement: string; gemaakt: string; bewaard: boolean; berichten: GesprekBericht[] }[];
  /** AI-voorstel (17-12-2026): alleen bij een WhatsApp-gesprek dat nog niet is ingedeeld, en alleen als het evenement het aan heeft. */
  ai?: AiVoorstel | null;
  /** Bij welk evenement het gesprek hoort. */
  projectId?: string | null;
  /** Alleen in de lijst: het laatste binnengekomen bericht, kort (een nieuw bericht laten opvallen, 17-12-2026). */
  laatsteIn?: { id: string; tijd: string; tekst: string } | null;
};
export type AiVoorstel = {
  id: string; stand: 'bezig' | 'klaar' | 'geen' | 'fout' | 'limiet' | 'uit'; fout: string; model: string; gemaakt: string;
  gebruikt: string | null; berichten: number; verouderd: boolean;
  /** Waar het voorstel over gaat (18-12-2026): een WhatsApp-gesprek, een melding van een meldpagina, later de portolog. */
  bron?: 'whatsapp' | 'meldpagina' | 'porto'; gesprekId?: string | null; meldingId?: string | null; genegeerd?: string | null;
  /** Niet nodig, of een valse melding (grap). */
  genegeerdReden?: 'niet_nodig' | 'vals' | null;
  /** Hoe vaak de meldkamer eerder een melding van dit nummer afwees als vals (laatste 90 dagen). Een feit, geen score. */
  eerderVals?: number;
  voorstel: null | {
    indeling: 'melding' | 'informatie' | 'bericht' | 'routine'; soort: string; soort_naam: string | null; type: string | null;
    plek: string; plek_detail: string; prioriteit: Prio; samenvatting: string; ontbreekt: string[]; vervolgvraag: string;
    dubbel: string; dubbel_reden: string; dubbel_id?: string | null; citaten: { soort: string; plek: string; prioriteit: string };
  };
};
/** Bovenaan de meldingenlijst: open voorstellen, met wie appte of welke melding het is. */
/** De regels van de portolog waarop een portovoorstel steunt (porto.py), als id's met de tekst van nu. */
export type AiPortoRegel = { id: string; begin: string; tekst: string; nagelezen: boolean; roepnamen: string[] };
export type AiOpenVoorstel = AiVoorstel & { wie: string | null; melding: string | null; uitzendingen?: AiPortoRegel[] | null };
export type AiMislukt = { id: string; bron: string; stand: 'geen' | 'uit' | 'limiet'; fout: string | null; gemaakt: string;
  gesprekId: string | null; meldingId: string | null; wie: string | null; melding: string | null };
export type AiOpen = { aan: boolean; voorstellen: AiOpenVoorstel[]; bezig: number; soorten: GesprekSoort[];
  mislukt: AiMislukt[]; whatsapp: { projectId: string; naam: string | null } | null };
export const aiApi = {
  open: (project: string) => vraag<AiOpen>(`/api/sak/ai/voorstellen?project=${project}`),
  /** Per veld: true = zoals voorgesteld, false = laten, of een eigen (ter plekke aangepaste) waarde. */
  overnemen: (id: string, b: { soort?: boolean | string; prioriteit?: boolean | Prio; plek?: boolean | string } = {}) =>
    vraag<MeldingDetail>(`/api/sak/ai/voorstellen/${id}/overnemen`, { method: 'POST', body: JSON.stringify(b) }),
  negeren: (id: string, reden: 'niet_nodig' | 'vals' = 'niet_nodig') =>
    vraag<{ ok: boolean }>(`/api/sak/ai/voorstellen/${id}/negeren`, { method: 'POST', body: JSON.stringify({ reden }) }),
};
export type GesprekSoort = { sleutel: string; naam: string; type: string; standaard_prioriteit: Prio };
export type WhatsappTaakStatus = 'Verstuurd' | 'Opgepakt' | 'Afgerond' | 'Lukt niet' | 'Ingetrokken';
export type WhatsappTaakSoort = 'taak' | 'inzet' | 'dienst';
export type WhatsappTaak = {
  id: string; meldingId: string; titel: string; locatie: string; soort: WhatsappTaakSoort; status: WhatsappTaakStatus; tijden: Record<string, string>;
  gemaakt: string; opdrachtId: string | null; wie: string; groep: string; groepNaam: string; gesprekId: string;
  bericht: GesprekBericht['status'] | null; fout: string | null;
};
export type WhatsappContact = {
  id: string; naam: string; telefoon: string | null; groep: string; groepNaam: string; account: boolean;
  /** "team:<id>" als hij in een groep uit Beheer zit (bijv. via de groepscode). */
  team?: string | null;
  toestemming: { tijd: string; door: string; hoe: 'app' | 'meldkamer' | 'code'; code?: string; groep?: string }; afgemeld: string | null; open: number;
};
/** Zit dit contact in deze groep? Een werkplek ("schoonmaak") of een groep uit Beheer ("team:<id>"). */
export const inGroep = (c: WhatsappContact, g: string) => g.startsWith('team:') ? c.team === g : c.groep === g;
export type WhatsappSjablonen = {
  aanbieder: 'meta' | 'twilio'; kan: boolean; waba: boolean; eigen: string | null;
  sjablonen: { naam: string; uitleg: string; tekst: string; knoppen: string[]; status: string | null; reden: string | null; gecontroleerd: string | null }[];
};
export type Snelknop = { sleutel: string; tekst: string; antwoorden?: string[] };
export type WhatsappStand = {
  aangesloten: boolean; aanbieder?: 'meta' | 'twilio'; sjabloon: boolean; project: { id: string; naam: string } | null;
  bevestiging?: boolean; bevestigingTekst?: string;
  onbemand?: boolean; onbemandTekst?: string;
  statusTeksten?: Record<string, string>; statusStandaard?: Record<string, string>; statusUitleg?: Record<string, string>;
};

export type InformatieUit = { ontvangers: { naam: string; groepNaam: string; status: string; fout: string | null }[]; mislukt: number };
export const gesprekApi = {
  lijst: (project: string | null) =>
    vraag<{ gesprekken: Gesprek[]; snel: Snelknop[]; whatsapp: WhatsappStand; soorten: GesprekSoort[] }>(`/api/sak/gesprekken${project ? `?project=${project}` : ''}`),
  een: (id: string) => vraag<Gesprek>(`/api/sak/gesprekken/${id}`),
  stuur: (id: string, body: { id: string; tekst?: string; snelknop?: string }) =>
    vraag<Gesprek>(`/api/sak/gesprekken/${id}/berichten`, { method: 'POST', body: JSON.stringify(body) }),
  gelezen: (id: string) => vraag<Gesprek>(`/api/sak/gesprekken/${id}/gelezen`, { method: 'POST' }),
  indelen: (id: string, body: { soort: 'melding' | 'informatie' | 'bericht'; melding?: string; type?: string; prioriteit?: Prio; locatie?: string; categorie?: string; ai_voorstel?: string }) =>
    vraag<Gesprek & { melding?: MeldingDetail }>(`/api/sak/gesprekken/${id}/indelen`, { method: 'POST', body: JSON.stringify(body) }),
  sluiten: (id: string) => vraag<Gesprek>(`/api/sak/gesprekken/${id}/sluiten`, { method: 'POST' }),
  heropenen: (id: string) => vraag<Gesprek>(`/api/sak/gesprekken/${id}/heropenen`, { method: 'POST' }),
  bewaren: (id: string, aan: boolean) => vraag<Gesprek>(`/api/sak/gesprekken/${id}/bewaren`, { method: 'POST', body: JSON.stringify({ aan }) }),
  verwijderen: (id: string) => vraag<Gesprek>(`/api/sak/gesprekken/${id}/verwijderen`, { method: 'POST' }),
  whatsapp: () => vraag<WhatsappStand>('/api/sak/whatsapp'),
  koppel: (project: string | null) => vraag<WhatsappStand>('/api/sak/whatsapp', { method: 'PUT', body: JSON.stringify({ project }) }),
  starten: (body: { id: string; project: string; tekst: string; contact?: string; melding?: string; telefoon?: string; naam?: string }) =>
    vraag<Gesprek>('/api/sak/gesprekken', { method: 'POST', body: JSON.stringify(body) }),
  bevestiging: (aan: boolean, tekst: string) =>
    vraag<WhatsappStand>('/api/sak/whatsapp/bevestiging', { method: 'PUT', body: JSON.stringify({ aan, tekst }) }),
  contacten: (project: string) =>
    vraag<{ contacten: WhatsappContact[]; groepen: { id: string; naam: string }[]; whatsapp: WhatsappStand }>(`/api/sak/whatsapp/contacten?project=${project}`),
  contactToevoegen: (body: { id: string; project: string; naam: string; telefoon: string; groep: string; toestemming: boolean }) =>
    vraag<{ contacten: WhatsappContact[]; groepen: { id: string; naam: string }[] }>('/api/sak/whatsapp/contacten', { method: 'POST', body: JSON.stringify(body) }),
  contactAfmelden: (id: string) =>
    vraag<{ contacten: WhatsappContact[]; groepen: { id: string; naam: string }[] }>(`/api/sak/whatsapp/contacten/${id}/afmelden`, { method: 'POST' }),
  taken: (project: string) => vraag<{ taken: WhatsappTaak[] }>(`/api/sak/whatsapp/taken?project=${project}`),
  taakUitzetten: (body: { id: string; project: string; titel: string; locatie: string; melding?: string; contacten: string[]; groepen: string[]; soort?: WhatsappTaakSoort }) =>
    vraag<{ taken: WhatsappTaak[]; meldingId: string }>('/api/sak/whatsapp/taken', { method: 'POST', body: JSON.stringify(body) }),
  taakIntrekken: (id: string) => vraag<{ taken: WhatsappTaak[] }>(`/api/sak/whatsapp/taken/${id}/intrekken`, { method: 'POST' }),
  onbemand: (aan: boolean, tekst: string) =>
    vraag<WhatsappStand>('/api/sak/whatsapp/onbemand', { method: 'PUT', body: JSON.stringify({ aan, tekst }) }),
  statusTeksten: (teksten: Record<string, string>) =>
    vraag<WhatsappStand>('/api/sak/whatsapp/statusteksten', { method: 'PUT', body: JSON.stringify({ teksten }) }),
  informatie: (body: { id: string; project: string; tekst: string; contacten: string[]; groepen: string[] }) =>
    vraag<InformatieUit>('/api/sak/whatsapp/informatie', { method: 'POST', body: JSON.stringify(body) }),
  sjablonen: () => vraag<WhatsappSjablonen>('/api/sak/whatsapp/sjablonen'),
  sjablonenVernieuwen: () => vraag<WhatsappSjablonen>('/api/sak/whatsapp/sjablonen/vernieuwen', { method: 'POST' }),
  sjablonenAanvragen: () => vraag<WhatsappSjablonen>('/api/sak/whatsapp/sjablonen/aanvragen', { method: 'POST' }),
};

/** Het contactformulier op de voorpagina gebruikt hetzelfde adres als de
 *  publieke site: de beheerder leest het in Beheer → Website. */
export const contact = {
  versturen: (b: { naam: string; organisatie: string; email: string; telefoon: string; bericht: string }) =>
    vraag<{ ok: true }>('/api/contact', post({ ...b, rol: '' })),
};

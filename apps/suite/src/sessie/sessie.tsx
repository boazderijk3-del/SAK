// De sessie zit achter een INTERFACE, niet achter een directe aanroep.
//
// Reden: inloggen wordt eigen accounts met TOTP (beslissingen.md #1) en komt
// straks van de API. Tot die tijd draait er een nepversie. Door nu al door een
// interface te praten, is dat later een andere implementatie en niet een
// verbouwing van elk scherm.
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { SESSIES, type Programma } from '../seed';

export type Gebruiker = {
  naam: string;
  email: string;
  initialen: string;
  /** Een programma zonder rol verschijnt NIET op de keuze en niet in de
   *  wisselaar (suite/00-suite-start.md). Daarom rollen per programma. */
  rollen: Partial<Record<Programma, string>>;
  /** ISO-tijd. null in de nepversie: daar toont het scherm de voorbeeldtekst. */
  wachtwoordGewijzigd?: string | null;
  /** Hooguit één account (ruimte.py): richt ruimtes in, noodtoegang. */
  superadmin?: boolean;
};

export type ApparaatSessie = { id: string; apparaat: string; meta: string; huidig: boolean };

export type InlogFout = 'leeg' | 'onjuist' | 'storing';

/** "Onthoud mij op dit apparaat": wie hier onthouden is (alleen naam en adres). */
export type Onthouden = { naam: string; email: string };
export type OnthoudenApparaat = { id: string; apparaat: string; meta: string; huidig: boolean };

export type Sessie = {
  gebruiker: Gebruiker | null;
  /** null = nog niet bepaald. Belangrijk: dat is iets anders dan "niet
   *  ingelogd". Een scherm dat die twee door elkaar haalt stuurt je naar het
   *  inlogscherm terwijl je sessie nog aan het laden is. */
  bezig: boolean;
  /** 'leeg' = invoer klopt niet (spec: "Vul je e-mailadres en wachtwoord in.").
   *  'onjuist' = de server zegt nee. 'storing' = de server is niet bereikt.
   *  Die laatste twee NIET samenvoegen: een storing mag er nooit uitzien als
   *  "je wachtwoord klopt niet" (regel 2 uit CLAUDE.md). */
  inloggen: (email: string, wachtwoord: string) => Promise<'twofa' | 'klaar' | InlogFout>;
  /** `onthouden`: na deze volledige login alleen nog de code op dit apparaat. */
  codeBevestigen: (code: string, onthouden?: boolean) => Promise<'goed' | InlogFout>;
  /** Wie op dit apparaat onthouden is, of null. Een storing geeft ook null:
   *  dan gewoon inloggen met het wachtwoord, dat werkt altijd. */
  onthouden: () => Promise<Onthouden | null>;
  /** Inloggen op een onthouden apparaat: alleen de code. 'vergeten' = het
   *  apparaat telt niet meer (verlopen, vergeten, wachtwoord gewijzigd). */
  codeOnthouden: (code: string) => Promise<'goed' | 'vergeten' | InlogFout>;
  /** Dit apparaat vergeten, ook zonder in te loggen. */
  ditApparaatVergeten: () => Promise<void>;
  /** Accountscherm. Gooit bij een storing (drie standen). */
  apparaten: () => Promise<OnthoudenApparaat[]>;
  /** Eén apparaat vergeten, of 'alle'. */
  apparaatVergeten: (id: string) => Promise<void>;
  /** Voorbeeldadres in het veld: alleen in de nepversie (spec, S2). */
  voorbeeldEmail: string;
  /** SSO-knop alleen tonen als SSO is ingesteld (suite/00-suite-start.md). */
  ssoBeschikbaar: boolean;
  ssoInloggen: () => Promise<void>;
  uitloggen: () => void;
  /** Actieve sessies voor het accountscherm. Gooit bij een storing: het
   *  scherm toont dan "stuk", niet een lege lijst. */
  sessies: () => Promise<ApparaatSessie[]>;
  sessieAfmelden: (id: string) => Promise<void>;
};

const NEP_GEBRUIKER: Gebruiker = {
  naam: 'M. de Vries',
  email: 'm.devries@voorbeeld.nl',
  initialen: 'MV',
  rollen: { phylax: 'onderzoeker', sak: 'meldkamer' },
};

const Ctx = createContext<Sessie | null>(null);

/** ALLEEN TIJDENS ONTWIKKELEN. `?tweak-rollen=sak` logt je in met alleen een
 *  SAK-rol, zodat acceptatietest S4 ("ik heb alleen een SAK-rol: dan zie ik de
 *  Phylax-kaart niet") echt te toetsen is.
 *
 *  De prototypes in het pakket doen dit ook, met tweaks als `startLocked` en
 *  `offline`. In de productiebouw bestaat dit niet: `import.meta.env.DEV` is
 *  dan false en de hele tak valt weg bij het bundelen. */
function tweakRollen(): Gebruiker['rollen'] | null {
  if (!import.meta.env.DEV) return null;
  const t = new URLSearchParams(window.location.search).get('tweak-rollen');
  if (!t) return null;
  const uit: Gebruiker['rollen'] = {};
  if (t.includes('phylax')) uit.phylax = 'onderzoeker';
  if (t.includes('sak')) uit.sak = 'meldkamer';
  return uit;
}

/** Welke uitvoering: in de productiebouw de echte API, tijdens ontwikkelen
 *  (en dus in de acceptatietests S1-S7) de nepversie. `VITE_SESSIE=api`
 *  dwingt de echte af, bv. lokaal tegen services/api. */
const GEBRUIK_API = (import.meta.env.VITE_SESSIE ?? (import.meta.env.PROD ? 'api' : 'nep')) === 'api';

export function SessieProvider({ children }: { children: ReactNode }) {
  return GEBRUIK_API ? <ApiSessie>{children}</ApiSessie> : <NepSessie>{children}</NepSessie>;
}

/** Nepversie van een onthouden apparaat: in localStorage, zodat de schermen
 *  ook zonder API te zien en te testen zijn. De echte staat in een HttpOnly-koekje. */
const NEP_ONTHOUDEN = 'sak-nep-onthouden';
function nepOnthouden(): Onthouden | null {
  try { return JSON.parse(localStorage.getItem(NEP_ONTHOUDEN) ?? 'null'); } catch { return null; }
}

function NepSessie({ children }: { children: ReactNode }) {
  const [gebruiker, setGebruiker] = useState<Gebruiker | null>(null);
  const [wacht, setWacht] = useState<Gebruiker | null>(null);

  const waarde: Sessie = {
    gebruiker,
    bezig: false,
    voorbeeldEmail: 'm.devries@voorbeeld.nl',
    async onthouden() { return nepOnthouden(); },
    async codeOnthouden(code) {
      const o = nepOnthouden();
      if (!o) return 'vergeten';
      if (!/^\d{6}$/.test(code)) return 'leeg';
      setGebruiker({ ...NEP_GEBRUIKER, email: o.email, rollen: tweakRollen() ?? NEP_GEBRUIKER.rollen });
      return 'goed';
    },
    async ditApparaatVergeten() { localStorage.removeItem(NEP_ONTHOUDEN); },
    async apparaten() {
      const o = nepOnthouden();
      return o ? [{ id: 'nep', apparaat: 'Deze browser', meta: 'dit apparaat · nog 30 dagen', huidig: true }] : [];
    },
    async apparaatVergeten() { localStorage.removeItem(NEP_ONTHOUDEN); },
    ssoBeschikbaar: true,
    async inloggen(email, wachtwoord) {
      if (!/^\S+@\S+\.\S+$/.test(email) || !wachtwoord) return 'leeg';
      // Nepversie: tweestaps staat aan. De echte API bepaalt dit straks.
      setWacht({ ...NEP_GEBRUIKER, email, initialen: initialenUit(NEP_GEBRUIKER.naam),
                 rollen: tweakRollen() ?? NEP_GEBRUIKER.rollen });
      return 'twofa';
    },
    async codeBevestigen(code, onthouden) {
      if (!/^\d{6}$/.test(code)) return 'leeg';
      const g = wacht ?? NEP_GEBRUIKER;
      if (onthouden) localStorage.setItem(NEP_ONTHOUDEN, JSON.stringify({ naam: g.naam, email: g.email }));
      setGebruiker(g);
      setWacht(null);
      return 'goed';
    },
    async ssoInloggen() { setGebruiker(NEP_GEBRUIKER); },
    uitloggen() { setGebruiker(null); setWacht(null); },
    async sessies() {
      return SESSIES.map(x => ({ id: x.apparaat, apparaat: x.apparaat, meta: x.meta, huidig: x.huidig }));
    },
    async sessieAfmelden() { /* nepversie */ },
  };
  return <Ctx.Provider value={waarde}>{children}</Ctx.Provider>;
}

type ApiGebruiker = { naam: string; email: string; rollen: Gebruiker['rollen']; wachtwoordGewijzigd: string | null; superadmin?: boolean };
type ApiSessieRij = { id: string; apparaat: string; ip: string; laatstActief: string; huidig: boolean };
type ApiApparaat = { id: string; apparaat: string; ip: string; sinds: string; verloopt: string; laatstGebruikt: string | null; huidig: boolean };

/** "nog 29 dagen", "nog 3 uur": hoe lang een onthouden apparaat nog telt. */
export function nogGeldig(iso: string, nu = Date.now()): string {
  const s = Math.max(0, (new Date(iso).getTime() - nu) / 1000);
  if (s < 86400) { const u = Math.max(1, Math.floor(s / 3600)); return `nog ${u} uur`; }
  const d = Math.floor(s / 86400); return `nog ${d} ${d === 1 ? 'dag' : 'dagen'}`;
}

/** "nu", "12 min geleden", "2 uur geleden", "3 dagen geleden". */
export function geleden(iso: string, nu = Date.now()): string {
  const s = Math.max(0, (nu - new Date(iso).getTime()) / 1000);
  if (s < 120) return 'nu';
  if (s < 3600) return `${Math.floor(s / 60)} min geleden`;
  if (s < 86400) { const u = Math.floor(s / 3600); return `${u} uur geleden`; }
  const d = Math.floor(s / 86400); return `${d} ${d === 1 ? 'dag' : 'dagen'} geleden`;
}

function naarGebruiker(g: ApiGebruiker): Gebruiker {
  return { ...g, initialen: initialenUit(g.naam) };
}

async function post(pad: string, body?: unknown): Promise<Response | null> {
  try {
    return await fetch(pad, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    return null; // netwerk weg: dat is een storing, geen "nee"
  }
}

const LAATSTE = 'sak-laatste-gebruiker';
/** Alles wat de app op dit toestel bewaart voor slecht bereik. */
function laatste(): Gebruiker | null {
  try { return JSON.parse(localStorage.getItem(LAATSTE) ?? 'null'); } catch { return null; }
}
function wisToestel() {
  for (const k of [LAATSTE, 'sak-wachtrij', 'sak-wachtrij-mislukt', 'sak-mobiel-ik', 'sak-mobiel-stand', 'sak-mobiel-berichten']) localStorage.removeItem(k);
}

function ApiSessie({ children }: { children: ReactNode }) {
  const [gebruiker, setGebruiker] = useState<Gebruiker | null>(null);
  const [bezig, setBezig] = useState(true);

  useEffect(() => {
    // Bestaat er al een sessie (koekje)? Tot dat antwoord er is: bezig.
    // Geen bereik (of een storing) is geen "niet ingelogd": dan de laatst bekende
    // gebruiker, zodat de app opent en zelf zegt dat er geen verbinding is. De
    // server beslist nog steeds bij elke aanvraag; dit is alleen het scherm.
    fetch('/api/auth/ik', { credentials: 'same-origin' })
      .then(r => { if (r.status >= 500) throw new Error('storing'); return r.ok ? r.json() : { gebruiker: null }; })
      .then((d: { gebruiker: ApiGebruiker | null }) => {
        const g = d.gebruiker ? naarGebruiker(d.gebruiker) : null;
        // Een ander account op dit toestel: niets van de vorige meenemen.
        if (!g || laatste()?.email !== g.email) wisToestel();
        if (g) localStorage.setItem(LAATSTE, JSON.stringify(g));
        setGebruiker(g);
      })
      .catch(() => setGebruiker(laatste()))
      .finally(() => setBezig(false));
  }, []);

  function binnen(g: ApiGebruiker) {
    setGebruiker(naarGebruiker(g));
    // Opnieuw ingelogd na een verlopen sessie: de wachtrij van dezelfde persoon blijft staan.
    if (laatste()?.email !== g.email) wisToestel();
    localStorage.setItem(LAATSTE, JSON.stringify(naarGebruiker(g)));
  }

  const waarde: Sessie = {
    gebruiker,
    bezig,
    voorbeeldEmail: '',
    async onthouden() {
      try {
        const r = await fetch('/api/auth/vertrouwd', { credentials: 'same-origin' });
        if (!r.ok) return null;
        return (await r.json() as { account: Onthouden | null }).account;
      } catch { return null; }
    },
    async codeOnthouden(code) {
      if (!/^\d{6}$/.test(code)) return 'leeg';
      const r = await post('/api/auth/vertrouwd/code', { code });
      if (!r) return 'storing';
      if (r.status === 401) {
        const d = await r.json().catch(() => null) as { detail?: { vergeten?: boolean } } | null;
        return d?.detail?.vergeten ? 'vergeten' : 'onjuist';
      }
      if (!r.ok) return 'storing';
      binnen((await r.json() as { gebruiker: ApiGebruiker }).gebruiker);
      return 'goed';
    },
    async ditApparaatVergeten() {
      await fetch('/api/auth/vertrouwd', { method: 'DELETE', credentials: 'same-origin' }).catch(() => undefined);
    },
    async apparaten() {
      const r = await fetch('/api/auth/apparaten', { credentials: 'same-origin' });
      if (!r.ok) throw new Error(`apparaten: ${r.status}`);
      const d = await r.json() as { apparaten: ApiApparaat[] };
      return d.apparaten.map(x => ({
        id: x.id, apparaat: x.apparaat, huidig: x.huidig,
        meta: [x.huidig ? 'dit apparaat' : '', x.ip,
               x.laatstGebruikt ? `gebruikt ${geleden(x.laatstGebruikt)}` : `onthouden ${geleden(x.sinds)}`,
               nogGeldig(x.verloopt)].filter(Boolean).join(' · '),
      }));
    },
    async apparaatVergeten(id) {
      const r = await fetch(`/api/auth/apparaten/${id}`, { method: 'DELETE', credentials: 'same-origin' });
      if (!r.ok) throw new Error(`vergeten: ${r.status}`);
    },
    ssoBeschikbaar: false,
    async inloggen(email, wachtwoord) {
      if (!/^\S+@\S+\.\S+$/.test(email) || !wachtwoord) return 'leeg';
      const r = await post('/api/auth/inloggen', { email, wachtwoord });
      if (!r) return 'storing';
      if (r.status === 401) return 'onjuist';
      if (!r.ok) return 'storing';
      return 'twofa';
    },
    async codeBevestigen(code, onthouden) {
      if (!/^\d{6}$/.test(code)) return 'leeg';
      const r = await post('/api/auth/code', { code, onthouden: !!onthouden });
      if (!r) return 'storing';
      if (r.status === 401) return 'onjuist';
      if (!r.ok) return 'storing';
      binnen((await r.json() as { gebruiker: ApiGebruiker }).gebruiker);
      return 'goed';
    },
    async ssoInloggen() { /* geen SSO ingesteld; de knop staat er dan ook niet */ },
    uitloggen() {
      setGebruiker(null);
      wisToestel();
      void post('/api/auth/uitloggen');
    },
    async sessies() {
      const r = await fetch('/api/auth/sessies', { credentials: 'same-origin' });
      if (!r.ok) throw new Error(`sessies: ${r.status}`);
      const d = await r.json() as { sessies: ApiSessieRij[] };
      // Plaats (zoals "Utrecht" in de spec) vraagt een geo-opzoeking op het
      // ip-adres; die is er nog niet. Liever geen plaats dan een verzonnen.
      return d.sessies.map(x => ({
        id: x.id, apparaat: x.apparaat, huidig: x.huidig,
        meta: [x.huidig ? 'deze sessie' : '', x.ip, geleden(x.laatstActief)].filter(Boolean).join(' · '),
      }));
    },
    async sessieAfmelden(id) {
      const r = await fetch(`/api/auth/sessies/${id}`, { method: 'DELETE', credentials: 'same-origin' });
      if (!r.ok) throw new Error(`afmelden: ${r.status}`);
    },
  };
  return <Ctx.Provider value={waarde}>{children}</Ctx.Provider>;
}

export function useSessie(): Sessie {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSessie buiten SessieProvider — de schil ontbreekt');
  return s;
}

/** Initialen uit de NAAM, niet uit het e-mailadres.
 *
 *  Eerst leidde ik ze af uit het adres: m.devries@... gaf "MD", terwijl de
 *  spec "MV" toont. Nederlandse achternamen hebben tussenvoegsels, en die
 *  horen er niet in: "M. de Vries" is MV, "Boaz de Rijk" is BR.
 *  Eerste letter van het eerste woord + eerste letter van het LAATSTE woord
 *  doet dat zonder een lijst met tussenvoegsels bij te houden. */
export function initialenUit(naam: string): string {
  const woorden = naam.replace(/\./g, ' ').split(/\s+/).filter(Boolean);
  if (!woorden.length) return 'XX';
  const eerste = woorden[0][0];
  const laatste = woorden[woorden.length - 1][0];
  return (eerste + (woorden.length > 1 ? laatste : '')).toUpperCase();
}

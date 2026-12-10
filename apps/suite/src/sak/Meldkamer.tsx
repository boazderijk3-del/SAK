// SAK Meldkamer: meldingen. Opmaak letterlijk uit docs/handoff/sak/specs/SAK Meldkamer.md
// (bindend); kleuren en teksten uit de logica van prototype/SAK Meldkamer.dc.html.
//
// Wat hier (nog) NIET staat, staat er bewust niet: zoeken, incidenten, BOLO,
// sancties, register, omzetten naar incident. Berichten staan in een eigen
// paneel (Berichten.tsx), de hulpknoppen van personeel komen als melding binnen.
// Een knop die niets doet is erger dan een knop die er niet is.
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { inc, type Uitvraag } from './incident-api';
import { Uitvragen } from './Uitvraag';
import { useSessie } from '../sessie/sessie';
import { TSC, UitgezetNaar } from './Uitzetten';
import { Registreren } from './Registreren';
import { Link } from 'react-router-dom';
import { api, ApiFout, duur, gesprekApi, geleden, getiktBinnen, tijdSec, useStroom, wanneer, type Afloop, type Bericht, type Berichtenstand, type Melding, type Samenvoeging, type Categorie, type MeldingDetail, type Herkomst, type Opdrachtgever, type OpdrachtStatus, type Personeelslid, type Prio } from './api';
import { BerichtenPaneel, type Ontvanger } from './Berichten';
import { GesprekBlok, GesprekkenPaneel } from './Gesprek';

import { uuid7 } from './uuid7';
import { useGeluid } from './geluid';

const MEDISCH = '#5cc8ff';
// Taken (komen met uitzetten) worden grijs: #8a949e.
const TY: Record<string, [string, string]> = {
  Vechtpartij: ['sports_mma', '#ff5f57'], Agressie: ['report', '#ff9f43'], Onwel: ['medical_services', MEDISCH],
  'Onveilige situatie': ['warning', '#f2d64b'], 'Verdachte situatie': ['visibility', '#e6e9ec'],
  Diefstal: ['local_mall', '#c792ea'], Overlast: ['campaign', '#9aa4ad'], Overig: ['flag', '#9aa4ad'],
  // Hulpknoppen van personeel (Boaz, 08-12-2026).
  Assistentie: ['e911_emergency', '#ff5f57'], Sanitair: ['wc', '#9aa4ad'],
};
/** Assistentie neemt de kleur van de knop (P1 rood, P2 oranje, P3 groen). */
const typeIcoon = (m: { type: string; prioriteit: string }): [string, string] =>
  m.type === 'Assistentie' ? [TY.Assistentie[0], PRC[m.prioriteit]] : (TY[m.type] ?? TY.Overig);
/** Een lijst uit het logboek als tekst. De tijdlijn rekent ALLE soorten uit voor elke
 *  regel, dus dit mag nooit vallen over een veld dat bij een andere soort iets anders is. */
const lijst = (v: unknown) => Array.isArray(v) ? v.join(', ') : String(v ?? '');
const KNOPNAAM: Record<string, string> = { rood: 'rood (spoed)', oranje: 'oranje (assistentie)', groen: 'groen (hulp)', sanitair: 'sanitair', ehbo: 'EHBO' };
// Kleuren besloten door Boaz (08-12-2026), in plaats van prototype en 02-ontwerp:
// P1 rood, P2 oranje, P3 groen, medisch blauw, taken grijs. Blauw is dus
// alleen nog voor medisch; "In behandeling" en "Verdachte situatie" zijn neutraal.
const PRC: Record<string, string> = { P1: '#ff5f57', P2: '#ff9f43', P3: '#4fd18b' };
const NEUTRAAL = '#c9d1d9';
/** De kleur van de rand links: medisch is altijd blauw, anders de prioriteit. */
// Blauw blijft medisch, taken zijn grijs (Boaz, 08-12-2026).
const isMedisch = (m: { type: string; soort?: string }) => m.type === 'Onwel' || m.soort === 'hulp-ehbo';
const randKleur = (m: { type: string; prioriteit: string; soort?: string }) => isMedisch(m) ? MEDISCH : m.type === 'Taak' ? '#8a949e' : PRC[m.prioriteit];
const RST: Record<string, string> = {
  Nieuw: '#f2d64b', Open: '#f2d64b', 'In behandeling': NEUTRAAL, Omgezet: '#8a949e', Opgelost: '#4fd18b', Afgewezen: '#5b646d', Samengevoegd: '#5b646d',
};
const isOpen = (m: Melding) => m.status === 'Nieuw' || m.status === 'In behandeling';
const MF: Record<string, [string, (m: Melding) => boolean]> = {
  open: ['Open', isOpen],
  publiek: ['Publiek', m => m.bron === 'publiek' && isOpen(m)],
  onveilig: ['Onveilig', m => m.type === 'Onveilige situatie'],
  alle: ['Alle', () => true],
};

const ms = (size: number, extra: CSSProperties = {}): CSSProperties =>
  ({ fontFamily: "'Material Symbols Sharp'", fontSize: size, lineHeight: 1, fontFeatureSettings: "'liga'", ...extra });
const Icoon = ({ n, s, st }: { n: string; s: number; st?: CSSProperties }) =>
  <span aria-hidden="true" style={ms(s, st)}>{n}</span>;

const waar = (m: Melding) => m.locatie || 'Locatie onbekend';

// Volgorde "belangrijkst eerst" (audit punt 3), zoals de wachtrij van een meldkamersysteem:
// eerst prioriteit, dan hoe vaak het gemeld is, dan wie het langst wacht. Wat door
// VEEL of meer meldingen samen gemeld is, staat één prioriteit hoger in de lijst (niet in
// de melding zelf) en zegt dat er ook bij. Geen score: elke stap is te zien.
export const VEEL = 3;
const PRIO_N: Record<string, number> = { P1: 0, P2: 1, P3: 2 };
const veel = (m: Melding) => (m.aantal ?? 1) >= VEEL;
const rang = (m: Melding) => Math.max(0, (PRIO_N[m.prioriteit] ?? 2) - (veel(m) && m.prioriteit !== 'P1' ? 1 : 0));
const opBelang = (a: Melding, b: Melding) =>
  rang(a) - rang(b) || (b.aantal ?? 1) - (a.aantal ?? 1) || a.tijd.localeCompare(b.tijd);
const doorTekst = (m: Melding) => m.bron === 'publiek' ? (m.melder ? 'Publiek · ' + m.melder : 'Publiek · anoniem') : (m.door ?? 'Meldkamer');

type Nood = { sleutel: string; naam: string; waar: string; extra: string; spoed: boolean; ehbo: boolean; opgepakt: string | null; meldingen: Melding[] };
/** Open hulpvragen rood en EHBO, één regel per persoon. Niet opgepakt eerst, dan de oudste.
 *  "Opgepakt" alleen als ALLES van die persoon in behandeling is. */
function noodPerPersoon(lijst: Melding[]): Nood[] {
  const per = new Map<string, Melding[]>();
  for (const m of lijst) {
    if (!isOpen(m) || (m.soort !== 'hulp-rood' && m.soort !== 'hulp-ehbo')) continue;
    const k = m.doorId ?? m.door ?? m.id;
    per.set(k, [...(per.get(k) ?? []), m]);
  }
  const uit: Nood[] = [...per.entries()].map(([k, ms]) => {
    const nieuw = ms.filter(m => m.status === 'Nieuw');
    const extra = [...new Set(ms.map(m => m.tekst).filter(t => t && !['Met spoed hulp nodig', 'EHBO nodig'].includes(t)))].join(' · ');
    return {
      sleutel: k, naam: ms[0].door ?? 'Personeel', waar: [...new Set(ms.map(waar))].join(', '), extra,
      spoed: ms.some(m => m.soort === 'hulp-rood'), ehbo: ms.some(m => m.soort === 'hulp-ehbo'),
      opgepakt: nieuw.length ? null : [...new Set(ms.map(m => m.inBehandeling?.naam).filter(Boolean))].join(', ') || 'in behandeling',
      meldingen: ms,   // lijst is nieuwste eerst
    };
  });
  const oudste = (n: Nood) => n.meldingen[n.meldingen.length - 1].tijd;
  return uit.sort((a, b) => Number(!!a.opgepakt) - Number(!!b.opgepakt) || oudste(a).localeCompare(oudste(b)));
}

export function Meldkamer() {
  const { gebruiker } = useSessie();
  const [zoek, setZoek] = useSearchParams();
  const keuze = zoek.get('project') ?? 'all';           // 'all' | 'o:<id>' | <project-id>
  const gekozen = zoek.get('m');
  const filter = zoek.get('filter') ?? 'open';
  const volgorde = zoek.get('volgorde') ?? 'belang';   // 'belang' | 'tijd'
  const zet = (k: string, v: string | null) => setZoek(z => { const n = new URLSearchParams(z); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });

  const [ogs, setOgs] = useState<Opdrachtgever[] | null>(null);
  const [lijst, setLijst] = useState<Melding[] | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [nu, setNu] = useState(Date.now());

  const laad = useCallback(() => {
    const f = keuze === 'all' ? {} : keuze.startsWith('o:') ? { opdrachtgever: keuze.slice(2) } : { project: keuze };
    api.meldingen(f).then(l => { setLijst(l); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  }, [keuze]);
  const [verversDetail, setVerversDetail] = useState(0);

  // Berichten horen bij één evenement.
  const projectId = keuze !== 'all' && !keuze.startsWith('o:') ? keuze : null;
  const [berOpen, setBerOpen] = useState(() => localStorage.getItem('sak-berichten-open') === '1');
  const [gesOpen, setGesOpen] = useState(false);
  const [gesNieuw, setGesNieuw] = useState(0);
  const [berichten, setBerichten] = useState<Bericht[] | null>(null);
  const [samen, setSamen] = useState<Samenvoeging[]>([]);
  const [personeel, setPersoneel] = useState<Personeelslid[]>([]);
  const [berFout, setBerFout] = useState<string | null>(null);
  const [berBezig, setBerBezig] = useState(false);
  const gezienSleutel = 'sak-mk-berichten-gezien:' + (projectId ?? '');
  const [berGezien, setBerGezien] = useState('');
  useEffect(() => { setBerGezien(localStorage.getItem(gezienSleutel) ?? ''); }, [gezienSleutel]);
  const laadBerichten = useCallback(() => {
    if (!projectId) { setBerichten(null); return; }
    api.berichten(projectId).then(b => { setBerichten(b.berichten); setSamen(b.samenvoegingen); setBerFout(null); }).catch((e: ApiFout) => setBerFout(e.message));
    api.personeel(projectId).then(setPersoneel).catch(() => {});
  }, [projectId]);
  useEffect(laadBerichten, [laadBerichten]);
  useEffect(() => { localStorage.setItem('sak-berichten-open', berOpen ? '1' : '0'); }, [berOpen]);
  const ongelezen = (berichten ?? []).filter(b => !b.vanMeldkamer && b.tijd > berGezien).length;
  useEffect(() => {
    if (!berOpen || !berichten?.length) return;
    const laatst = berichten[0].tijd;
    if (laatst > berGezien) { setBerGezien(laatst); localStorage.setItem(gezienSleutel, laatst); }
  }, [berOpen, berichten, berGezien, gezienSleutel]);
  async function berDoe(f: () => Promise<Berichtenstand>): Promise<boolean> {
    setBerBezig(true);
    try { const b = await f(); setBerichten(b.berichten); setSamen(b.samenvoegingen); setBerFout(null); return true; }
    catch (e) { setBerFout((e as ApiFout).message); return false; }
    finally { setBerBezig(false); }
  }
  // Een reactie in een draad: de server stuurt hem naar wie de draad aangaat, de keuze "Aan" telt dan niet.
  const stuurBericht = (o: Ontvanger, tekst: string, prioriteit: Prio | null, antwoordOp: string | null = null, media: string[] = []) =>
    projectId ? berDoe(() => api.stuurBericht({ id: uuid7(), project: projectId, ...(antwoordOp ? { aan: 'iedereen' as const, aanId: null } : o), tekst, prioriteit, antwoordOp, media })) : Promise.resolve(false);

  const verbonden = useStroom(soort => {
    if (soort === 'bericht') { laadBerichten(); return; }
    if (soort === 'hallo') laadBerichten();
    laad(); setVerversDetail(x => x + 1);
  }, '/api/sak/stroom', ['melding', 'bericht']);
  // Ongelezen in gesprekken (melders, WhatsApp): op de knop links, ook als het paneel dicht is.
  useEffect(() => {
    if (!projectId) { setGesNieuw(0); return; }
    gesprekApi.lijst(projectId).then(d => setGesNieuw(d.gesprekken.reduce((n, g) => n + g.ongelezen, 0))).catch(() => {});
  }, [projectId, verversDetail]);

  useEffect(() => { api.projecten().then(setOgs).catch((e: ApiFout) => setFout(e.message)); }, []);
  useEffect(laad, [laad]);
  useEffect(() => { const t = setInterval(() => setNu(Date.now()), 30_000); return () => clearInterval(t); }, []);

  const openN = lijst?.filter(isOpen).length ?? 0;
  const pubN = lijst?.filter(m => m.bron === 'publiek' && m.status === 'Nieuw').length ?? 0;
  // Een hulpknop rood of EHBO die nog open staat: bovenaan, niet te missen. Eén balk
  // per persoon (audit punt 14): drie keer drukken in paniek, of rood én EHBO, is
  // één mens die hulp nodig heeft. Opgepakt blijft de balk staan, maar rustig.
  const nood = useMemo(() => noodPerPersoon(lijst ?? []), [lijst]);
  const noodNieuw = nood.filter(n => !n.opgepakt).length;
  useEffect(() => { document.title = (noodNieuw ? '(SPOED) ' : '') + (pubN ? `(${pubN}) ` : '') + 'SAK · Meldkamer'; }, [pubN, noodNieuw]);
  const geluid = useGeluid(lijst);
  const [oppakFout, setOppakFout] = useState<string | null>(null);
  async function oppakken(n: Nood) {
    setOppakFout(null);
    // Alles van deze persoon dat nog niemand had, in één klik. Een 409 is "al opgepakt".
    for (const m of n.meldingen.filter(x => x.status === 'Nieuw')) {
      try { await api.behandelen(m.id); }
      catch (e) { if ((e as ApiFout).status !== 409) setOppakFout((e as ApiFout).message); }
    }
    laad(); zet('m', n.meldingen[0].id);
  }

  const rijen = useMemo(() => {
    const r = (lijst ?? []).filter(MF[filter]?.[1] ?? MF.open[1]);
    return volgorde === 'belang' && filter !== 'alle' ? [...r].sort(opBelang) : r;
  }, [lijst, filter, volgorde]);
  const projectPad = useMemo(() => {
    const p = ogs?.flatMap(o => o.projecten).find(p => p.id === keuze);
    return p?.pad ?? ogs?.[0]?.projecten[0]?.pad ?? null;
  }, [ogs, keuze]);

  // "+ Melding" hoort bij één evenement: de categorieën zijn per opdrachtgever.
  const isProject = keuze !== 'all' && !keuze.startsWith('o:');
  const [melden, setMelden] = useState<{ categorieen: Categorie[]; plekken: string[] } | null>(null);
  function openMelden() {
    api.dashboard(keuze).then(d => setMelden({ categorieen: d.categorieen, plekken: d.plekken })).catch((e: ApiFout) => setFout(e.message));
  }

  // Een storing ziet er nooit uit als een lege lijst (CLAUDE.md, regel 2).
  const stuk = fout !== null || (lijst !== null && !verbonden);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', minHeight: 52, flex: 'none', padding: '8px 14px', borderBottom: '1px solid #232a31', background: '#0d1013', position: 'relative', zIndex: 5 }}>
        <a href="/" title="Wissel van programma" style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '4px 6px', margin: '-4px -6px', color: 'inherit', textDecoration: 'none' }}>
          <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: '#f2b33d', letterSpacing: '.06em' }}>SAK</span>
          <span style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: '#8a949e' }}>Meldkamer</span>
          <Icoon n="expand_more" s={18} st={{ color: '#8a949e', alignSelf: 'center' }} />
        </a>
        <select value={keuze} onChange={e => zet('project', e.target.value === 'all' ? null : e.target.value)} aria-label="Project"
          style={{ background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, maxWidth: 260 }}>
          <option value="all">Alle opdrachtgevers</option>
          {ogs?.map(o => [
            <option key={o.id} value={'o:' + o.id}>{o.naam + ' · alles'}</option>,
            ...o.projecten.map(p => <option key={p.id} value={p.id}>{'— ' + p.naam}</option>),
          ])}
        </select>
        {/* Spec: operatorkeuze. Met eigen accounts IS de ingelogde gebruiker de operator. */}
        <select value="ik" disabled title="Wie bedient de meldkamer: wordt bij elke handeling vastgelegd"
          style={{ background: '#0a0c0e', border: '1px solid #2c343c', color: '#c3cad1', padding: '6px 8px', fontSize: 13, maxWidth: 200 }}>
          <option value="ik">{'Dienst: ' + (gebruiker?.naam ?? '')}</option>
        </select>
        <div style={{ flex: '1 1 220px' }} />
        {([[openN, 'open meldingen', '#f2d64b', '#2c343c', 'open'],
           [pubN, 'publiek nieuw', pubN ? '#c792ea' : '#8a949e', pubN ? '#c792ea' : '#2c343c', 'publiek']] as const).map(([n, label, col, bd, f]) => (
          <button key={label} onClick={() => zet('filter', f)} title={label}
            style={{ display: 'flex', alignItems: 'center', gap: 6, border: `1px solid ${bd}`, background: 'transparent', color: col, padding: '5px 9px', cursor: 'pointer', fontSize: 12, whiteSpace: 'nowrap' }}>
            <span style={{ font: "700 14px 'JetBrains Mono',monospace" }}>{lijst ? n : '–'}</span>
            {label}
          </button>
        ))}
        <button onClick={geluid.wissel} aria-pressed={geluid.aan} aria-label={geluid.aan ? 'Geluid uitzetten' : 'Geluid aanzetten'}
          title={!geluid.aan ? 'Geluid staat uit' : geluid.toegestaan ? 'Geluid bij SPOED, EHBO en nieuwe publieke meldingen' : 'Klik ergens op de pagina om geluid toe te staan'}
          style={{ display: 'flex', alignItems: 'center', gap: 5, border: `1px solid ${geluid.aan && !geluid.toegestaan ? '#f2b33d' : '#2c343c'}`, background: 'transparent', color: !geluid.aan ? '#8a949e' : geluid.toegestaan ? '#c3cad1' : '#f2b33d', padding: '5px 8px', cursor: 'pointer', fontSize: 12 }}>
          <Icoon n={geluid.aan ? 'volume_up' : 'volume_off'} s={18} />
          {!geluid.aan ? 'Geluid uit' : geluid.toegestaan ? 'Geluid aan' : 'Klik voor geluid'}
        </button>
        <button onClick={() => window.open(location.pathname + location.search, 'sak-scherm-2', 'width=1920,height=1080')}
          title="Open een tweede venster (blijft gesynchroniseerd)"
          style={{ border: '1px solid #2c343c', background: 'transparent', color: '#c3cad1', padding: 6, cursor: 'pointer' }}>
          <Icoon n="open_in_new" s={18} />
        </button>
      </header>

      {stuk && (
        <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', background: 'rgba(255,95,87,.12)', borderBottom: '1px solid #ff5f57', color: '#ff5f57', fontSize: 13, flex: 'none' }}>
          <Icoon n="wifi_off" s={18} />
          <span style={{ font: "700 12px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase' }}>Verbinding kwijt</span>
          <span style={{ color: '#e6e9ec' }}>
            {fout ?? 'Nieuwe meldingen komen nu niet binnen.'} Dit is geen lege lijst: wat je ziet kan verouderd zijn. Opnieuw verbinden gaat vanzelf.
          </span>
        </div>
      )}

      {/* Hooguit drie balken; de rest staat in de lijst (en wordt hier geteld). Eerst wat niemand oppakte. */}
      {nood.slice(0, 3).map(n => {
        const ehbo = n.ehbo && !n.spoed, c = ehbo ? MEDISCH : '#ff5f57';
        const kop = n.spoed && n.ehbo ? 'Spoed en EHBO' : ehbo ? 'EHBO gevraagd' : 'Spoed: hulp nodig';
        const eerste = n.meldingen[n.meldingen.length - 1];
        return (
          <div key={n.sleutel} data-nood={n.meldingen[0].id} data-nood-persoon={n.naam} data-opgepakt={n.opgepakt || undefined}
            style={{ display: 'flex', alignItems: 'center', gap: 10, padding: n.opgepakt ? '4px 14px' : '8px 14px', borderBottom: `2px solid ${c}`, background: n.opgepakt ? 'rgba(255,255,255,.03)' : ehbo ? 'rgba(92,200,255,.14)' : 'rgba(255,95,87,.16)', color: '#e6e9ec', flex: 'none' }}>
            <button onClick={() => zet('m', n.meldingen[0].id)} aria-label={`${kop}: ${n.naam}`}
              style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0, border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', textAlign: 'left', padding: 0 }}>
              <Icoon n={ehbo ? 'medical_services' : 'e911_emergency'} s={n.opgepakt ? 18 : 22} st={{ color: c }} />
              <span style={{ font: `700 ${n.opgepakt ? 12 : 14}px 'Barlow Condensed',sans-serif`, letterSpacing: '.12em', textTransform: 'uppercase', color: c }}>{kop}</span>
              <span style={{ flex: 1, minWidth: 0, fontSize: n.opgepakt ? 13 : 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {n.naam} · {n.waar}{n.extra ? ' · ' + n.extra : ''}{n.meldingen.length > 1 ? ` · ${n.meldingen.length}× gedrukt` : ''}
              </span>
              <span style={{ font: "600 12px 'JetBrains Mono',monospace", color: '#c3cad1' }}>{n.meldingen.map(m => m.nummer).join(', ')} · {geleden(eerste.tijd, nu)}</span>
            </button>
            {n.opgepakt
              ? <span data-opgepakt-door style={{ font: "700 11px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase', padding: '3px 8px', border: `1px solid ${NEUTRAAL}`, color: NEUTRAAL, whiteSpace: 'nowrap' }}>Opgepakt · {n.opgepakt}</span>
              : <button onClick={() => oppakken(n)}
                  style={{ display: 'flex', alignItems: 'center', gap: 5, border: 0, background: c, color: '#0a0c0e', padding: '6px 12px', cursor: 'pointer', font: "700 12px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                  <Icoon n="pan_tool" s={16} />Oppakken
                </button>}
          </div>
        );
      })}
      {nood.length > 3 && (
        <div role="alert" style={{ padding: '4px 14px', borderBottom: '2px solid #ff5f57', background: 'rgba(255,95,87,.16)', color: '#ff5f57', font: "700 12px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase', flex: 'none' }}>
          Nog {nood.length - 3} {nood.length - 3 === 1 ? 'persoon' : 'personen'} met een open hulpvraag: zie de lijst
        </div>
      )}
      {oppakFout && <div role="alert" style={{ padding: '4px 14px', color: '#ff5f57', fontSize: 13, flex: 'none' }}>Oppakken lukte niet: {oppakFout}</div>}

      <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: '210px minmax(300px,1fr) minmax(0,1.6fr)' + (berOpen && projectId ? ' minmax(300px,380px)' : '') + (gesOpen && projectId ? ' minmax(300px,380px)' : ''), background: '#0a0c0e' }}>
        <nav style={{ display: 'flex', flexDirection: 'column', gap: 2, padding: '10px 8px', borderRight: '1px solid #232a31', background: '#0d1013', minHeight: 0, overflowY: 'auto' }}>
          <button style={{ display: 'flex', alignItems: 'center', gap: 10, border: 0, borderLeft: '2px solid #f2b33d', background: 'rgba(242,179,61,.08)', color: '#f2b33d', padding: 10, cursor: 'pointer', textAlign: 'left', fontSize: 14 }}>
            <Icoon n="notifications" s={19} />
            <span style={{ flex: 1 }}>Meldingen</span>
            {openN > 0 && <span style={{ minWidth: 20, padding: '1px 5px', background: '#f2d64b', color: '#0a0c0e', font: "700 11px 'JetBrains Mono',monospace", textAlign: 'center' }}>{openN}</span>}
          </button>
          <Link to={'/sak/dashboard' + (isProject ? `?project=${keuze}` : '')}
            style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 10, color: '#c3cad1', textDecoration: 'none', fontSize: 14, borderLeft: '2px solid transparent' }}>
            <Icoon n="dashboard" s={19} /><span>Dashboard</span>
          </Link>
          <button onClick={() => setBerOpen(!berOpen)} aria-pressed={berOpen} disabled={!projectId}
            title={projectId ? 'Berichten met het personeel' : 'Kies eerst één evenement bovenaan'}
            style={{ display: 'flex', alignItems: 'center', gap: 10, border: 0, borderLeft: `2px solid ${berOpen ? '#f2b33d' : 'transparent'}`, background: berOpen ? 'rgba(242,179,61,.08)' : 'transparent', color: !projectId ? '#5b646d' : berOpen ? '#f2b33d' : '#c3cad1', padding: 10, cursor: projectId ? 'pointer' : 'default', textAlign: 'left', fontSize: 14 }}>
            <Icoon n="forum" s={19} />
            <span style={{ flex: 1 }}>Berichten</span>
            {ongelezen > 0 && <span style={{ minWidth: 20, padding: '1px 5px', background: '#f2b33d', color: '#0a0c0e', font: "700 11px 'JetBrains Mono',monospace", textAlign: 'center' }}>{ongelezen}</span>}
          </button>
          <button onClick={() => setGesOpen(!gesOpen)} aria-pressed={gesOpen} disabled={!projectId}
            title={projectId ? 'Gesprekken met melders en via WhatsApp' : 'Kies eerst één evenement bovenaan'}
            style={{ display: 'flex', alignItems: 'center', gap: 10, border: 0, borderLeft: `2px solid ${gesOpen ? '#f2b33d' : 'transparent'}`, background: gesOpen ? 'rgba(242,179,61,.08)' : 'transparent', color: !projectId ? '#5b646d' : gesOpen ? '#f2b33d' : '#c3cad1', padding: 10, cursor: projectId ? 'pointer' : 'default', textAlign: 'left', fontSize: 14 }}>
            <Icoon n="chat" s={19} />
            <span style={{ flex: 1 }}>Gesprekken</span>
            {gesNieuw > 0 && <span style={{ minWidth: 20, padding: '1px 5px', background: '#f2b33d', color: '#0a0c0e', font: "700 11px 'JetBrains Mono',monospace", textAlign: 'center' }}>{gesNieuw}</span>}
          </button>
          {projectId && (
            <Link to={`/sak/rapport?project=${projectId}`}
              style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 10, color: '#c3cad1', textDecoration: 'none', fontSize: 14, borderLeft: '2px solid transparent' }}>
              <Icoon n="summarize" s={19} /><span>Rapport</span>
            </Link>
          )}
          <Link to={'/sak/incidenten' + (isProject ? `?project=${keuze}` : '')}
            style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 10, color: '#c3cad1', textDecoration: 'none', fontSize: 14, borderLeft: '2px solid transparent' }}>
            <Icoon n="folder_open" s={19} /><span>Incidenten</span>
          </Link>
          <Link to={'/sak/sancties' + (isProject ? `?project=${keuze}` : '')}
            style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 10, color: '#c3cad1', textDecoration: 'none', fontSize: 14, borderLeft: '2px solid transparent' }}>
            <Icoon n="gavel" s={19} /><span>Sancties</span>
          </Link>
          <Link to={'/sak/gevonden' + (isProject ? `?project=${keuze}` : '')}
            style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 10, color: '#c3cad1', textDecoration: 'none', fontSize: 14, borderLeft: '2px solid transparent' }}>
            <Icoon n="inventory_2" s={19} /><span>Gevonden</span>
          </Link>
          <Link to={'/sak/beheer' + (isProject ? `?project=${keuze}` : '')}
            style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 10, color: '#c3cad1', textDecoration: 'none', fontSize: 14, borderLeft: '2px solid transparent' }}>
            <Icoon n="badge" s={19} /><span>Beheer</span>
          </Link>
          <Link to={'/sak/materiaal' + (isProject ? `?project=${keuze}` : '')}
            style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 10, color: '#c3cad1', textDecoration: 'none', fontSize: 14, borderLeft: '2px solid transparent' }}>
            <Icoon n="settings_input_antenna" s={19} /><span>Materiaal</span>
          </Link>
          <div style={{ flex: 1 }} />
          {projectPad && (
            <a href={projectPad} target="_blank" rel="noreferrer" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', fontSize: 12, textDecoration: 'none', color: '#8a949e' }}>
              <Icoon n="qr_code_2" s={16} />Publieke meldpagina
            </a>
          )}
        </nav>

        <section style={{ display: 'flex', flexDirection: 'column', minHeight: 0, borderRight: '1px solid #232a31', background: '#0d1013' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', borderBottom: '1px solid #232a31' }}>
            <span style={{ font: "700 14px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase', flex: 1 }}>Meldingen</span>
            <button onClick={openMelden} disabled={!isProject} title={isProject ? 'Melding registreren' : 'Kies eerst één evenement bovenaan'}
              style={{ border: `1px solid ${isProject ? '#f2b33d' : '#2c343c'}`, background: 'transparent', color: isProject ? '#f2b33d' : '#5b646d', padding: '4px 9px', cursor: isProject ? 'pointer' : 'default', font: "700 11px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase' }}>
              + Melding
            </button>
          </div>
          {melden && (
            <div style={{ padding: '8px 10px', borderBottom: '1px solid #232a31' }}>
              <Registreren project={keuze} categorieen={melden.categorieen} plekken={melden.plekken} sluit={() => setMelden(null)}
                klaar={id => { setMelden(null); laad(); zet('m', id); }} />
            </div>
          )}
          <div style={{ display: 'flex', gap: 2, padding: '6px 12px', borderBottom: '1px solid #232a31' }}>
            {Object.entries(MF).map(([k, [label, f]]) => (
              <button key={k} onClick={() => zet('filter', k)}
                style={{ border: 0, background: filter === k ? '#232a31' : 'transparent', color: filter === k ? '#f2b33d' : '#8a949e', padding: '4px 8px', cursor: 'pointer', fontSize: 12 }}>
                {label} <span style={{ fontFamily: "'JetBrains Mono',monospace", color: '#8a949e' }}>{lijst ? lijst.filter(f).length : '–'}</span>
              </button>
            ))}
            <span style={{ flex: 1 }} />
            {filter !== 'alle' && (
              <button onClick={() => zet('volgorde', volgorde === 'belang' ? 'tijd' : null)} aria-label="Volgorde"
                title={volgorde === 'belang' ? `Belangrijkst eerst: prioriteit, dan hoe vaak gemeld (${VEEL}× of meer staat een prioriteit hoger), dan wie het langst wacht` : 'Nieuwste eerst'}
                style={{ display: 'flex', alignItems: 'center', gap: 3, border: 0, background: 'transparent', color: '#8a949e', padding: '4px 6px', cursor: 'pointer', fontSize: 12 }}>
                <Icoon n={volgorde === 'belang' ? 'sort' : 'schedule'} s={15} />{volgorde === 'belang' ? 'Belangrijkst eerst' : 'Nieuwste eerst'}
              </button>
            )}
          </div>
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {lijst === null && !fout && <div style={{ padding: '16px 4px', fontSize: 13, color: '#8a949e' }}>Meldingen laden…</div>}
            {lijst !== null && rijen.length === 0 && (
              <div style={{ padding: '16px 4px', fontSize: 13, color: '#8a949e' }}>Geen meldingen in deze lijst. Nieuwe meldingen verschijnen hier vanzelf.</div>
            )}
            {rijen.map(m => {
              const [icon, col] = typeIcoon(m), on = gekozen === m.id, med = isMedisch(m);
              // Medisch heeft een blauw kader, ook als hij nieuw of gekozen is (Boaz, 08-12-2026).
              const kader = med ? MEDISCH : on ? '#f2b33d' : '#232a31';
              const vlak = med ? (on ? 'rgba(92,200,255,.14)' : m.status === 'Nieuw' ? 'rgba(92,200,255,.07)' : '#12161a')
                : on ? 'rgba(242,179,61,.08)' : (m.status === 'Nieuw' ? 'rgba(242,214,75,.05)' : '#12161a');
              return (
                <button key={m.id} onClick={() => zet('m', m.id)} data-melding={m.nummer}
                  style={{ display: 'flex', flexDirection: 'column', gap: 5, width: '100%', border: `${on && med ? 2 : 1}px solid ${kader}`, borderLeft: `3px solid ${randKleur(m)}`, background: vlak, color: '#e6e9ec', padding: '9px 10px', cursor: 'pointer', textAlign: 'left' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%' }}>
                    <Icoon n={icon} s={17} st={{ color: col }} />
                    <span style={{ fontSize: 14, fontWeight: 600, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.type}</span>
                    {m.bron === 'publiek' && <span style={{ font: "700 10px 'Barlow Condensed',sans-serif", letterSpacing: '.08em', padding: '1px 5px', background: '#c792ea', color: '#0a0c0e' }}>PUBLIEK</span>}
                    {m.bron === 'whatsapp' && <span style={{ font: "700 10px 'Barlow Condensed',sans-serif", letterSpacing: '.08em', padding: '1px 5px', background: '#c792ea', color: '#0a0c0e' }}>WHATSAPP</span>}
                    {(m.aantal ?? 1) > 1 && (
                      <span data-aantal={m.aantal} title={veel(m) ? `${m.aantal} meldingen over hetzelfde: staat hoger in de lijst` : `${m.aantal} meldingen over hetzelfde`}
                        style={{ display: 'flex', alignItems: 'center', gap: 2, font: "700 11px 'JetBrains Mono',monospace", padding: '1px 5px', border: `1px solid ${veel(m) ? '#f2b33d' : '#5b646d'}`, color: veel(m) ? '#f2b33d' : '#c3cad1' }}>
                        {veel(m) && <Icoon n="arrow_upward" s={12} />}{m.aantal}× gemeld
                      </span>
                    )}
                    {(m.ongelezen ?? 0) > 0 && <span data-ongelezen title="Nieuw bericht van de melder" style={{ display: 'flex', alignItems: 'center', gap: 2, font: "700 11px 'JetBrains Mono',monospace", padding: '1px 5px', background: '#f2b33d', color: '#0a0c0e' }}><Icoon n="chat" s={12} />{m.ongelezen}</span>}
                    <span style={{ font: "500 11px 'JetBrains Mono',monospace", color: '#8a949e' }}>{geleden(m.tijd, nu)}</span>
                  </div>
                  <div style={{ fontSize: 12, color: '#8a949e' }}>
                    {m.nummer} · {waar(m)} · <span style={{ color: m.categorieNaam ? '#c3cad1' : '#f2b33d' }}>{m.categorieNaam ?? 'Nog geen soort'}</span>
                  </div>
                  <div style={{ fontSize: 13, color: '#c3cad1', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{m.tekst}</div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <span style={{ font: "600 10px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase', color: RST[m.status] }}>{m.status}</span>
                    <span style={{ fontSize: 11, color: '#6b757f' }}>{doorTekst(m)}{m.kanaalNaam ? ` · via ${m.kanaalNaam.toLowerCase()}` : ''}{m.hoortBij ? ` · hoort bij ${m.hoortBij.nummer}` : ''}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        <section style={{ display: 'flex', flexDirection: 'column', minHeight: 0, borderRight: '1px solid #232a31', background: '#0a0c0e', position: 'relative' }}>
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
            {gekozen
              ? <Detail key={gekozen} id={gekozen} ververs={verversDetail} naam={gebruiker?.naam ?? ''} opGewijzigd={laad} opKies={id => zet('m', id)} />
              : (
                <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, color: '#6b757f', padding: 40, textAlign: 'center' }}>
                  <Icoon n="touch_app" s={40} />
                  <span style={{ fontSize: 14 }}>Kies een melding, incident of persoon.</span>
                </div>
              )}
          </div>
        </section>
        {berOpen && projectId && (
          <BerichtenPaneel berichten={berichten} personeel={personeel} samen={samen} fout={berFout} gezien={berGezien} bezig={berBezig}
            stuur={stuurBericht} sluit={() => setBerOpen(false)}
            samenvoegen={(groepen, naam) => berDoe(() => api.samenvoegen(projectId, groepen, naam))}
            splitsen={id => berDoe(() => api.splitsen(id))} />
        )}
        {gesOpen && projectId && (
          <GesprekkenPaneel project={projectId} meldingen={lijst ?? []} ververs={verversDetail} kies={id => zet('m', id)} sluit={() => setGesOpen(false)} />
        )}
      </div>
    </div>
  );
}

const sectiekop: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, borderBottom: '1px solid #232a31', paddingBottom: 6, marginBottom: 8 };
const sectietitel: CSSProperties = { font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase', flex: 1 };

function Detail({ id, ververs, naam, opGewijzigd, opKies }: { id: string; ververs: number; naam: string; opGewijzigd: () => void; opKies: (id: string) => void }) {
  const [r, setR] = useState<MeldingDetail | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [notitie, setNotitie] = useState('');
  const [afloop, setAfloop] = useState<string | null>(null);
  const [keuzes, setKeuzes] = useState<Afloop[]>([]);
  const [heropen, setHeropen] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  useEffect(() => { api.afloop().then(setKeuzes).catch(() => {}); }, []);

  const [uitvragen, setUitvragen] = useState<Uitvraag[]>([]);
  useEffect(() => {
    api.melding(id).then(d => { setR(d); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
    inc.uitvragen({ melding: id }).then(setUitvragen).catch(() => {});
  }, [id, ververs]);

  async function doe(f: () => Promise<MeldingDetail>) {
    setBezig(true);
    try { setR(await f()); setFout(null); opGewijzigd(); }
    catch (e) { setFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }

  if (!r) return fout
    ? <div role="alert" style={{ padding: '16px 18px', color: '#ff5f57', fontSize: 14 }}>{fout}</div>
    : <div style={{ padding: '16px 18px', color: '#8a949e', fontSize: 14 }}>Melding laden…</div>;

  const [icon, col] = typeIcoon(r);
  const open = r.status === 'Nieuw' || r.status === 'In behandeling';
  const start = new Date(r.tijd).getTime();
  const tl = r.logboek.map(l => {
    const map: Record<string, [string, string, string, string]> = {
      binnengekomen: ['campaign', '#f2d64b', l.details.knop ? `Hulpknop ${KNOPNAAM[String(l.details.knop)] ?? String(l.details.knop)}` : 'Melding gedaan', `${r.bron === 'publiek' ? 'Publiek' : (l.door ?? '')}${l.details.kanaal ? ` · via ${(r.kanaal === l.details.kanaal && r.kanaalNaam ? r.kanaalNaam : String(l.details.kanaal)).toLowerCase()}` : ''}`],
      overgedragen: ['handshake', '#c792ea', `Overgedragen aan ${String(l.details.aan ?? '')}`, `${l.door ?? ''}${l.details.notitie ? ': ' + String(l.details.notitie) : ''}`],
      'sanitair.akkoord': ['check_circle', '#4fd18b', 'Akkoord gegeven', `${l.door ?? ''}${l.details.tekst ? ': ' + String(l.details.tekst) : ''}`],
      'sanitair.wachten': ['hourglass_top', '#ff9f43', 'Even wachten', `${l.door ?? ''}${l.details.tekst ? ': ' + String(l.details.tekst) : ''}`],
      in_behandeling: ['pan_tool', NEUTRAAL, 'In behandeling genomen', l.door ?? ''],
      'gesprek.in': ['chat', '#f2b33d', l.details.kanaal === 'whatsapp' ? 'Bericht via WhatsApp' : 'Bericht van de melder', 'zie Gesprek met de melder'],
      'gesprek.uit': ['reply', '#8a949e', `${l.details.automatisch ? 'Automatische update' : 'Antwoord'} ${l.details.kanaal === 'whatsapp' ? 'via WhatsApp' : 'aan de melder'}`,
        l.details.automatisch ? `${String(l.details.automatisch)}${l.details.fout ? ' · niet verstuurd: ' + String(l.details.fout) : ''}` : (l.door ?? '')],
      'gesprek.gekoppeld': ['link', '#8a949e', 'Gesprek gekoppeld als informatie', l.door ?? ''],
      opgelost: ['task_alt', '#4fd18b', l.details.via === 'medewerker' ? 'Afgerond door medewerker' : 'Opgelost',
        `${l.door ?? ''}${l.details.afloop ? ': ' + (keuzes.find(k => k.sleutel === l.details.afloop)?.naam ?? String(l.details.afloop)) : ''}${l.details.notitie && l.details.via !== 'medewerker' ? ': ' + String(l.details.notitie) : ''}${!l.details.notitie && !l.details.afloop ? ' · zonder toelichting' : ''}`],
      heropend: ['restart_alt', '#f2b33d', 'Heropend', `${l.door ?? ''}${l.details.reden ? ': ' + String(l.details.reden) : ''}`],
      afgewezen: ['block', '#5b646d', 'Afgewezen', l.door ?? ''],
      notitie: ['sticky_note_2', '#e6e9ec', 'Notitie', `${l.door ?? ''}${l.details.via ? ' · via ' + String(l.details.via).toLowerCase() : ''}: ${String(l.details.tekst ?? '')}`],
      // Goud bij vervolg: daar moet nog een mens naar kijken.
      'opdracht.verslag': l.details.niets ? ['done_all', '#4fd18b', `Niets aan de hand: ${String(l.details.titel ?? '')}`, l.door ?? '']
        : ['edit_note', l.details.vervolg ? '#f2b33d' : '#e6e9ec', `Verslag${l.details.vervolg ? ', vervolg nodig' : ''}: ${String(l.details.titel ?? '')}`,
          `${l.door ?? ''}${Number(l.details.fotos) ? ` · ${String(l.details.fotos)} foto('s)` : ''}`],
      'opdracht.uitgezet': ['campaign', '#f2d64b', `Uitgezet: ${String(l.details.titel ?? '')}`,
        `${l.door ?? ''} → ${lijst(l.details.aan)}`],
      'opdracht.status': [l.details.status === 'Ontvangen' ? 'mark_chat_read' : 'arrow_forward',
        TSC[l.details.status as OpdrachtStatus] ?? '#8a949e', `${String(l.details.status ?? '')}: ${String(l.details.titel ?? '')}`,
        `${l.door ?? ''}${l.details.via && l.details.via !== 'app' ? ' · via ' + String(l.details.via) : ''}`],
      'opdracht.doorgezet': ['priority_high', '#ff5f57', `Niet bevestigd: ${String(l.details.titel ?? '')}`,
        l.details.teamleider ? `Doorgezet naar teamleider ${String(l.details.teamleider)}` : 'Geen teamleider in dit project'],
      'opdracht.teruggezet': ['undo', '#e6e9ec', `Teruggezet naar ${String(l.details.naar ?? '')}: ${String(l.details.titel ?? '')}`,
        `${l.door ?? ''} · was ${String(l.details.van ?? '')}${l.details.verzoek ? ' · op verzoek van ' + String(l.details.verzoek) : ''}`],
      'opdracht.herverdeeld': ['swap_horiz', '#f2d64b', `Herverdeeld: ${String(l.details.titel ?? '')}`,
        `${l.door ?? ''} → ${lijst(l.details.aan)}`],
      'opdracht.ingetrokken': ['cancel', '#5b646d', `Ingetrokken: ${String(l.details.titel ?? '')}`, l.door ?? ''],
      'opdracht.terugzetverzoek': ['help', '#f2b33d', `Verzoek terug naar ${String(l.details.naar ?? '')}: ${String(l.details.titel ?? '')}`,
        `${l.door ?? ''}${l.details.reden ? ': ' + String(l.details.reden) : ''}`],
      'opdracht.verzoek_afgewezen': ['block', '#8a949e', `Verzoek afgewezen: ${String(l.details.titel ?? '')}`, l.door ?? ''],
      'materiaal.defect': ['build', '#ff9f43', `${String(l.details.soort ?? '')} ${String(l.details.code ?? '')} kapot`,
        `${l.door ?? ''}: ${String(l.details.omschrijving ?? '')}`],
      incident: ['create_new_folder', '#f2b33d', `Omgezet naar ${String(l.details.nummer ?? 'incident')}`, l.door ?? ''],
      uitvraag: ['rate_review', '#f2b33d', 'Verslag gevraagd', l.door ?? ''],
      'uitvraag.antwoord': ['rate_review', '#4fd18b', 'Verslag ontvangen', l.door ?? ''],
      soort: ['category', '#e6e9ec', 'Soort gewijzigd', `${l.door ?? ''}: ${String(l.details.van ?? 'geen')} → ${String(l.details.naar ?? '')}`],
      samengevoegd: ['call_merge', '#8a949e', `Hoort bij ${String(l.details.nummer ?? '')}`, `${l.door ?? ''}${l.details.via ? ' · via ' + String(l.details.via) : ''}`],
      erbij: ['call_merge', '#f2b33d', `${String(l.details.nummer ?? '')} erbij gevoegd${Number(l.details.mee) ? ` (met ${String(l.details.mee)} die daarbij hoorden)` : ''}`, l.door ?? ''],
      losgemaakt: ['call_split', '#e6e9ec', `Losgemaakt van ${String(l.details.van ?? '')}`, l.door ?? ''],
      eraf: ['call_split', '#8a949e', `${String(l.details.nummer ?? '')} losgemaakt`, l.door ?? ''],
      prioriteit: ['priority_high', '#ff9f43', `Prioriteit ${String(l.details.van ?? '')} → ${String(l.details.naar ?? '')}`, `${l.door ?? ''}${l.details.door_melding ? ' · door ' + String(l.details.door_melding) : ''}`],
      'opdracht.persoon_ingetrokken': ['person_off', '#ff5f57', `${String(l.details.wie ?? '')} ingetrokken`,
        `Stond op: ${String(l.details.titel ?? '')}. Zet de opdracht opnieuw uit.`],
    };
    const [ic, c, label, sub] = map[l.actie] ?? ['info', '#8a949e', l.actie, l.door ?? ''];
    const ts = new Date(l.tijd).getTime();
    // Getikt op de telefoon en pas later binnen (slecht bereik): beide tijden, met seconden.
    const tik = getiktBinnen(l.details.getikt, l.tijd);
    return { ic, c, label, sub: tik ? `${sub}${sub ? ' · ' : ''}${tik}` : sub, tik: !!tik, time: tijdSec(l.tijd), rel: ts - start < 1000 ? '' : '+' + duur(ts - start) };
  });
  const eind = r.opgelost?.tijd ?? r.afgewezen?.tijd ?? null;
  const metrics: [string, string | null][] = [
    ['In behandeling', r.inBehandeling?.tijd ?? null],
    ['Uitgezet', r.opdrachten[0]?.uitgezetOp ?? null],
    ['Ter plaatse', r.opdrachten.map(o => o.tijden['Ter plaatse']).filter(Boolean).sort()[0] ?? null],
    ['Afgehandeld', eind],
  ];
  const c = r.contact;
  const contact = 'naam' in c
    ? { icon: 'call', text: `Melder: ${c.naam || 'onbekend'} · ${c.telefoon} (terugbellen mogelijk)` }
    : { icon: 'visibility_off', text: 'Anonieme melding: melder is niet te bereiken' };

  return (
    <>
      <div style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
          <span aria-hidden="true" style={{ width: 38, height: 38, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', background: col, color: '#0a0c0e', ...ms(22) }}>{icon}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ font: "700 22px 'Barlow Condensed',sans-serif", letterSpacing: '.03em', textTransform: 'uppercase' }}>{r.type}</div>
            <div style={{ font: "500 12px 'JetBrains Mono',monospace", color: '#8a949e' }}>{r.nummer} · {wanneer(r.tijd)} · {doorTekst(r)}</div>
          </div>
          <span style={{ font: "700 12px 'JetBrains Mono',monospace", padding: '3px 7px', background: PRC[r.prioriteit], color: '#0a0c0e' }}>{r.prioriteit}</span>
          <span style={{ font: "700 11px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase', padding: '3px 7px', border: `1px solid ${RST[r.status]}`, color: RST[r.status] }}>{r.status}</span>
        </div>
        {r.bron === 'publiek' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', border: '1px solid #c792ea', background: 'rgba(199,146,234,.07)', fontSize: 13 }}>
            <Icoon n={contact.icon} s={18} st={{ color: '#c792ea' }} />
            <span style={{ flex: 1 }}>{contact.text}</span>
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 14, color: '#c3cad1' }}>
          <Icoon n="location_on" s={18} st={{ color: '#8a949e' }} />
          {r.locatie || 'Locatie onbekend'}
          {r.geo && (
            <a href={`https://www.openstreetmap.org/?mlat=${r.geo.lat}&mlon=${r.geo.lng}#map=18/${r.geo.lat}/${r.geo.lng}`} target="_blank" rel="noreferrer"
              style={{ font: "500 12px 'JetBrains Mono',monospace", color: '#f2b33d', textDecoration: 'none', marginLeft: 6 }}>
              {r.geo.lat.toFixed(5)}, {r.geo.lng.toFixed(5)}
            </a>
          )}
        </div>
        {r.bron === 'medewerker' && getiktBinnen(r.voorvalTijd, r.tijd) && (
          <div data-getikt style={{ display: 'flex', alignItems: 'center', gap: 6, font: "600 13px 'JetBrains Mono',monospace", color: '#f2b33d' }}>
            <Icoon n="schedule" s={16} />{getiktBinnen(r.voorvalTijd, r.tijd)!.replace('getikt', 'Getikt')}
            <span style={{ fontFamily: 'Barlow, sans-serif', fontWeight: 400, color: '#8a949e' }}>(stond in de wachtrij van de telefoon)</span>
          </div>
        )}
        {r.bron === 'publiek' && r.voorvalTijd && Math.abs(new Date(r.voorvalTijd).getTime() - start) > 5 * 60_000 && (
          <div style={{ fontSize: 13, color: '#f2d64b' }}>Gebeurd: {wanneer(r.voorvalTijd)} (gemeld {wanneer(r.tijd)})</div>
        )}
        <SoortRegel r={r} bezig={bezig} doe={doe} />
        <div style={{ fontSize: 16, lineHeight: 1.45, textWrap: 'pretty' } as CSSProperties}>{r.tekst}</div>
        <Samenvoegen r={r} bezig={bezig} doe={doe} kies={opKies} />
        {r.fotoIds.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            {r.fotoIds.map(f => (
              <a key={f} href={`/api/sak/meldingen/${r.id}/fotos/${f}`} target="_blank" rel="noreferrer">
                <img src={`/api/sak/meldingen/${r.id}/fotos/${f}`} alt="Foto bij de melding" style={{ width: 72, height: 72, objectFit: 'cover', border: '1px solid #2c343c', display: 'block' }} />
              </a>
            ))}
          </div>
        )}
        {r.status === 'Opgelost' && r.opgelost && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '10px 12px', border: '1px solid #4fd18b', background: 'rgba(79,209,139,.07)', fontSize: 13 }}>
            <Icoon n="task_alt" s={20} st={{ color: '#4fd18b' }} />
            <span style={{ flex: 1 }}>
              {r.opgelost.via === 'medewerker' ? `Afgerond door ${r.opgelost.naam} (medewerker) om ${wanneer(r.opgelost.tijd)}` : `Opgelost door ${r.opgelost.naam} om ${wanneer(r.opgelost.tijd)}`}
              {r.opgelost.notitie ? ': ' + r.opgelost.notitie : ''}
            </span>
            {heropen === null && (
              <button disabled={bezig} onClick={() => setHeropen('')}
                style={{ flex: 'none', border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', padding: '4px 9px', cursor: 'pointer', fontSize: 12 }}>
                Heropenen
              </button>
            )}
          </div>
        )}
        {r.status === 'Opgelost' && heropen !== null && (
          <form aria-label="Heropenen" onSubmit={e => { e.preventDefault(); doe(() => api.heropenen(r.id, heropen.trim())).then(() => setHeropen(null)); }}
            style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input aria-label="Waarom heropenen" value={heropen} onChange={e => setHeropen(e.target.value)} maxLength={500} placeholder="Waarom weer open? (mag leeg)"
              style={{ flex: 1, minWidth: 0, background: '#0a0c0e', border: '1px solid #f2b33d', color: '#e6e9ec', padding: '7px 9px', fontSize: 13 }} />
            <button type="submit" disabled={bezig} style={{ border: 0, background: '#f2b33d', color: '#0a0c0e', padding: '7px 11px', cursor: 'pointer', fontSize: 13 }}>Heropen</button>
            <button type="button" onClick={() => setHeropen(null)} style={{ border: '1px solid #2c343c', background: 'transparent', color: '#8a949e', padding: '7px 11px', cursor: 'pointer', fontSize: 13 }}>Annuleer</button>
          </form>
        )}
        {fout && <div role="alert" style={{ color: '#ff5f57', fontSize: 13 }}>{fout}</div>}
      </div>

      <div style={{ padding: '0 18px 28px', display: 'flex', flexDirection: 'column', gap: 20 }}>
        {/* Uitzetten bovenaan (audit punt 9: minder klikken en scrollen): dat is wat de centralist het eerst doet. */}
        <UitgezetNaar r={r} open={open} bezig={bezig} doe={doe} sectiekop={sectiekop} sectietitel={sectietitel} />

        <div>
          <div style={sectiekop}>
            <span style={sectietitel}>Tijdlijn</span>
            {open && !r.inBehandeling && (
              <button disabled={bezig} onClick={() => doe(() => api.behandelen(r.id))}
                style={{ display: 'flex', alignItems: 'center', gap: 5, border: `1px solid ${NEUTRAAL}`, background: 'transparent', color: NEUTRAAL, padding: '5px 10px', cursor: 'pointer', fontSize: 12 }}>
                <Icoon n="pan_tool" s={15} />In behandeling nemen
              </button>
            )}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,minmax(0,1fr))', gap: 1, background: '#232a31', border: '1px solid #232a31', marginBottom: 8 }}>
            {metrics.map(([l, ts]) => (
              <div key={l} style={{ background: '#0d1013', padding: '7px 9px', minWidth: 0 }}>
                <div style={{ font: "700 15px 'JetBrains Mono',monospace", color: ts ? '#e6e9ec' : '#5b646d', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {ts ? duur(new Date(ts).getTime() - start) : '—'}
                </div>
                <div style={{ fontSize: 11, color: '#8a949e' }}>{l} na</div>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {tl.map((e, i) => (
              <div key={i} data-tik={e.tik || undefined} style={{ display: 'grid', gridTemplateColumns: '62px 20px minmax(0,1fr) auto', gap: 8, alignItems: 'start', padding: '6px 0', borderBottom: '1px solid #161b20' }}>
                <span style={{ font: "600 12px 'JetBrains Mono',monospace", color: '#e6e9ec' }}>{e.time}</span>
                <Icoon n={e.ic} s={17} st={{ color: e.c }} />
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 13 }}>{e.label}</span>
                  <span style={{ display: 'block', fontSize: 12, color: '#8a949e', textWrap: 'pretty' } as CSSProperties}>{e.sub}</span>
                </span>
                <span style={{ font: "500 11px 'JetBrains Mono',monospace", color: '#6b757f' }}>{e.rel}</span>
              </div>
            ))}
          </div>
        </div>

        <NotitieInvoer bezig={bezig} opslaan={(t, via) => doe(() => api.notitie(r.id, t, via))} />

        <GesprekBlok gesprekken={r.gesprekken ?? []} sectiekop={sectiekop} sectietitel={sectietitel}
          ververs={() => { api.melding(r.id).then(setR).catch(() => {}); }} />

        <Verslagen r={r} />

        <HerkomstBlok r={r} />

        <IncidentBlok r={r} />

        <Uitvragen project={r.projectId} uitvragen={uitvragen} fotoPad={(u, f) => `/api/sak/uitvragen/${u.id}/fotos/${f}`}
          vragen={async (aan, vraag) => { setUitvragen(await inc.uitvraag({ melding: r.id, aan, vraag })); }} />

        {r.type === 'Onveilige situatie' && (
          <Overdragen overdrachten={r.logboek.filter(l => l.actie === 'overgedragen')} bezig={bezig}
            opslaan={(aan, n) => doe(() => api.overdragen(r.id, aan, n))} />
        )}

        {r.soort === 'hulp-sanitair' && open && <SanitairAntwoord bezig={bezig} antwoord={(ok, t) => doe(() => api.sanitair(r.id, ok, t))} />}

        {open && (
          <div>
            <div style={sectiekop}><span style={sectietitel}>Afhandeling</span></div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 10, border: '1px solid #4fd18b', background: 'rgba(79,209,139,.04)' }}>
              {keuzes.length > 0 && (
                <div role="group" aria-label="Hoe liep het af" style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  {keuzes.map(k => (
                    <button key={k.sleutel} aria-pressed={afloop === k.sleutel} onClick={() => setAfloop(afloop === k.sleutel ? null : k.sleutel)}
                      style={{ border: `1px solid ${afloop === k.sleutel ? '#4fd18b' : '#2c343c'}`, background: afloop === k.sleutel ? '#4fd18b' : 'transparent', color: afloop === k.sleutel ? '#0a0c0e' : '#c3cad1', padding: '5px 9px', cursor: 'pointer', fontSize: 12 }}>
                      {k.naam}
                    </button>
                  ))}
                </div>
              )}
              <textarea aria-label="Afhandeling" value={notitie} onChange={e => setNotitie(e.target.value)} rows={3} placeholder="Wat is er gedaan? Mag leeg: niet altijd is er iets extra's gedaan. Later aanvullen kan met een notitie."
                style={{ background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '8px 10px', fontSize: 14, lineHeight: 1.45, resize: 'vertical', fontFamily: 'inherit' }} />
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: '#8a949e' }}>Opgelost door</span>
                {/* Spec: keuze uit personeel. Personeel komt met Beheer; tot dan de ingelogde gebruiker. */}
                <select value="ik" disabled style={{ background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '5px 8px', fontSize: 13, maxWidth: '100%' }}>
                  <option value="ik">{naam}</option>
                </select>
                <span style={{ flex: 1 }} />
                <button disabled={bezig} onClick={() => doe(() => api.oplossen(r.id, notitie.trim(), afloop)).then(() => { setNotitie(''); setAfloop(null); })}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, border: 0, background: '#4fd18b', color: '#0a0c0e', padding: '8px 12px', cursor: 'pointer', font: "700 12px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase' }}>
                  <Icoon n="check_box" s={17} />Afsluiten: opgelost
                </button>
              </div>
            </div>
            {r.bron === 'publiek' && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                <button disabled={bezig} onClick={() => doe(() => api.afwijzen(r.id))}
                  style={{ border: '1px solid #2c343c', background: 'transparent', color: '#8a949e', padding: '9px 12px', cursor: 'pointer', fontSize: 13 }}>
                  Afwijzen
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

type Doe = (f: () => Promise<MeldingDetail>) => Promise<void>;

/** Soort en kanaal (audit punt 4). Elke melding heeft een soort; zonder is goud. */
function SoortRegel({ r, bezig, doe }: { r: MeldingDetail; bezig: boolean; doe: Doe }) {
  const [keuze, setKeuze] = useState<{ sleutel: string; naam: string }[] | null>(null);
  useEffect(() => { setKeuze(null); }, [r.id]);
  const open = () => { if (!keuze) api.soorten(r.id).then(setKeuze).catch(() => setKeuze([])); };
  return (
    <div data-soort style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 13, color: '#c3cad1' }}>
      <Icoon n="category" s={17} st={{ color: r.categorieNaam ? '#8a949e' : '#f2b33d' }} />
      <span style={{ color: '#8a949e' }}>Soort</span>
      <select aria-label="Soort" value={r.categorie ?? ''} disabled={bezig} onFocus={open} onMouseDown={open}
        onChange={e => { if (e.target.value) doe(() => api.soortZetten(r.id, e.target.value)); }}
        style={{ background: '#0a0c0e', border: `1px solid ${r.categorieNaam ? '#2c343c' : '#f2b33d'}`, color: r.categorieNaam ? '#e6e9ec' : '#f2b33d', padding: '4px 6px', fontSize: 13 }}>
        {!r.categorie && <option value="">Nog geen soort: kies</option>}
        {r.categorie && !keuze && <option value={r.categorie}>{r.categorieNaam ?? r.categorie}</option>}
        {keuze?.map(s => <option key={s.sleutel} value={s.sleutel}>{s.naam}</option>)}
      </select>
      <span style={{ color: '#8a949e' }}>· via {r.kanaalNaam ? r.kanaalNaam.toLowerCase() : 'niet vastgelegd'}</span>
    </div>
  );
}

/** Samenvoegen (audit punt 3): dubbel gemeld hoort bij één melding. Hoort hij al
 *  ergens bij: dat, met Losmaken. Is hij de hoofdmelding: wat erbij hoort. Anders,
 *  als hij open is: voorstellen met de reden erbij, één klik. */
function Samenvoegen({ r, bezig, doe, kies }: { r: MeldingDetail; bezig: boolean; doe: Doe; kies: (id: string) => void }) {
  const [kand, setKand] = useState<(Melding & { redenen: string[] })[] | null>(null);
  const open = r.status === 'Nieuw' || r.status === 'In behandeling';
  useEffect(() => {
    setKand(null);
    if (open && !r.hoortBij) api.dubbel(r.id).then(setKand).catch(() => setKand([]));
  }, [r.id, open, r.hoortBij, r.aantal]);
  if (r.hoortBij) return (
    <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', border: '1px solid #5b646d', fontSize: 13 }}>
      <Icoon n="call_merge" s={18} st={{ color: '#8a949e' }} />
      <span style={{ flex: 1 }}>Hoort bij <button onClick={() => kies(r.hoortBij!.id)} style={{ border: 0, background: 'transparent', color: '#f2b33d', padding: 0, cursor: 'pointer', fontSize: 13 }}>{r.hoortBij.nummer}</button>: telt daar mee, niet apart.</span>
      <button disabled={bezig} onClick={() => doe(() => api.losmaken(r.id))}
        style={{ border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', padding: '4px 9px', cursor: 'pointer', fontSize: 12 }}>Losmaken</button>
    </div>
  );
  return (
    <>
      {(r.erbij?.length ?? 0) > 0 && (
        <div aria-label="Erbij gemeld" role="region" style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '8px 10px', border: `1px solid ${(r.aantal ?? 1) >= VEEL ? '#f2b33d' : '#2c343c'}` }}>
          <div style={{ font: "700 12px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase', color: (r.aantal ?? 1) >= VEEL ? '#f2b33d' : '#8a949e' }}>
            {r.aantal}× gemeld{(r.aantal ?? 1) >= VEEL ? ' · staat hoger in de lijst' : ''}
          </div>
          {r.erbij!.map(e => (
            <button key={e.id} onClick={() => kies(e.id)} style={{ display: 'flex', gap: 8, border: 0, background: 'transparent', color: '#c3cad1', padding: 0, cursor: 'pointer', fontSize: 12, textAlign: 'left' }}>
              <span style={{ fontFamily: "'JetBrains Mono',monospace", color: '#8a949e' }}>{e.nummer} · {tijdSec(e.tijd)}</span>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{doorTekst(e)}{e.kanaalNaam ? ` · via ${e.kanaalNaam.toLowerCase()}` : ''} · {e.tekst}</span>
            </button>
          ))}
        </div>
      )}
      {open && kand && kand.length > 0 && (
        <div role="group" aria-label="Mogelijk dezelfde" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ fontSize: 12, color: '#8a949e' }}>Gaat dit over hetzelfde als een open melding? Dan hoort hij erbij en telt hij niet apart.</div>
          {kand.slice(0, 3).map(k => (
            <div key={k.id} data-kandidaat={k.nummer} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
              <button disabled={bezig} onClick={() => doe(() => api.hoortBij(r.id, k.id)).then(() => kies(k.id))}
                style={{ display: 'flex', alignItems: 'center', gap: 4, border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', padding: '3px 8px', cursor: 'pointer', fontSize: 12, whiteSpace: 'nowrap' }}>
                <Icoon n="call_merge" s={14} />Hoort bij {k.nummer}
              </button>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#c3cad1' }}>{k.type} · {waar(k)} · {k.tekst}</span>
              <span style={{ color: '#8a949e', whiteSpace: 'nowrap' }}>{k.redenen.join(' · ')}</span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/** Omzetten naar incident (spec: create_new_folder). De melding blijft de bron;
 *  het incident verwijst ernaar. Hoort hij al bij een incident, dan een link. */
function IncidentBlok({ r }: { r: MeldingDetail }) {
  const nav = useNavigate();
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const naar = (iid: string) => nav(`/sak/incidenten?project=${r.projectId}&id=${iid}`);
  if (r.incident) return (
    <button onClick={() => naar(r.incident!.id)}
      style={{ display: 'flex', alignItems: 'center', gap: 8, border: '1px solid #f2b33d', background: 'rgba(242,179,61,.06)', color: '#e6e9ec', padding: '9px 12px', cursor: 'pointer', fontSize: 13, textAlign: 'left' }}>
      <Icoon n="folder_open" s={18} st={{ color: '#f2b33d' }} />
      <span style={{ flex: 1 }}>Hoort bij <b>{r.incident.nummer}</b> · {r.incident.titel}</span>
      <span style={{ color: '#f2b33d' }}>Open incident</span>
    </button>
  );
  return (
    <div>
      <button disabled={bezig} onClick={async () => {
        setBezig(true);
        try { naar((await inc.nieuw({ id: uuid7(), melding: r.id, titel: r.type })).id); }
        catch (e) { setFout((e as ApiFout).message); setBezig(false); }
      }} style={{ display: 'flex', alignItems: 'center', gap: 6, border: '1px solid #f2b33d', background: 'transparent', color: '#f2b33d', padding: '9px 12px', cursor: 'pointer', fontSize: 13 }}>
        <Icoon n="create_new_folder" s={18} />Omzetten naar incident
      </button>
      <div style={{ fontSize: 12, color: '#8a949e', marginTop: 6 }}>Bij een incident leg je betrokkenen met hun rollen, verhalen, foto's en het incidentrapport vast. De melding blijft bestaan.</div>
      {fout && <div role="alert" style={{ color: '#ff5f57', fontSize: 12, marginTop: 4 }}>{fout}</div>}
    </div>
  );
}

/** Een onveilige situatie overdragen aan iemand van de organisatie: het moment
 *  en aan wie staan in het beveiligingsrapport. Nog niet overgedragen is goud. */
function Overdragen({ overdrachten, bezig, opslaan }: {
  overdrachten: { tijd: string; door: string | null; details: Record<string, unknown> }[]; bezig: boolean;
  opslaan: (aan: string, notitie: string) => Promise<void>;
}) {
  const [aan, setAan] = useState('');
  const [n, setN] = useState('');
  const laatst = overdrachten[overdrachten.length - 1];
  return (
    <div>
      <div style={sectiekop}><span style={sectietitel}>Overdragen aan de organisatie</span></div>
      <div style={{ fontSize: 13, marginBottom: 8, color: laatst ? '#c792ea' : '#f2b33d' }}>
        {laatst ? `Overgedragen om ${wanneer(laatst.tijd)} aan ${String(laatst.details.aan)} (door ${laatst.door ?? ''})` : 'Nog niet overgedragen. De organisatie moet dit oplossen.'}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        <input aria-label="Overgedragen aan" value={aan} onChange={e => setAan(e.target.value)} maxLength={200} placeholder="Aan wie, bv. Piet, bestuur"
          style={{ flex: '1 1 160px', minWidth: 0, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '7px 8px', fontSize: 13 }} />
        <input aria-label="Toelichting overdracht" value={n} onChange={e => setN(e.target.value)} maxLength={1000} placeholder="Toelichting (optioneel)"
          style={{ flex: '2 1 200px', minWidth: 0, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '7px 8px', fontSize: 13 }} />
        <button disabled={bezig || !aan.trim()} onClick={async () => { await opslaan(aan.trim(), n.trim()); setAan(''); setN(''); }}
          style={{ display: 'flex', alignItems: 'center', gap: 5, border: 0, background: aan.trim() ? '#c792ea' : '#5b646d', color: '#0a0c0e', padding: '8px 12px', cursor: 'pointer', font: "700 12px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase' }}>
          <Icoon n="handshake" s={16} />Overgedragen
        </button>
      </div>
    </div>
  );
}

/** Sanitair (pauze, wc, eten): de centralist geeft akkoord of laat wachten.
 *  Het antwoord staat meteen op de telefoon, ook als bericht. */
function SanitairAntwoord({ bezig, antwoord }: { bezig: boolean; antwoord: (akkoord: boolean, tekst: string) => Promise<void> }) {
  const [t, setT] = useState('');
  const doe = async (ok: boolean) => { await antwoord(ok, t.trim()); setT(''); };
  return (
    <div>
      <div style={sectiekop}><span style={sectietitel}>Sanitair</span></div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <input aria-label="Toelichting bij het antwoord" value={t} onChange={e => setT(e.target.value)} maxLength={300}
          placeholder="Toelichting (optioneel), bv. over 10 min"
          style={{ flex: '1 1 200px', minWidth: 0, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '7px 8px', fontSize: 13 }} />
        <button disabled={bezig} onClick={() => doe(true)}
          style={{ display: 'flex', alignItems: 'center', gap: 5, border: 0, background: '#4fd18b', color: '#0a0c0e', padding: '8px 12px', cursor: 'pointer', font: "700 12px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase' }}>
          <Icoon n="check_circle" s={16} />Akkoord
        </button>
        <button disabled={bezig} onClick={() => doe(false)}
          style={{ display: 'flex', alignItems: 'center', gap: 5, border: '1px solid #ff9f43', background: 'transparent', color: '#ff9f43', padding: '8px 12px', cursor: 'pointer', font: "700 12px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase' }}>
          <Icoon n="hourglass_top" s={16} />Even wachten
        </button>
      </div>
      <div style={{ fontSize: 12, color: '#8a949e', marginTop: 6 }}>De medewerker ziet het antwoord meteen. Terug van pauze sluit hij zelf af.</div>
    </div>
  );
}

/** Extra informatie bij een melding. Komt met naam en tijd in de tijdlijn;
 *  wijzigen kan niet (append-only), een correctie is een nieuwe notitie. */
// Herkomst (Boaz 09-12-2026): bij elke notitie hoe de informatie binnenkwam.
const VIA = ['Portofoon', 'Telefoon', 'Mondeling', 'Eigen waarneming', 'Camerabeelden', 'Anders'];
function NotitieInvoer({ bezig, opslaan }: { bezig: boolean; opslaan: (t: string, via: string) => Promise<void> }) {
  const [t, setT] = useState('');
  const [via, setVia] = useState('');
  const kan = !!t.trim() && !!via;
  const bewaar = async () => { if (!kan) return; await opslaan(t.trim(), via); setT(''); setVia(''); };
  return (
    <div style={{ display: 'flex', gap: 6, marginTop: -12 }}>
      <select aria-label="Hoe kwam dit binnen" value={via} onChange={e => setVia(e.target.value)}
        style={{ background: '#0a0c0e', border: `1px solid ${via ? '#2c343c' : '#f2b33d'}`, color: via ? '#e6e9ec' : '#f2b33d', padding: '6px 6px', fontSize: 13 }}>
        <option value="">Via…</option>
        {VIA.map(v => <option key={v} value={v}>{v}</option>)}
      </select>
      <input aria-label="Notitie" value={t} onChange={e => setT(e.target.value)} maxLength={2000}
        onKeyDown={e => { if (e.key === 'Enter') bewaar(); }}
        placeholder="Notitie toevoegen, bv. vriendin is bij haar, ambulance gebeld…"
        style={{ flex: 1, minWidth: 0, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '7px 8px', fontSize: 13 }} />
      <button disabled={bezig || !kan} onClick={bewaar} title={t.trim() && !via ? 'Kies eerst hoe dit binnenkwam' : undefined}
        style={{ border: '1px solid #2c343c', background: '#151a1f', color: kan ? '#e6e9ec' : '#5b646d', padding: '5px 10px', cursor: kan ? 'pointer' : 'default', fontSize: 12 }}>
        Toevoegen
      </button>
    </div>
  );
}

const ROLLABEL: Record<string, string> = { dader: 'Dader / verdachte', slachtoffer: 'Slachtoffer', getuige: 'Getuige', zorgvrager: 'Zorgvrager', melder: 'Melder', betrokkene: 'Betrokkene' };

/** Verslagen van medewerkers bij deze melding (Boaz 09-12-2026): wat er
 *  gebeurde, wie slachtoffer of dader was, vervolg, foto's. */
function Verslagen({ r }: { r: MeldingDetail }) {
  const echt = (r.verslagen ?? []).filter(v => !v.niets);
  if (!echt.length) return null;
  return (
    <div>
      <div style={{ font: "700 12px 'Barlow Condensed',sans-serif", letterSpacing: '.14em', textTransform: 'uppercase', color: '#8a949e', marginBottom: 6 }}>Verslagen van het team</div>
      {echt.map(v => (
        <div key={v.id} data-verslag style={{ border: `1px solid ${v.vervolg ? '#f2b33d' : '#232a31'}`, padding: 10, marginBottom: 6, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ font: "500 12px 'JetBrains Mono',monospace", color: '#8a949e' }}>{wanneer(v.tijd)} · {v.door}</div>
          {v.tekst && <div style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{v.tekst}</div>}
          {v.personen.map((p, i) => (
            <div key={i} style={{ fontSize: 13 }}><b>{ROLLABEL[p.rol] ?? p.rol}</b>{p.naam ? `: ${p.naam}` : ''}{p.omschrijving ? ` · ${p.omschrijving}` : ''}</div>
          ))}
          {v.vervolg && <div style={{ fontSize: 13, color: '#f2b33d' }}>Vervolg nodig: {v.vervolgTekst}</div>}
          {v.afloopNaam && <div style={{ fontSize: 13, color: '#c3cad1' }}>Afloop: {v.afloopNaam}</div>}
          {v.fotoIds.length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {v.fotoIds.map(f => (
                <a key={f} href={`/api/sak/meldingen/${r.id}/fotos/${f}`} target="_blank" rel="noreferrer">
                  <img src={`/api/sak/meldingen/${r.id}/fotos/${f}`} alt="Foto bij verslag" style={{ width: 72, height: 72, objectFit: 'cover', border: '1px solid #2c343c' }} />
                </a>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

const KANAALWAT: Record<string, string> = {
  notitie: 'Notitie', 'opdracht.verslag': 'Verslag', 'opdracht.status': 'Status opdracht', 'opdracht.uitgezet': 'Uitgezet',
  in_behandeling: 'In behandeling genomen', opgelost: 'Opgelost', afgewezen: 'Afgewezen', overgedragen: 'Overgedragen',
  'uitvraag.antwoord': 'Verslag op uitvraag', uitvraag: 'Verslag gevraagd', incident: 'Omgezet naar incident',
};

/** Herkomst (chain of custody): hoe elk stuk informatie binnenkwam, met de
 *  vingerafdruk van elke foto en wie hem bekeek. Alleen op aanvraag geladen. */
function HerkomstBlok({ r }: { r: MeldingDetail }) {
  const [h, setH] = useState<Herkomst | null>(null);
  const [open, setOpen] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  useEffect(() => { setH(null); setOpen(false); }, [r.id]);
  const laad = () => { setOpen(true); setFout(null); api.herkomst(r.id).then(setH).catch(e => setFout((e as ApiFout).message)); };
  return (
    <div>
      <button onClick={() => open ? setOpen(false) : laad()} aria-expanded={open}
        style={{ display: 'flex', alignItems: 'center', gap: 6, border: '1px solid #2c343c', background: 'transparent', color: '#c3cad1', padding: '5px 10px', cursor: 'pointer', fontSize: 12 }}>
        <Icoon n="fingerprint" s={15} />Herkomst van de informatie
      </button>
      {open && (
        <div aria-label="Herkomst" role="region" style={{ marginTop: 6, border: '1px solid #232a31', padding: 10, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
          {fout && <div role="alert" style={{ color: '#ff5f57' }}>Herkomst kon niet worden geladen: {fout}</div>}
          {!h && !fout && <div style={{ color: '#8a949e' }}>Laden…</div>}
          {h?.regels.map((x, i) => (
            <div key={i} style={{ display: 'grid', gridTemplateColumns: '92px minmax(0,1fr) minmax(0,1.2fr)', gap: 8 }}>
              <span style={{ fontFamily: "'JetBrains Mono',monospace", color: '#8a949e' }}>{wanneer(x.tijd)}</span>
              <span>{i === 0 ? x.wat : (KANAALWAT[x.wat] ?? x.wat)} · {x.door}</span>
              <span style={{ color: '#c3cad1' }}>via {x.kanaal}{x.noot ? ` · ${x.noot}` : ''}</span>
            </div>
          ))}
          {h?.keten && (
            // Audit 22: de hashketen van het logboek. Gebroken = rood, en welke regel.
            <div data-keten={h.keten.ok ? 'ok' : 'gebroken'} style={{ marginTop: 6, color: h.keten.ok ? '#8a949e' : '#ff5f57' }}>
              {h.keten.ok
                ? <>Logboek: {h.keten.lengte} regels, hashketen klopt · kop <span style={{ fontFamily: "'JetBrains Mono',monospace" }}>{h.keten.kop?.slice(0, 16)}…</span></>
                : <>Logboek: hashketen GEBROKEN, {h.keten.fouten.map(f => `regel ${f.volgnr ?? f.id}: ${f.fout}`).join('; ')}</>}
            </div>
          )}
          {h && h.fotos.length > 0 && <div style={{ marginTop: 6, color: '#8a949e', font: "700 11px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase' }}>Foto's</div>}
          {h?.fotos.map(f => (
            <div key={f.id} data-herkomst-foto style={{ display: 'flex', flexDirection: 'column', gap: 2, borderTop: '1px solid #161b20', paddingTop: 4 }}>
              <span>{wanneer(f.tijd)} · {f.door} · {Math.round(f.grootte / 1024)} kB</span>
              <span style={{ fontFamily: "'JetBrains Mono',monospace", color: '#8a949e', wordBreak: 'break-all' }}>{f.origineel ? 'kopie ' : ''}sha256 {f.sha256 ?? 'onbekend'}</span>
              {f.origineel
                ? <span data-origineel style={{ fontFamily: "'JetBrains Mono',monospace", color: '#c3cad1', wordBreak: 'break-all' }}>origineel sha256 {f.origineel.sha256} · {Math.round(f.origineel.grootte / 1024)} kB</span>
                : <span style={{ color: '#8a949e' }}>Origineel niet bewaard (alleen de verkleinde kopie).</span>}
              {f.opname && <span data-opname>Opgenomen {new Date(f.opname).toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam' })} · {f.opnameBron === 'exif' ? 'volgens de camera (EXIF)' : 'bestandstijd van het toestel'}</span>}
              <span style={{ color: '#8a949e' }}>{f.bekeken.length ? 'Bekeken door ' + f.bekeken.map(b => `${b.door ?? '?'} (${wanneer(b.tijd)})`).join(', ') : 'Nog door niemand bekeken.'}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// De melding in stappen (stap 2 van de herindeling, Boaz 25-12-2026: "1 gestroomlijnd
// proces met een logische lay out en makkelijke stappen"). Ontwerp:
// https://claude.ai/artifact/HXMkysN4B3pMdU6Je37Fud (artboard Na).
//
// Boven: vier stappen (Aannemen, Sturen, Volgen, Afronden) met één hoofdknop die zegt
// wat nu komt. Eronder tabs: Sturen, Gesprek, Beeld, Porto, Verloop. Wat bij een stap
// hoort staat in één tab, niet meer onder elkaar op één lange pagina.
import { useEffect, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { ApiFout, type MeldingDetail } from './api';
import { porto, type Uitzending } from './porto-api';
import { beeld, SOORTICOON, SOORTNAAM, type Beeld } from './beeld-api';

const GOUD = '#f2b33d', GROEN = '#4fd18b', ROOD = '#ff5f57', GRIJS = '#8a949e';
const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const tijd = (iso: string) => new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Amsterdam' });

export type Tab = 'sturen' | 'gesprek' | 'beeld' | 'porto' | 'verloop';
export const TABS: Tab[] = ['sturen', 'gesprek', 'beeld', 'porto', 'verloop'];

/** Welke stap: 0 aannemen, 1 sturen, 2 volgen, 4 klaar (alles afgevinkt). Uit de status, niets verzonnen. */
export function stapVan(r: MeldingDetail): number {
  if (r.status !== 'Nieuw' && r.status !== 'In behandeling') return 4;
  if (r.opdrachten.some(o => o.status !== 'Ingetrokken')) return 2;
  if (r.inBehandeling) return 1;
  return 0;
}

export function Stappen({ stap }: { stap: number }) {
  return (
    <ol aria-label="Stappen" data-stap={stap} style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0,1fr))', gap: 6 }}>
      {['Aannemen', 'Sturen', 'Volgen', 'Afronden'].map((naam, i) => {
        const klaar = i < stap, nu = i === stap;
        return (
          <li key={naam} aria-current={nu ? 'step' : undefined}
            style={{ padding: '6px 9px', border: `1px solid ${nu ? GOUD : klaar ? '#2c5a41' : '#232a31'}`, background: nu ? 'rgba(242,179,61,.10)' : klaar ? 'rgba(79,209,139,.07)' : '#12161a', color: nu ? GOUD : klaar ? GROEN : GRIJS, minWidth: 0 }}>
            <div style={{ font: "700 11px 'JetBrains Mono',monospace" }}>{klaar ? '✓' : `Stap ${i + 1}`}</div>
            <div style={{ fontWeight: 700, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{naam}</div>
          </li>
        );
      })}
    </ol>
  );
}

export function TabBalk({ tab, zet, tellers }: { tab: Tab; zet: (t: Tab) => void; tellers: Partial<Record<Tab, { n: number; goud?: boolean }>> }) {
  const naam: Record<Tab, [string, string]> = {
    sturen: ['Sturen', 'campaign'], gesprek: ['Gesprek', 'chat'], beeld: ['Beeld', 'videocam'], porto: ['Porto', 'settings_voice'], verloop: ['Verloop', 'timeline'],
  };
  return (
    <div role="tablist" aria-label="Bij deze melding" style={{ display: 'flex', flexWrap: 'wrap', gap: 2, padding: '6px 14px 0', borderBottom: '1px solid #232a31', background: '#0d1013' }}>
      {TABS.map(t => {
        const aan = t === tab, tel = tellers[t];
        return (
          <button key={t} role="tab" id={`tab-${t}`} aria-selected={aan} aria-controls="melding-tabpaneel" data-tab={t} onClick={() => zet(t)}
            style={{ display: 'flex', alignItems: 'center', gap: 6, border: 0, borderBottom: `2px solid ${aan ? GOUD : 'transparent'}`, background: 'transparent', color: aan ? '#e6e9ec' : GRIJS, padding: '9px 11px', cursor: 'pointer', fontSize: 14, fontWeight: 700, fontFamily: 'inherit' }}>
            {ms(naam[t][1], 17)}{naam[t][0]}
            {tel && tel.n > 0 && <span data-teller style={{ font: "700 11px 'JetBrains Mono',monospace", padding: '1px 6px', background: tel.goud ? GOUD : '#2c343c', color: tel.goud ? '#0a0c0e' : '#e6e9ec' }}>{tel.n}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** De uitzendingen bij deze melding, en die van rond de meldtijd om erbij te zetten. */
export function PortoTab({ r, magPorto, opGewijzigd }: { r: MeldingDetail; magPorto: boolean; opGewijzigd: () => void }) {
  const [lijst, setLijst] = useState<Uitzending[] | null>(null);
  const [aan, setAan] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const [koppelFout, setKoppelFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState<string | null>(null);
  const [spelen, setSpelen] = useState<string | null>(null);
  const laad = () => porto.overzicht(r.projectId).then(x => { setLijst(x.uitzendingen); setAan(x.aan); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  useEffect(() => {
    if (!magPorto) return;
    void laad();
    const t = setInterval(() => { if (document.visibilityState === 'visible') void laad(); }, 10_000);
    return () => clearInterval(t);
  }, [r.id, magPorto]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!magPorto) return <div style={{ fontSize: 13, color: GRIJS }}>Het portoverkeer is alleen voor de meldkamer (beheerder of centralist).</div>;
  if (fout) return <div role="alert" style={{ fontSize: 13, color: ROOD }}>Portoverkeer niet te laden: {fout}</div>;
  if (!lijst) return <div style={{ fontSize: 13, color: GRIJS }}>Laden…</div>;
  // Gekoppeld, plus wat vanaf 5 minuten vóór de melding binnenkwam (de lijst staat nieuwste eerst).
  const vanaf = new Date(r.tijd).getTime() - 5 * 60_000;
  const bij = lijst.filter(u => u.meldingen.some(m => m.id === r.id));
  const rond = lijst.filter(u => !u.meldingen.some(m => m.id === r.id) && new Date(u.begin).getTime() >= vanaf).slice(0, 30);
  async function koppel(u: Uitzending) {
    setBezig(u.id);
    try { await porto.koppel(r.id, [u.id]); setKoppelFout(null); await laad(); opGewijzigd(); } catch (e) { setKoppelFout((e as ApiFout).message); } finally { setBezig(null); }
  }
  const regel = (u: Uitzending, gekoppeld: boolean) => {
    const tekst = u.nagelezen ?? u.tekst;
    return (
      <div key={u.id} data-porto-regel={u.id} data-gekoppeld={gekoppeld} style={{ display: 'grid', gridTemplateColumns: '68px minmax(0,1fr) auto', gap: 10, alignItems: 'start', padding: '7px 0', borderBottom: '1px solid #161b20' }}>
        <span style={{ font: "600 12px 'JetBrains Mono',monospace" }}>{tijd(u.begin)}</span>
        <span style={{ minWidth: 0, fontSize: 13 }}>
          <span style={{ color: u.nagelezen ? '#e6e9ec' : tekst ? '#f5dfae' : GRIJS }}>{tekst ?? (u.tekstStand === 'wacht' ? 'Wordt uitgeschreven…' : 'Geen tekst')}</span>
          <span style={{ display: 'block', fontSize: 12, color: GRIJS }}>
            {[u.roepnamen.map(x => x.roepnaam).join(', '), u.nagelezen ? 'nagelezen' : tekst ? 'voorstel van de spraakherkenner' : '', u.kastje].filter(Boolean).join(' · ')}
          </span>
          {spelen === u.id && <audio controls autoPlay src={porto.audio(u.id)} style={{ width: '100%', height: 30, marginTop: 4 }} />}
        </span>
        <span style={{ display: 'flex', gap: 6 }}>
          {u.audio && <button aria-label={`Afspelen ${tijd(u.begin)}`} onClick={() => setSpelen(spelen === u.id ? null : u.id)}
            style={{ border: '1px solid #2c343c', background: 'transparent', color: '#c3cad1', padding: '3px 7px', cursor: 'pointer' }}>{ms(spelen === u.id ? 'stop' : 'play_arrow', 15)}</button>}
          {gekoppeld
            ? <span style={{ fontSize: 12, color: GROEN, padding: '4px 0' }}>✓ Gekoppeld</span>
            : <button disabled={bezig !== null} onClick={() => koppel(u)}
                style={{ border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', padding: '3px 9px', cursor: 'pointer', fontSize: 12 }}>Koppel</button>}
        </span>
      </div>
    );
  };
  return (
    <div data-tab-porto style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {koppelFout && <div role="alert" style={{ fontSize: 13, color: ROOD }}>Koppelen niet gelukt: {koppelFout}</div>}
      <div style={{ fontSize: 13, color: GRIJS }}>
        Goud is tekst van de spraakherkenner: nog niet nagelezen.{' '}
        <Link to={`/sak/portoverkeer?project=${r.projectId}`} style={{ color: GOUD }}>Hele log in Portoverkeer</Link>
      </div>
      <div style={{ font: "700 13px Barlow, sans-serif", color: GRIJS }}>Bij deze melding</div>
      {bij.length ? bij.map(u => regel(u, true)) : <div style={{ fontSize: 13, color: GRIJS }}>Nog geen uitzending bij deze melding.</div>}
      <div style={{ font: "700 13px Barlow, sans-serif", color: GRIJS, marginTop: 6 }}>Rond de meldtijd (vanaf {tijd(new Date(vanaf).toISOString())})</div>
      {rond.length ? rond.map(u => regel(u, false))
        : <div style={{ fontSize: 13, color: GRIJS }}>{aan ? 'Geen andere uitzendingen in die tijd.' : 'Opnemen staat uit voor dit evenement (Bediening › Portolog).'}</div>}
    </div>
  );
}

/** Camera's van dit evenement: wat live is, en de weg naar kijken en terugspoelen. */
export function BeeldTab({ r, magBeeld }: { r: MeldingDetail; magBeeld: boolean }) {
  const [b, setB] = useState<Beeld | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  useEffect(() => {
    if (!magBeeld) return;
    let weg = false;
    const laad = () => beeld.overzicht(r.projectId).then(x => { if (!weg) { setB(x); setFout(null); } }).catch((e: ApiFout) => { if (!weg) setFout(e.message); });
    laad();
    const t = setInterval(() => { if (document.visibilityState === 'visible') laad(); }, 5000);
    return () => { weg = true; clearInterval(t); };
  }, [r.projectId, magBeeld]);
  if (!magBeeld) return <div style={{ fontSize: 13, color: GRIJS }}>Camerabeeld is alleen voor de meldkamer (beheerder of centralist).</div>;
  if (fout && !b) return <div role="alert" style={{ fontSize: 13, color: ROOD }}>Beeld niet te laden: {fout}</div>;
  if (!b) return <div style={{ fontSize: 13, color: GRIJS }}>Laden…</div>;
  if (!b.aan) return <div data-tab-beeld="uit" style={{ fontSize: 13, color: GRIJS }}>Beeld staat uit voor dit evenement. Aanzetten: <Link to={`/sak/bediening?project=${r.projectId}&deel=beeld&van=meldkamer`} style={{ color: GOUD }}>Bediening › Beeld</Link>.</div>;
  const bronnen = b.bronnen.filter(x => x.actief).sort((x, y) => Number(y.live) - Number(x.live));
  // Kwijt, niet ingesteld of niet meer te verversen: dan weten we niet of een camera live is, en dat staat er.
  const kwijt = b.mediadienst.stand !== 'ok' || !!fout;
  return (
    <div data-tab-beeld="aan" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {kwijt && <div role="alert" style={{ fontSize: 13, color: ROOD }}>
        {fout ? `Beeld ververst niet: ${fout}` : b.mediadienst.stand === 'kwijt' ? 'De mediadienst antwoordt niet.' : 'De mediadienst is niet ingesteld.'} Of een camera live is, is nu onbekend.
      </div>}
      <div style={{ fontSize: 13, color: GRIJS }}>Meldtijd {tijd(r.tijd)}. Kijken en terugspoelen doe je op de pagina Beeld; daar bewaar je een opname ook bij deze melding.</div>
      {bronnen.length === 0 && <div style={{ fontSize: 13, color: GRIJS }}>Nog geen camera bij dit evenement.</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 8 }}>
        {bronnen.map(x => (
          <Link key={x.id} data-beeld-bron={x.naam} to={`/sak/beeld?project=${r.projectId}&bron=${x.id}`}
            style={{ border: `1px solid ${x.live && !kwijt ? GOUD : '#232a31'}`, padding: '8px 10px', color: '#e6e9ec', textDecoration: 'none', display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>{ms(SOORTICOON[x.soort], 17, { color: x.live ? GOUD : GRIJS })}{x.naam}</span>
            <span style={{ fontSize: 12, color: GRIJS }}>{SOORTNAAM[x.soort]}{x.positie ? ` · ${x.positie}` : ''}</span>
            <span style={{ fontSize: 12, color: kwijt ? ROOD : x.live ? GOUD : GRIJS }}>{kwijt ? 'Onbekend' : !x.aan ? 'Uit (Bediening)' : x.live ? `Live${x.liveSinds ? ' sinds ' + tijd(x.liveSinds) : ''}` : 'Geen beeld'}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

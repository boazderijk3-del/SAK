// Evenementendashboard (wens van Boaz, 08-12-2026). Geen ontwerp in het pakket:
// opgebouwd uit de bouwstenen van de meldkamer (kleuren, letters, randen).
//
// Regels die hier zichtbaar zijn:
// - "Binnen" draagt altijd wanneer en door wie het is doorgegeven; na 15 minuten
//   wordt het goud: hier moet een mens naar kijken (regel 4).
// - Nog niet geteld is "nog niet geteld", geen 0 (regel 1).
// - Geen verbinding is een rode balk, geen leeg dashboard (regel 2).
// - Alleen echte tellingen en gemeten tijden, met de periode erbij (regel 5).
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiFout, duur, geleden, tijd, useStroom, wanneer, type Dashboard as D, type Opdrachtgever } from './api';
import { Registreren } from './Registreren';

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const paneel: CSSProperties = { border: '1px solid #232a31', background: '#0d1013', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };
const kop: CSSProperties = { font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase', color: '#8a949e' };
const getal: CSSProperties = { font: "700 30px 'JetBrains Mono',monospace", lineHeight: 1 };
const OUD_MS = 15 * 60_000;
const INFO: [string, string][] = [['datum', 'Datum'], ['einddatum', 'Tot en met'], ['open', 'Open'], ['dicht', 'Dicht'], ['adres', 'Adres'], ['bijzonderheden', 'Bijzonderheden']];
// Een meerdaags feest hoeft geen einddatum te hebben: niet als "nog niet ingevuld" tellen.
const VERPLICHT = INFO.filter(([k]) => k !== 'einddatum');
const toon = (k: string, v: string) => (k === 'datum' || k === 'einddatum') && /^\d{4}-\d{2}-\d{2}$/.test(v)
  ? new Date(v + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : v;
const veld: CSSProperties = { width: '100%', minWidth: 0, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 14, colorScheme: 'dark' };
const STATUSKLEUR: Record<string, string> = { Nieuw: '#f2d64b', 'In behandeling': '#c9d1d9', Opgelost: '#4fd18b', Afgewezen: '#5b646d' };

export function Dashboard() {
  const [zoek, setZoek] = useSearchParams();
  const [ogs, setOgs] = useState<Opdrachtgever[] | null>(null);
  const [d, setD] = useState<D | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [nu, setNu] = useState(Date.now());
  const [melden, setMelden] = useState(false);
  const [bericht, setBericht] = useState<string | null>(null);
  const [bewerk, setBewerk] = useState<Record<string, string> | null>(null);
  const [infoFout, setInfoFout] = useState<string | null>(null);

  const projecten = useMemo(() => ogs?.flatMap(o => o.projecten.map(p => ({ ...p, og: o.naam }))) ?? [], [ogs]);
  const pid = zoek.get('project') ?? projecten[0]?.id ?? null;

  useEffect(() => { api.projecten().then(setOgs).catch((e: ApiFout) => setFout(e.message)); }, []);
  const laad = useCallback(() => {
    if (!pid) return;
    api.dashboard(pid).then(x => { setD(x); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  }, [pid]);
  useEffect(laad, [laad]);
  const verbonden = useStroom(laad);
  useEffect(() => { const t = setInterval(() => setNu(Date.now()), 15_000); return () => clearInterval(t); }, []);
  useEffect(() => { document.title = (d ? d.project.naam + ' · ' : '') + 'SAK · Dashboard'; }, [d]);

  const verschil = d ? new Date(d.serverTijd).getTime() - Date.now() : 0;
  const stuk = fout !== null || (d !== null && !verbonden);

  return (
    <div style={{ minHeight: '100vh', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif', display: 'flex', flexDirection: 'column' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', minHeight: 52, padding: '8px 14px', borderBottom: '1px solid #232a31', background: '#0d1013' }}>
        <a href="/" title="Wissel van programma" style={{ display: 'flex', alignItems: 'baseline', gap: 8, color: 'inherit', textDecoration: 'none' }}>
          <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: '#f2b33d', letterSpacing: '.06em' }}>SAK</span>
          <span style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: '#8a949e' }}>Dashboard</span>
        </a>
        <select aria-label="Evenement" value={pid ?? ''} onChange={e => setZoek({ project: e.target.value }, { replace: true })}
          style={{ background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, maxWidth: 300 }}>
          {projecten.map(p => <option key={p.id} value={p.id}>{p.og} · {p.naam}</option>)}
        </select>
        <div style={{ flex: 1 }} />
        <Link to={pid ? `/sak/meldkamer?project=${pid}` : '/sak/meldkamer'}
          style={{ display: 'flex', alignItems: 'center', gap: 6, border: '1px solid #2c343c', color: '#c3cad1', padding: '6px 10px', fontSize: 13, textDecoration: 'none' }}>
          {ms('notifications', 17)}Meldkamer
        </Link>
      </header>

      {stuk && (
        <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', background: 'rgba(255,95,87,.12)', borderBottom: '1px solid #ff5f57', color: '#ff5f57', fontSize: 13 }}>
          {ms('wifi_off', 18)}
          <span style={{ font: "700 12px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase' }}>Verbinding kwijt</span>
          <span style={{ color: '#e6e9ec' }}>{fout ?? 'Het dashboard wordt nu niet bijgewerkt.'} Wat je ziet kan verouderd zijn.</span>
        </div>
      )}

      {!d ? (
        <div style={{ padding: 24, color: '#8a949e' }}>{fout ? '' : projecten.length || !ogs ? 'Dashboard laden…' : 'Er is nog geen actief evenement.'}</div>
      ) : (
        <main style={{ padding: 16, display: 'grid', gridTemplateColumns: 'minmax(0,1.3fr) minmax(0,1fr)', gap: 16, alignItems: 'start' }}>
          {/* Evenement */}
          <section style={paneel} aria-label="Evenement">
            <div style={kop}>{d.project.opdrachtgever}</div>
            <h1 style={{ margin: 0, font: "700 40px/1 'Barlow Condensed',sans-serif", letterSpacing: '.02em', textTransform: 'uppercase' }}>{d.project.naam}</h1>
            {bewerk ? (
              <form aria-label="Evenement bewerken" onSubmit={async e => {
                e.preventDefault();
                // Soort en vaste openingstijden gaan ongewijzigd mee (die stel je in bij Opdrachten).
                const vast = d.project.info as unknown as { soort?: string; openingstijden?: unknown };
                try { setD(await api.info(d.project.id, { ...bewerk, soort: vast.soort ?? 'eenmalig', openingstijden: vast.openingstijden ?? {} } as unknown as Record<string, string>)); setBewerk(null); setInfoFout(null); }
                catch (x) { setInfoFout((x as ApiFout).message); }
              }} style={{ display: 'grid', gridTemplateColumns: 'max-content minmax(0,1fr)', gap: '6px 12px', alignItems: 'center', fontSize: 14 }}>
                {INFO.map(([k, l]) => [
                  <label key={k + 'l'} htmlFor={'info-' + k} style={{ color: '#8a949e' }}>{l}</label>,
                  k === 'bijzonderheden'
                    ? <textarea key={k} id={'info-' + k} rows={3} value={bewerk[k] ?? ''} maxLength={2000} onChange={e => setBewerk({ ...bewerk, [k]: e.target.value })} style={{ ...veld, fontFamily: 'inherit', resize: 'vertical' }} />
                    : <input key={k} id={'info-' + k} value={bewerk[k] ?? ''} maxLength={200} onChange={e => setBewerk({ ...bewerk, [k]: e.target.value })} style={veld}
                        type={k === 'datum' || k === 'einddatum' ? 'date' : k === 'open' || k === 'dicht' ? 'time' : 'text'} />,
                ])}
                <span />
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  <button type="submit" style={{ border: 0, background: '#f2b33d', color: '#0a0c0e', padding: '7px 14px', cursor: 'pointer', font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase' }}>Opslaan</button>
                  <button type="button" onClick={() => { setBewerk(null); setInfoFout(null); }} style={{ border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', padding: '6px 12px', cursor: 'pointer', fontSize: 13 }}>Annuleer</button>
                  {infoFout && <span role="alert" style={{ color: '#ff5f57', fontSize: 13 }}>{infoFout}</span>}
                </div>
              </form>
            ) : <>
            <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'max-content minmax(0,1fr)', gap: '4px 14px', fontSize: 14 }}>
              {INFO.filter(([k]) => d.project.info[k]).map(([k, l]) => [
                <dt key={k + 't'} style={{ color: '#8a949e' }}>{l}</dt>,
                <dd key={k + 'd'} style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{toon(k, d.project.info[k])}</dd>,
              ])}
            </dl>
            {(d.project.info as unknown as { soort?: string }).soort === 'doorlopend' && (
              <div style={{ fontSize: 13, color: '#c3cad1' }}>
                Doorlopend, vaste openingstijden: {Object.entries((d.project.info as unknown as { openingstijden?: Record<string, { open: string; dicht: string }> }).openingstijden ?? {})
                  .map(([dag, t]) => `${dag} ${t.open}–${t.dicht}`).join(' · ') || 'geen'}. De statistiek telt vanaf de laatste opening.
              </div>
            )}
            {(d.project.info as unknown as { soort?: string }).soort !== 'doorlopend' && VERPLICHT.some(([k]) => !d.project.info[k]) && (
              <div style={{ fontSize: 12, color: '#6b757f' }}>
                Nog niet ingevuld: {VERPLICHT.filter(([k]) => !d.project.info[k]).map(([, l]) => l.toLowerCase()).join(', ')}.
              </div>
            )}
            <button onClick={() => setBewerk(Object.fromEntries(INFO.map(([k]) => [k, d.project.info[k] ?? ''])))}
              style={{ alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: 5, border: '1px solid #2c343c', background: 'transparent', color: '#c3cad1', padding: '5px 10px', cursor: 'pointer', fontSize: 12 }}>
              {ms('edit', 15)}Gegevens aanpassen
            </button>
            </>}
          </section>

          {/* Binnen */}
          <Binnen d={d} pid={d.project.id} nu={nu + verschil} opGeteld={laad} />

          {/* Laatste meldingen */}
          <section style={paneel} aria-label="Laatste meldingen">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ ...kop, flex: 1 }}>Laatste meldingen</span>
              {!melden && (
                <button onClick={() => { setMelden(true); setBericht(null); }}
                  style={{ border: '1px solid #f2b33d', background: 'transparent', color: '#f2b33d', padding: '4px 9px', cursor: 'pointer', font: "700 11px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase' }}>
                  + Melding
                </button>
              )}
            </div>
            {melden && (
              <Registreren project={d.project.id} categorieen={d.categorieen} plekken={d.plekken}
                sluit={() => setMelden(false)}
                klaar={(_, open) => { setMelden(false); setBericht(open ? 'Melding staat open in de meldkamer.' : 'Geregistreerd als afgehandeld.'); laad(); }} />
            )}
            {bericht && <div role="status" style={{ fontSize: 13, color: '#4fd18b' }}>{bericht}</div>}
            {d.laatste.length === 0 && <div style={{ fontSize: 14, color: '#8a949e' }}>Nog geen meldingen bij dit evenement.</div>}
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {d.laatste.map(m => (
                <Link key={m.id} to={`/sak/meldkamer?project=${d.project.id}&m=${m.id}&filter=alle`}
                  style={{ display: 'grid', gridTemplateColumns: '46px minmax(0,1fr) auto', gap: 10, alignItems: 'baseline', padding: '8px 0', borderBottom: '1px solid #161b20', color: 'inherit', textDecoration: 'none' }}>
                  <span style={{ font: "600 12px 'JetBrains Mono',monospace" }}>{tijd(m.tijd)}</span>
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {m.bron === 'publiek' && <span style={{ font: "700 10px 'Barlow Condensed',sans-serif", letterSpacing: '.08em', padding: '1px 5px', background: '#c792ea', color: '#0a0c0e', marginRight: 6 }}>PUBLIEK</span>}
                      {m.tekst || m.type}
                    </span>
                    <span style={{ display: 'block', fontSize: 12, color: '#8a949e' }}>{m.nummer} · {m.locatie || 'locatie onbekend'} · {geleden(m.tijd, nu)}</span>
                  </span>
                  <span style={{ font: "700 11px 'Barlow Condensed',sans-serif", letterSpacing: '.08em', textTransform: 'uppercase', color: STATUSKLEUR[m.status] ?? '#8a949e' }}>{m.status}</span>
                </Link>
              ))}
            </div>
          </section>

          {/* Statistiek */}
          <section style={paneel} aria-label="Statistiek">
            <div style={kop}>
              {d.statistiek.standaardUren
                ? `Laatste ${d.statistiek.standaardUren} uur · sinds ${wanneer(d.statistiek.vanaf)}`
                : `Sinds de start · ${wanneer(d.statistiek.vanaf)}`}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 1, background: '#232a31', border: '1px solid #232a31' }}>
              {([
                ['Binnengekomen', d.statistiek.binnengekomen, '#e6e9ec'],
                ['Open', d.statistiek.open, d.statistiek.open ? '#f2d64b' : '#e6e9ec'],
                ['Opgelost', d.statistiek.opgelost, '#4fd18b'],
                ['Afgewezen', d.statistiek.afgewezen, '#e6e9ec'],
                [`Afgehandeld binnen ${d.statistiek.grensS / 60} min`, d.statistiek.afgehandeldBinnenGrens, '#e6e9ec'],
                ['Afhandeltijd (mediaan)', d.statistiek.mediaanAfhandelS === null ? '—' : duur(d.statistiek.mediaanAfhandelS * 1000), '#e6e9ec'],
              ] as const).map(([l, v, c]) => (
                <div key={l} style={{ background: '#0d1013', padding: '10px 12px', minWidth: 0 }}>
                  <div style={{ ...getal, fontSize: typeof v === 'string' ? 20 : 30, color: c }}>{v}</div>
                  <div style={{ fontSize: 12, color: '#8a949e', marginTop: 4 }}>{l}</div>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {(() => {
                const max = Math.max(1, ...d.statistiek.perCategorie.map(c => c.aantal));
                return d.statistiek.perCategorie.map(c => (
                  <div key={c.sleutel} style={{ display: 'grid', gridTemplateColumns: '22px minmax(0,1fr) 40px', gap: 8, alignItems: 'center' }}>
                    {ms(c.icoon, 18, { color: c.sleutel === 'ehbo' ? '#5cc8ff' : c.sleutel === 'website' ? '#c792ea' : '#8a949e' })}
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13 }}>{c.naam}</div>
                      <div style={{ height: 6, background: '#161b20', marginTop: 3 }}>
                        <div style={{ height: '100%', width: `${(c.aantal / max) * 100}%`, background: c.sleutel === 'ehbo' ? '#5cc8ff' : c.sleutel === 'website' ? '#c792ea' : '#c9d1d9' }} />
                      </div>
                    </div>
                    <span style={{ font: "700 16px 'JetBrains Mono',monospace", textAlign: 'right' }}>{c.aantal}</span>
                  </div>
                ));
              })()}
              {d.statistiek.overig > 0 && <div style={{ fontSize: 12, color: '#8a949e' }}>Plus {d.statistiek.overig} met een categorie die niet meer in de lijst staat.</div>}
            </div>
          </section>
        </main>
      )}
    </div>
  );
}

function Binnen({ d, pid, nu, opGeteld }: { d: D; pid: string; nu: number; opGeteld: () => void }) {
  const t = d.telling;
  const [inV, setIn] = useState('');
  const [uitV, setUit] = useState('');
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const oud = t ? nu - new Date(t.tijd).getTime() > OUD_MS : false;

  async function sla() {
    const i = Number(inV), u = Number(uitV);
    if (inV === '' || uitV === '' || !Number.isInteger(i) || !Number.isInteger(u) || i < 0 || u < 0) {
      setFout('Vul het totaal in én het totaal uit in, zoals de klikker ze aangeeft.'); return;
    }
    setBezig(true);
    try { await api.telling(pid, i, u); setIn(''); setUit(''); setFout(null); opGeteld(); }
    catch (e) { setFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }
  const veld: CSSProperties = { width: '100%', minWidth: 0, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '7px 8px', font: "600 16px 'JetBrains Mono',monospace" };

  return (
    <section aria-label="Binnen" style={{ ...paneel, borderColor: oud ? '#f2b33d' : '#232a31' }}>
      <div style={kop}>Binnen</div>
      {t ? (
        <>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
            <span data-testid="binnen" style={{ ...getal, fontSize: 56, color: oud ? '#f2b33d' : '#e6e9ec' }}>{t.binnen}</span>
            <span style={{ fontSize: 14, color: '#8a949e' }}>in {t.in} · uit {t.uit}</span>
          </div>
          <div style={{ fontSize: 13, color: oud ? '#f2b33d' : '#8a949e' }}>
            {(t.ingangen?.length ?? 0) > 1 ? `Oudste stand van ${geleden(t.tijd, nu)} geleden.` : <>Doorgegeven om {tijd(t.tijd)}{t.door ? ` door ${t.door}` : ''} ({geleden(t.tijd, nu)} geleden).</>}
            {oud && ' Een teller is langer dan 15 minuten niet doorgegeven: vraag om een nieuwe stand.'}
          </div>
          {(t.ingangen?.length ?? 0) > 1 && (
            <div aria-label="Per teller" style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 13 }}>
              {t.ingangen!.map(x => {
                const o = nu - new Date(x.tijd).getTime() > OUD_MS;
                return (
                  <div key={x.ingang} data-ingang={x.ingang || 'Algemeen'} style={{ display: 'flex', gap: 8, color: o ? '#f2b33d' : '#c3cad1' }}>
                    <span style={{ flex: 1 }}>{x.ingang || 'Algemeen (meldkamer)'}</span>
                    <span style={{ fontFamily: "'JetBrains Mono',monospace" }}>in {x.in} · uit {x.uit}</span>
                    <span style={{ color: '#8a949e' }}>{tijd(x.tijd)}{x.door ? ` · ${x.door}` : ''}</span>
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <div style={{ fontSize: 15, color: '#8a949e' }}>Nog niet geteld. Het aantal binnen verschijnt zodra de teller de eerste stand doorgeeft.</div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr) auto', gap: 6, alignItems: 'end' }}>
        <label style={{ fontSize: 12, color: '#8a949e', display: 'flex', flexDirection: 'column', gap: 3 }}>Totaal in
          <input inputMode="numeric" value={inV} onChange={e => setIn(e.target.value.replace(/\D/g, ''))} style={veld} />
        </label>
        <label style={{ fontSize: 12, color: '#8a949e', display: 'flex', flexDirection: 'column', gap: 3 }}>Totaal uit
          <input inputMode="numeric" value={uitV} onChange={e => setUit(e.target.value.replace(/\D/g, ''))}
            onKeyDown={e => { if (e.key === 'Enter') sla(); }} style={veld} />
        </label>
        <button disabled={bezig} onClick={sla}
          style={{ border: 0, background: '#f2b33d', color: '#0a0c0e', padding: '9px 14px', cursor: 'pointer', font: "700 12px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase' }}>
          Telling doorgeven
        </button>
      </div>
      {fout && <div role="alert" style={{ fontSize: 13, color: '#ff5f57' }}>{fout}</div>}
      <div style={{ fontSize: 12, color: '#6b757f' }}>Het deurteam telt op de telefoon (tab Deur) en dat komt hier vanzelf binnen. Hier invoeren is de algemene telling, bijvoorbeeld van een handklikker.</div>
    </section>
  );
}

// Gesprekken met melders (meldpagina) en via WhatsApp (Boaz, 09-12-2026).
// Geen ontwerp in het pakket: zelfde onderdelen als Berichten.tsx (donker,
// Barlow, goud = hier moet een mens naar kijken).
//
// - GesprekBlok: in het detail van een melding. Vaste teksten met één druk,
//   eigen tekst, en per bericht of het aankwam (WhatsApp).
// - GesprekkenPaneel: rechts in de meldkamer. Wat binnenkwam en nog geen
//   melding is (WhatsApp), met indelen: melding, informatie, of los bericht.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ApiFout, gesprekApi, tijd, type Gesprek, type Melding, type Prio, type Snelknop, type WhatsappStand } from './api';
import { uuid7 } from './uuid7';

const ms = (size: number, extra: CSSProperties = {}): CSSProperties =>
  ({ fontFamily: "'Material Symbols Sharp'", fontSize: size, lineHeight: 1, fontFeatureSettings: "'liga'", ...extra });
const Icoon = ({ n, s, st }: { n: string; s: number; st?: CSSProperties }) => <span aria-hidden="true" style={ms(s, st)}>{n}</span>;
const GOUD = '#f2b33d', GROEN = '#4fd18b', ROOD = '#ff5f57', WA = '#25d366';
const klein: CSSProperties = { border: '1px solid #2c343c', background: 'transparent', color: '#c3cad1', padding: '4px 8px', cursor: 'pointer', fontSize: 12 };
const STATUS: Record<string, [string, string]> = {
  wacht: ['schedule', '#8a949e'], bezig: ['schedule', '#8a949e'], verstuurd: ['check', '#8a949e'], afgeleverd: ['done_all', '#8a949e'],
  gelezen: ['done_all', '#5cc8ff'], mislukt: ['error', ROOD], ontvangen: ['', ''],
};

let snelCache: Snelknop[] = [];

export function kanaalNaam(g: Gesprek) {
  return g.kanaal === 'whatsapp' ? `WhatsApp${g.naam ? ' · ' + g.naam : ''}${g.telefoon ? ' ' + g.telefoon : ''}` : 'Melder via de meldpagina';
}

/** Eén gesprek: de berichten en antwoorden. */
export function GesprekVenster({ g, bijgewerkt, compact = false }: { g: Gesprek; bijgewerkt: (g: Gesprek) => void; compact?: boolean }) {
  const [snel, setSnel] = useState<Snelknop[]>(snelCache);
  const [tekst, setTekst] = useState('');
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const onder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (snelCache.length) return;
    gesprekApi.lijst(null).then(d => { snelCache = d.snel; setSnel(d.snel); }).catch(() => {});
  }, []);
  useEffect(() => { onder.current?.scrollIntoView({ block: 'nearest' }); }, [g.berichten?.length]);
  // Open op het scherm = gelezen.
  useEffect(() => { if (g.ongelezen > 0) gesprekApi.gelezen(g.id).then(bijgewerkt).catch(() => {}); }, [g.id, g.ongelezen, bijgewerkt]);

  async function stuur(body: { tekst?: string; snelknop?: string }) {
    setBezig(true);
    try { bijgewerkt(await gesprekApi.stuur(g.id, { id: uuid7(), ...body })); setTekst(''); setFout(null); }
    catch (e) { setFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }
  const dicht = !!g.gesloten;
  const buiten = g.kanaal === 'whatsapp' && g.venster && !g.venster.open;
  return (
    <div data-gesprek={g.id} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: compact ? 260 : 340, overflowY: 'auto', padding: 2 }}>
        {(g.berichten ?? []).length === 0 && (
          <div style={{ fontSize: 12, color: '#8a949e' }}>
            {g.kanaal === 'web' ? 'De melder heeft nog niets geschreven. Je kunt wel al een vraag sturen: die ziet hij op de meldpagina.' : 'Nog geen berichten.'}
          </div>
        )}
        {(g.berichten ?? []).map(b => {
          const uit = b.richting === 'uit';
          const [ic, kl] = STATUS[b.status] ?? ['', ''];
          return (
            <div key={b.id} data-richting={b.richting} data-automatisch={b.automatisch ?? undefined} style={{ alignSelf: uit ? 'flex-end' : 'flex-start', maxWidth: '86%', padding: '6px 9px',
              background: uit ? '#1a2128' : 'rgba(242,179,61,.10)', border: `1px solid ${uit ? '#2c343c' : 'rgba(242,179,61,.45)'}` }}>
              <div style={{ fontSize: 13, lineHeight: 1.4, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{b.tekst}</div>
              <div style={{ display: 'flex', gap: 5, alignItems: 'center', justifyContent: 'flex-end', fontSize: 11, color: '#8a949e', marginTop: 2 }}>
                {uit ? (b.automatisch ? 'Automatisch' : (b.door ?? 'Meldkamer')) : g.kanaal === 'whatsapp' ? (g.naam || 'Afzender') : 'Melder'} · {tijd(b.tijd)}
                {uit && ic && <Icoon n={ic} s={13} st={{ color: kl }} />}
              </div>
              {b.status === 'mislukt' && <div role="alert" style={{ fontSize: 11, color: ROOD }}>Niet aangekomen{b.fout ? `: ${b.fout}` : ''}</div>}
            </div>
          );
        })}
        <div ref={onder} />
      </div>
      {dicht ? <div style={{ fontSize: 12, color: '#8a949e' }}>Dit gesprek is gesloten.</div> : <>
        {buiten && (
          <div style={{ fontSize: 12, color: GOUD, lineHeight: 1.4 }}>
            Laatste bericht van deze persoon is meer dan 24 uur oud. WhatsApp staat dan alleen een goedgekeurd sjabloon toe
            {g.venster?.sjabloon ? ': je tekst gaat in het sjabloon.' : ', en dat is niet ingesteld. Bellen kan wel.'}
          </div>
        )}
        <div role="group" aria-label="Vaste teksten" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {snel.map(s => (
            <button key={s.sleutel} disabled={bezig} title={s.tekst + (s.antwoorden?.length ? `\nKnoppen: ${s.antwoorden.join(' / ')}` : '')}
              onClick={() => stuur({ snelknop: s.sleutel })} style={{ ...klein, color: '#e6e9ec', display: 'flex', alignItems: 'center', gap: 4 }}>
              {s.antwoorden?.length ? <Icoon n="smart_button" s={14} st={{ color: GOUD }} /> : null}
              {s.tekst.length > 34 ? s.tekst.slice(0, 32) + '…' : s.tekst}
            </button>
          ))}
        </div>
        <form onSubmit={e => { e.preventDefault(); if (tekst.trim()) void stuur({ tekst }); }} style={{ display: 'flex', gap: 6 }}>
          <input aria-label="Antwoord aan de melder" value={tekst} onChange={e => setTekst(e.target.value)} maxLength={2000}
            placeholder={g.kanaal === 'whatsapp' ? 'Antwoord via WhatsApp…' : 'Antwoord aan de melder…'}
            style={{ flex: 1, minWidth: 0, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '7px 9px', fontSize: 13 }} />
          <button type="submit" disabled={bezig || !tekst.trim()}
            style={{ border: 0, background: tekst.trim() ? GOUD : '#5b646d', color: '#0a0c0e', padding: '7px 11px', cursor: 'pointer', fontSize: 13 }}>Stuur</button>
        </form>
      </>}
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 12 }}>{fout}</div>}
    </div>
  );
}

/** In het detail van een melding: elk gesprek dat erbij hoort. */
export function GesprekBlok({ gesprekken, sectiekop, sectietitel, ververs }: {
  gesprekken: Gesprek[]; sectiekop: CSSProperties; sectietitel: CSSProperties; ververs: () => void;
}) {
  if (!gesprekken.length) return null;
  return (
    <div>
      <div style={sectiekop}>
        <span style={sectietitel}>Gesprek met de melder</span>
        {gesprekken.some(g => g.ongelezen > 0) && <span style={{ fontSize: 11, padding: '1px 6px', background: GOUD, color: '#0a0c0e' }}>nieuw</span>}
      </div>
      {gesprekken.map(g => (
        <div key={g.id} style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#8a949e' }}>
            <Icoon n={g.kanaal === 'whatsapp' ? 'chat' : 'language'} s={15} st={{ color: g.kanaal === 'whatsapp' ? WA : '#8a949e' }} />
            {kanaalNaam(g)}{g.soort === 'informatie' ? ' · extra informatie' : ''}
          </div>
          <GesprekVenster g={g} bijgewerkt={ververs} />
        </div>
      ))}
    </div>
  );
}

const TYPES = ['Vechtpartij', 'Overlast', 'Onwel', 'Verdachte situatie', 'Onveilige situatie', 'Overig'];

/** Rechts in de meldkamer: binnengekomen gesprekken, met indelen. */
export function GesprekkenPaneel({ project, meldingen, ververs, kies, sluit }: {
  project: string; meldingen: Melding[]; ververs: number; kies: (meldingId: string) => void; sluit: () => void;
}) {
  const [d, setD] = useState<{ gesprekken: Gesprek[]; whatsapp: WhatsappStand } | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [open, setOpen] = useState<Gesprek | null>(null);
  const [indeel, setIndeel] = useState<{ type: string; prioriteit: Prio; locatie: string; melding: string } | null>(null);
  const [bezig, setBezig] = useState(false);
  const laad = () => gesprekApi.lijst(project).then(x => { setD(x); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  useEffect(() => { void laad(); }, [project, ververs]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) gesprekApi.een(open.id).then(setOpen).catch(() => {}); }, [ververs]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function doe(f: () => Promise<unknown>) {
    setBezig(true);
    try { await f(); setFout(null); } catch (e) { setFout((e as ApiFout).message); } finally { setBezig(false); }
  }
  const openMeldingen = meldingen.filter(m => m.status === 'Nieuw' || m.status === 'In behandeling');
  return (
    <aside aria-label="Gesprekken" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, background: '#0d1013', borderLeft: '1px solid #232a31' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', borderBottom: '1px solid #232a31' }}>
        <Icoon n="chat" s={18} st={{ color: GOUD }} />
        <span style={{ font: "700 15px Barlow, sans-serif", flex: 1 }}>Gesprekken</span>
        <button onClick={sluit} aria-label="Sluit gesprekken" style={klein}><Icoon n="close" s={15} /></button>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        {d && (
          <div style={{ fontSize: 12, color: d.whatsapp.aangesloten ? '#8a949e' : GOUD, display: 'flex', gap: 6, alignItems: 'center' }}>
            <Icoon n="chat" s={14} st={{ color: d.whatsapp.aangesloten ? WA : '#5b646d' }} />
            {d.whatsapp.aangesloten
              ? (d.whatsapp.project ? `WhatsApp aan, berichten komen binnen bij ${d.whatsapp.project.naam}.` : 'WhatsApp aangesloten, maar aan geen evenement gekoppeld (Beheer).')
              : 'WhatsApp is nog niet aangesloten. Gesprekken via de meldpagina werken wel.'}
          </div>
        )}
        {fout && <div role="alert" style={{ color: ROOD, fontSize: 12 }}>{fout}</div>}
        {d === null && !fout && <div style={{ fontSize: 13, color: '#8a949e' }}>Laden…</div>}
        {d && d.gesprekken.length === 0 && (
          <div style={{ fontSize: 13, color: '#8a949e', padding: '10px 0' }}>Geen open gesprekken. Als een melder of iemand via WhatsApp schrijft, staat het hier.</div>
        )}
        {d?.gesprekken.map(g => {
          const kies_ = () => { if (g.meldingId) kies(g.meldingId); else { setOpen(g); setIndeel(null); } };
          const aan = open?.id === g.id;
          return (
            <div key={g.id} data-gesprek-rij={g.id} style={{ border: `1px solid ${g.soort === null ? GOUD : aan ? '#3a434c' : '#232a31'}`, background: aan ? '#12161a' : 'transparent' }}>
              <button onClick={kies_} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '8px 9px', border: 0, background: 'transparent', color: '#e6e9ec', cursor: 'pointer', textAlign: 'left' }}>
                <Icoon n={g.kanaal === 'whatsapp' ? 'chat' : 'language'} s={17} st={{ color: g.kanaal === 'whatsapp' ? WA : '#8a949e' }} />
                <span style={{ flex: 1, minWidth: 0, fontSize: 13 }}>
                  {kanaalNaam(g)}
                  <span style={{ display: 'block', fontSize: 11, color: g.soort === null ? GOUD : '#8a949e' }}>
                    {g.soort === null ? 'Nog niet ingedeeld' : g.soort === 'bericht' ? 'Los bericht' : g.soort === 'informatie' ? 'Informatie bij een melding' : 'Bij een melding'}
                    {g.laatst ? ` · ${tijd(g.laatst)}` : ''}
                  </span>
                </span>
                {g.ongelezen > 0 && <span style={{ minWidth: 20, padding: '1px 5px', background: GOUD, color: '#0a0c0e', font: "700 11px 'JetBrains Mono',monospace", textAlign: 'center' }}>{g.ongelezen}</span>}
              </button>
              {aan && open && (
                <div style={{ padding: '0 9px 9px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <GesprekVenster g={open} compact bijgewerkt={x => { setOpen(x); void laad(); }} />
                  {open.soort === null && !open.gesloten && (indeel === null ? (
                    <div role="group" aria-label="Indelen" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      <span style={{ width: '100%', fontSize: 11, color: '#8a949e', letterSpacing: '.08em', textTransform: 'uppercase' }}>Indelen als</span>
                      <button style={{ ...klein, borderColor: GOUD, color: GOUD }} onClick={() => setIndeel({ type: 'Overig', prioriteit: 'P2', locatie: '', melding: '' })}>Melding / informatie</button>
                      <button style={klein} disabled={bezig} onClick={() => doe(async () => { setOpen(await gesprekApi.indelen(open.id, { soort: 'bericht' })); await laad(); })}>Los bericht</button>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, borderTop: '1px solid #232a31', paddingTop: 8 }}>
                      <div style={{ fontSize: 12, color: '#8a949e' }}>Nieuwe melding:</div>
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        <select aria-label="Soort melding" value={indeel.type} onChange={e => setIndeel({ ...indeel, type: e.target.value })}
                          style={{ background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '4px 6px', fontSize: 12 }}>
                          {TYPES.map(t => <option key={t}>{t}</option>)}
                        </select>
                        {(['P1', 'P2', 'P3'] as Prio[]).map(p => (
                          <button key={p} aria-pressed={indeel.prioriteit === p} onClick={() => setIndeel({ ...indeel, prioriteit: p })}
                            style={{ ...klein, background: indeel.prioriteit === p ? '#2c343c' : 'transparent', color: '#e6e9ec' }}>{p}</button>
                        ))}
                        <input aria-label="Locatie" value={indeel.locatie} onChange={e => setIndeel({ ...indeel, locatie: e.target.value })} placeholder="Locatie"
                          style={{ flex: 1, minWidth: 90, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '4px 6px', fontSize: 12 }} />
                      </div>
                      <button disabled={bezig} style={{ ...klein, borderColor: GOUD, color: GOUD }}
                        onClick={() => doe(async () => { const x = await gesprekApi.indelen(open.id, { soort: 'melding', type: indeel.type, prioriteit: indeel.prioriteit, locatie: indeel.locatie }); setOpen(null); await laad(); if (x.meldingId) kies(x.meldingId); })}>
                        Maak melding
                      </button>
                      <div style={{ fontSize: 12, color: '#8a949e' }}>Of: extra informatie bij een open melding:</div>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <select aria-label="Bij melding" value={indeel.melding} onChange={e => setIndeel({ ...indeel, melding: e.target.value })}
                          style={{ flex: 1, minWidth: 0, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '4px 6px', fontSize: 12 }}>
                          <option value="">Kies een melding…</option>
                          {openMeldingen.map(m => <option key={m.id} value={m.id}>{m.nummer} · {m.type} · {m.locatie || 'onbekend'}</option>)}
                        </select>
                        <button disabled={bezig || !indeel.melding} style={klein}
                          onClick={() => doe(async () => { await gesprekApi.indelen(open.id, { soort: 'informatie', melding: indeel.melding }); setOpen(null); await laad(); kies(indeel.melding); })}>
                          Koppel
                        </button>
                      </div>
                      <button style={{ ...klein, alignSelf: 'flex-start' }} onClick={() => setIndeel(null)}>Annuleer</button>
                    </div>
                  ))}
                  {!open.gesloten && open.soort !== 'melding' && (
                    <button style={{ ...klein, alignSelf: 'flex-start' }} disabled={bezig}
                      onClick={() => doe(async () => { await gesprekApi.sluiten(open.id); setOpen(null); await laad(); })}>Gesprek sluiten</button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}

/** Beheer (alleen beheerder): staat WhatsApp aan, en bij welk evenement komen nieuwe gesprekken binnen. */
export function WhatsappBeheer({ projecten, paneel, kop }: { projecten: { id: string; naam: string }[]; paneel: CSSProperties; kop: CSSProperties }) {
  const [st, setSt] = useState<WhatsappStand | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  useEffect(() => { gesprekApi.whatsapp().then(setSt).catch((e: ApiFout) => setFout(e.status === 403 ? null : e.message)); }, []);
  if (!st && !fout) return null;     // geen beheerder: niet tonen
  return (
    <section style={paneel} aria-label="WhatsApp">
      <div style={kop}>WhatsApp</div>
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 13 }}>{fout}</div>}
      {st && <>
        <div style={{ color: st.aangesloten ? GROEN : GOUD, fontSize: 13 }}>
          {st.aangesloten ? `● Aangesloten via ${st.aanbieder === 'twilio' ? 'Twilio' : 'Meta'}` : <>○ Nog niet aangesloten: vul de sleutels in onder <a href="/sak/systeem" style={{ color: GOUD }}>Systeem</a>.</>}
          {st.aangesloten && !st.sjabloon && <span style={{ color: '#8a949e' }}> · geen sjabloon: na 24 uur stilte kun je niet meer terugschrijven</span>}
        </div>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, flexWrap: 'wrap' }}>
          Nieuwe gesprekken komen binnen bij
          <select aria-label="WhatsApp-evenement" value={st.project?.id ?? ''}
            onChange={e => gesprekApi.koppel(e.target.value || null).then(setSt).catch((x: ApiFout) => setFout(x.message))}
            style={{ background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '5px 8px', fontSize: 13 }}>
            <option value="">geen (niet aannemen)</option>
            {projecten.map(p => <option key={p.id} value={p.id}>{p.naam}</option>)}
          </select>
        </label>
        <div style={{ fontSize: 12, color: '#8a949e' }}>Berichten van onbekende nummers komen in de meldkamer onder Gesprekken; daar deel je ze in als melding, informatie of los bericht.</div>
      </>}
    </section>
  );
}

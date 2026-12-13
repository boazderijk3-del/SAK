// Materiaal: portofoons, oortjes, hesjes uitgeven, innemen en kapot melden
// (Boaz, 08-12-2026). Geen ontwerp in het pakket: bouwstenen van Beheer.
//
// - Kapot gemeld staat bovenaan in goud: hier moet een mens naar kijken.
// - Defect gaat niet uit. Werkend innemen haalt een defect niet weg; alleen
//   Gerepareerd, Vervangen of Afschrijven doet dat.
import { KOP } from './stijl';
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiFout, beheer, geleden, materiaal as mat, wanneer, type BeheerPersoon, type Ding, type Opdrachtgever, type Voorraad } from './api';

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const paneel: CSSProperties = { border: '1px solid #232a31', background: '#0d1013', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };
const kop: CSSProperties = { ...KOP };
const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, minWidth: 0 };
const knop = (sterk = false, kleur = '#f2b33d'): CSSProperties => ({
  border: sterk ? 0 : '1px solid #2c343c', background: sterk ? kleur : 'transparent', color: sterk ? '#0a0c0e' : '#c3cad1',
  padding: '5px 9px', cursor: 'pointer', fontSize: 13, fontWeight: sterk ? 700 : 400, whiteSpace: 'nowrap',
});
const STAATKLEUR: Record<Ding['staat'], string> = { Werkend: '#4fd18b', Defect: '#ff5f57', Weg: '#5b646d' };
type Actie = { id: string; soort: 'uitgeven' | 'innemen' | 'kapot'; wie: string; tekst: string; melding: string };

export function Materiaal() {
  const [zoek, setZoek] = useSearchParams();
  const [ogs, setOgs] = useState<Opdrachtgever[] | null>(null);
  const [v, setV] = useState<Voorraad | null>(null);
  const [mensen, setMensen] = useState<BeheerPersoon[]>([]);
  const [fout, setFout] = useState<string | null>(null);
  const [melding, setMelding] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const [soort, setSoort] = useState<string>('Alles');
  const [actie, setActie] = useState<Actie | null>(null);
  const [nieuw, setNieuw] = useState({ soort: 'Portofoon', codes: '' });
  const [groep, setGroep] = useState('');
  // Service medewerker (veld.py): uitgeven, innemen en kapot melden; niet toevoegen of afmelden.
  const [rol, setRol] = useState<string | null>(null);
  const beperkt = rol === 'service' || rol === 'hoofd beveiliging';

  const projecten = useMemo(() => ogs?.flatMap(o => o.projecten.map(p => ({ ...p, og: o.naam }))) ?? [], [ogs]);
  const pid = zoek.get('project') ?? projecten[0]?.id ?? null;

  useEffect(() => { api.projecten().then(setOgs).catch((e: ApiFout) => setFout(e.message)); }, []);
  const laad = useCallback(() => {
    if (!pid && !ogs) return;   // eerst weten welk evenement
    mat.overzicht(pid).then(x => { setV(x); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
    if (pid) beheer.overzicht(pid).then(b => { setMensen(b.personeel.filter(p => p.stand !== 'Ingetrokken')); setRol(b.ik.rol); }).catch(() => {});
  }, [pid, ogs]);
  useEffect(laad, [laad]);
  useEffect(() => { document.title = 'SAK · Materiaal'; }, []);

  async function doe(f: () => Promise<Voorraad>, na?: () => void) {
    setBezig(true); setMelding(null);
    try { setV(await f()); na?.(); setActie(null); }
    catch (e) { setMelding((e as ApiFout).message); }
    finally { setBezig(false); }
  }

  const alles = v?.materiaal ?? [];
  const defect = alles.filter(m => m.staat === 'Defect');
  const lijst = alles.filter(m => soort === 'Alles' || m.soort === soort);
  const telling = (s: string) => {
    const x = alles.filter(m => m.soort === s);
    return { totaal: x.length, uit: x.filter(m => m.uitgifte).length, defect: x.filter(m => m.staat === 'Defect').length };
  };

  return (
    <div style={{ minHeight: '100vh', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif', display: 'flex', flexDirection: 'column' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', minHeight: 52, padding: '8px 14px', borderBottom: '1px solid #232a31', background: '#0d1013' }}>
        <a href="/" title="Wissel van programma" style={{ display: 'flex', alignItems: 'baseline', gap: 8, color: 'inherit', textDecoration: 'none' }}>
          <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: '#f2b33d', letterSpacing: '.06em' }}>SAK</span>
          <span style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: '#8a949e' }}>Materiaal</span>
        </a>
        <select aria-label="Evenement" value={pid ?? ''} onChange={e => setZoek({ project: e.target.value }, { replace: true })} style={{ ...invoer, maxWidth: 300 }}>
          {projecten.map(p => <option key={p.id} value={p.id}>{p.og} · {p.naam}</option>)}
        </select>
        <div style={{ flex: 1 }} />
        <Link to={pid ? `/sak/beheer?project=${pid}` : '/sak/beheer'} style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>{ms('badge', 17)}{rol === 'service' ? 'In- en uitchecken' : 'Beheer'}</Link>
        {beperkt
          ? <a href="/sak/mobiel" style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>{ms('smartphone', 17)}Mijn app</a>
          : <Link to={pid ? `/sak/meldkamer?project=${pid}` : '/sak/meldkamer'} style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>{ms('notifications', 17)}Meldkamer</Link>}
      </header>

      {fout && (
        <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', background: 'rgba(255,95,87,.12)', borderBottom: '1px solid #ff5f57', fontSize: 13 }}>
          {ms('error', 18, { color: '#ff5f57' })}<span>{fout} Wat je ziet kan verouderd zijn.</span>
        </div>
      )}
      {melding && (
        <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', background: 'rgba(242,179,61,.1)', borderBottom: '1px solid #f2b33d', fontSize: 13 }}>
          {ms('info', 18, { color: '#f2b33d' })}<span style={{ flex: 1 }}>{melding}</span>
          <button onClick={() => setMelding(null)} style={knop()}>Sluit</button>
        </div>
      )}

      {!v ? (
        <div style={{ padding: 24, color: '#8a949e' }}>{fout ? '' : 'Materiaal laden…'}</div>
      ) : (
        <main style={{ padding: 16, display: 'grid', gridTemplateColumns: 'minmax(0,2fr) minmax(280px,1fr)', gap: 16, alignItems: 'start' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
            {defect.length > 0 && (
              <section aria-label="Kapot gemeld" style={{ ...paneel, borderColor: '#f2b33d' }}>
                <div style={{ ...kop, color: '#f2b33d' }}>Kapot gemeld · {defect.length}</div>
                <div style={{ fontSize: 13, color: '#c3cad1' }}>Gaat niet meer uit tot iemand het gerepareerd, vervangen of afgeschreven afmeldt.</div>
                {defect.map(m => (
                  <div key={m.id} data-defect={m.code} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', borderTop: '1px solid #232a31', paddingTop: 8 }}>
                    <div style={{ flex: 1, minWidth: 0, fontSize: 13 }}>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{m.soort} {m.code}{m.uitgifte && <span style={{ color: '#f2b33d', fontWeight: 400 }}> · nog bij {m.uitgifte.naam}</span>}</div>
                      {m.defecten.map(d => (
                        <div key={d.id} style={{ color: '#c3cad1' }}>
                          {d.omschrijving} <span style={{ color: '#8a949e' }}>· {d.door}, {wanneer(d.tijd)}{d.melding ? ` · bij ${d.melding}` : ''}</span>
                        </div>
                      ))}
                    </div>
                    {!m.uitgifte && !beperkt && (
                      <div style={{ display: 'flex', gap: 4 }}>
                        {(['Gerepareerd', 'Vervangen'] as const).map(a => (
                          <button key={a} disabled={bezig} onClick={() => doe(() => mat.afhandelen(m.id, a))} style={knop()}>{a}</button>
                        ))}
                        <button disabled={bezig} onClick={() => doe(() => mat.afhandelen(m.id, 'Afgeschreven'))} style={knop()}>Afschrijven</button>
                      </div>
                    )}
                  </div>
                ))}
              </section>
            )}

            <section aria-label="Voorraad" style={paneel}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span style={{ ...kop, flex: 1 }}>Voorraad</span>
                {['Alles', ...v.soorten].map(s => (
                  <button key={s} aria-pressed={soort === s} onClick={() => setSoort(s)} style={knop(soort === s, '#e6e9ec')}>
                    {s}{s !== 'Alles' && ` (${telling(s).totaal})`}
                  </button>
                ))}
              </div>
              {alles.length === 0 ? (
                <div style={{ padding: 14, border: '1px dashed #2c343c', color: '#8a949e', fontSize: 14 }}>Nog geen materiaal. Voeg rechts de nummers toe die op de spullen staan.</div>
              ) : lijst.length === 0 ? (
                <div style={{ padding: 14, border: '1px dashed #2c343c', color: '#8a949e', fontSize: 14 }}>Geen {soort.toLowerCase()} in de voorraad.</div>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ textAlign: 'left', color: '#8a949e' }}>
                      {['Nummer', 'Soort', 'Staat', 'Bij', ''].map(h => <th key={h} style={{ padding: 6, borderBottom: '1px solid #232a31', fontWeight: 500 }}>{h}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {lijst.map(m => {
                      const a = actie?.id === m.id ? actie : null;
                      return (
                        <tr key={m.id} data-ding={m.code} style={{ borderBottom: '1px solid #1a2026', opacity: m.staat === 'Weg' ? 0.5 : 1 }}>
                          <td style={{ padding: 6, font: "600 13px 'JetBrains Mono',monospace" }}>{m.code}</td>
                          <td style={{ padding: 6 }}>{m.soort}</td>
                          <td style={{ padding: 6, color: STAATKLEUR[m.staat], fontWeight: 600 }}>{m.staat}</td>
                          <td style={{ padding: 6 }}>
                            {m.uitgifte ? (
                              <span>{m.uitgifte.naam} <span style={{ color: '#8a949e' }}>· {geleden(m.uitgifte.sinds)}{m.uitgifte.ditProject ? '' : ' · ander evenement'}</span></span>
                            ) : <span style={{ color: '#8a949e' }}>In de bak</span>}
                          </td>
                          <td style={{ padding: 6, textAlign: 'right' }}>
                            {a?.soort === 'uitgeven' ? (
                              <span style={{ display: 'inline-flex', gap: 4 }}>
                                <select aria-label={`Uitgeven aan`} value={a.wie} onChange={e => setActie({ ...a, wie: e.target.value })} style={invoer}>
                                  <option value="">Kies wie…</option>
                                  {mensen.map(p => <option key={p.id} value={p.id}>{p.naam}{p.rol ? ` · ${p.rol}` : ''}</option>)}
                                </select>
                                <button disabled={bezig || !a.wie || !pid} onClick={() => doe(() => mat.uitgeven(m.id, pid!, a.wie))} style={knop(true)}>Geef</button>
                                <button onClick={() => setActie(null)} style={knop()}>Nee</button>
                              </span>
                            ) : a?.soort === 'innemen' ? (
                              <span style={{ display: 'inline-flex', gap: 4 }}>
                                <button disabled={bezig} onClick={() => doe(() => mat.innemen(m.id, true))} style={knop(true, '#4fd18b')}>Werkend</button>
                                <input aria-label="Wat is er kapot" placeholder="Wat is er kapot?" value={a.tekst} onChange={e => setActie({ ...a, tekst: e.target.value })} style={{ ...invoer, width: 150 }} />
                                <button disabled={bezig || !a.tekst.trim()} onClick={() => doe(() => mat.innemen(m.id, false, a.tekst))} style={knop(true, '#ff5f57')}>Kapot</button>
                                <button onClick={() => setActie(null)} style={knop()}>Nee</button>
                              </span>
                            ) : a?.soort === 'kapot' ? (
                              <span style={{ display: 'inline-flex', gap: 4 }}>
                                <input aria-label="Wat is er kapot" placeholder="Wat is er kapot?" value={a.tekst} onChange={e => setActie({ ...a, tekst: e.target.value })} style={{ ...invoer, width: 150 }} />
                                <input aria-label="Bij melding" placeholder="Melding, bijv. M-0045" value={a.melding} onChange={e => setActie({ ...a, melding: e.target.value })} style={{ ...invoer, width: 120 }} />
                                <button disabled={bezig || !a.tekst.trim()} onClick={() => doe(() => mat.kapot(m.id, a.tekst, a.melding))} style={knop(true, '#ff5f57')}>Meld</button>
                                <button onClick={() => setActie(null)} style={knop()}>Nee</button>
                              </span>
                            ) : (
                              <span style={{ display: 'inline-flex', gap: 4 }}>
                                {m.uitgifte
                                  ? <button disabled={bezig} onClick={() => setActie({ id: m.id, soort: 'innemen', wie: '', tekst: '', melding: '' })} style={knop()}>Innemen</button>
                                  : m.staat === 'Werkend' && <button disabled={bezig || !pid} onClick={() => setActie({ id: m.id, soort: 'uitgeven', wie: '', tekst: '', melding: '' })} style={knop()}>Uitgeven</button>}
                                {m.staat !== 'Weg' && <button disabled={bezig} onClick={() => setActie({ id: m.id, soort: 'kapot', wie: '', tekst: '', melding: '' })} style={knop()}>Kapot melden</button>}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </section>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
            <section aria-label="Overzicht" style={paneel}>
              <div style={kop}>Overzicht</div>
              <table style={{ fontSize: 13, borderCollapse: 'collapse' }}>
                <thead><tr style={{ color: '#8a949e', textAlign: 'left' }}>{['', 'Totaal', 'Uit', 'Kapot'].map(h => <th key={h} style={{ padding: '3px 8px 3px 0', fontWeight: 500 }}>{h}</th>)}</tr></thead>
                <tbody>
                  {v.soorten.map(s => {
                    const t = telling(s);
                    return (
                      <tr key={s}>
                        <td style={{ padding: '3px 8px 3px 0' }}>{s}</td>
                        <td style={{ font: "600 13px 'JetBrains Mono',monospace" }}>{t.totaal}</td>
                        <td style={{ font: "600 13px 'JetBrains Mono',monospace" }}>{t.uit}</td>
                        <td style={{ font: "600 13px 'JetBrains Mono',monospace", color: t.defect ? '#ff5f57' : undefined }}>{t.defect}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
            {!beperkt && <section aria-label="Materiaal toevoegen" style={paneel}>
              <div style={kop}>Toevoegen</div>
              <form onSubmit={e => {
                e.preventDefault();
                setBezig(true);
                mat.toevoegen(nieuw.soort, nieuw.codes).then(x => {
                  setV(x); setNieuw({ ...nieuw, codes: '' });
                  setMelding(`${x.toegevoegd} toegevoegd.` + (x.bestondAl.length ? ` Bestond al: ${x.bestondAl.join(', ')}.` : ''));
                }).catch((er: ApiFout) => setMelding(er.message)).finally(() => setBezig(false));
              }} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <select aria-label="Soort" value={nieuw.soort} onChange={e => setNieuw({ ...nieuw, soort: e.target.value })} style={invoer}>
                  {v.soorten.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
                <textarea aria-label="Nummers" placeholder={'De nummers op de spullen, één per regel of met komma\'s.\nBijv. P-01, P-02, P-03'} rows={4}
                  value={nieuw.codes} onChange={e => setNieuw({ ...nieuw, codes: e.target.value })} style={{ ...invoer, resize: 'vertical', fontFamily: "'JetBrains Mono',monospace" }} />
                <button type="submit" disabled={bezig || !nieuw.codes.trim()} style={{ ...knop(true), alignSelf: 'flex-start' }}>Toevoegen</button>
              </form>
              <form onSubmit={e => {
                e.preventDefault();
                setBezig(true);
                mat.soort(groep).then(x => {
                  setV(x); setNieuw({ ...nieuw, soort: x.soorten.find(s => s.toLowerCase() === groep.trim().toLowerCase()) ?? nieuw.soort }); setGroep('');
                  setMelding(`Groep toegevoegd. Zet er nu de nummers bij.`);
                }).catch((er: ApiFout) => setMelding(er.message)).finally(() => setBezig(false));
              }} style={{ display: 'flex', flexDirection: 'column', gap: 6, borderTop: '1px solid #232a31', paddingTop: 10 }}>
                <div style={{ fontSize: 12, color: '#8a949e' }}>Een ander soort spullen? Voeg een groep toe, bijvoorbeeld Zaklamp, Bodycam of Sleutelbos.</div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input aria-label="Nieuwe groep" value={groep} onChange={e => setGroep(e.target.value)} maxLength={40} placeholder="Naam van de groep" style={{ ...invoer, flex: 1 }} />
                  <button type="submit" disabled={bezig || !groep.trim()} style={knop()}>Groep toevoegen</button>
                </div>
              </form>
            </section>}
          </div>
        </main>
      )}
    </div>
  );
}

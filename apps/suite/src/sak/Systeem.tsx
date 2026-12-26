// Systeem: sleutels en geheimen van externe diensten (Boaz, 13-12-2026: "een
// systeem pagina waar ik alle sleutels en geheimen kan invullen om te kunnen
// koppelen met derden diensten zoals twilio"). Alleen de beheerder. Geen ontwerp
// in het pakket: bouwstenen van Beheer en Website.
//
// Regels die hier zichtbaar zijn:
// - Een geheim gaat erin en komt er nooit meer uit: hooguit de laatste vier tekens.
// - Per sleutel staat waar hij vandaan komt: hier ingevuld, de serveromgeving, of leeg.
// - Goud = hier moet nog iemand iets invullen. Rood = stuk of niet te lezen.
// - Wijzigen vraagt eerst de code uit de authenticator-app (tien minuten).
import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiFout } from './api';

type Bron = 'hier' | 'server' | 'leeg' | 'onleesbaar';
type Veld = {
  naam: string; label: string; uitleg: string | null; geheim: boolean; keuzes: string[] | null; voorbeeld: string | null;
  bron: Bron; toon: string | null; server: boolean; gewijzigd: { door: string | null; tijd: string } | null;
};
type Dienst = {
  id: string; naam: string; uitleg: string; test: boolean; compleet: boolean | null; ontbreekt: string[];
  webhooks: { label: string; url: string }[]; velden: Veld[];
};
type Stand = {
  hoofdsleutel: 'ok' | 'ontbreekt' | 'te kort'; ontgrendeld: number;
  whatsapp: { aangesloten: boolean; aanbieder: string };
  diensten: Dienst[];
  geschiedenis: { tijd: string; actie: string; door: string | null; veld: string | null; dienst: string | null; ok: boolean | null }[];
};

async function vraag<T>(pad: string, init?: RequestInit): Promise<T> {
  let r: Response;
  try { r = await fetch(pad, { credentials: 'same-origin', ...init, headers: { 'Content-Type': 'application/json' } }); }
  catch { throw new ApiFout(0, 'Geen verbinding met de server.'); }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new ApiFout(r.status, d?.detail?.fout ?? `Fout ${r.status}`), { ontgrendel: !!d?.detail?.ontgrendel });
  return d as T;
}

const ms = (n: string, s: number) => <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'" }}>{n}</span>;
const paneel: CSSProperties = { border: '1px solid #232a31', background: '#0d1013', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };
const kop: CSSProperties = { font: "700 15px Barlow, sans-serif", color: '#e6e9ec', margin: 0 };
const klein: CSSProperties = { fontSize: 12, color: '#8a949e' };
const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, width: '100%', minWidth: 0, boxSizing: 'border-box', fontFamily: "'JetBrains Mono', monospace", colorScheme: 'dark' };
const knop = (sterk = false): CSSProperties => ({ border: sterk ? 0 : '1px solid #2c343c', background: sterk ? GOUD : 'transparent', color: sterk ? '#0a0c0e' : '#c3cad1', padding: '6px 10px', cursor: 'pointer', fontSize: 13, fontWeight: sterk ? 700 : 400, whiteSpace: 'nowrap', textDecoration: 'none' });
const TEAL = '#35d0c4', GOUD = '#f2b33d', GROEN = '#4fd18b', ROOD = '#ff5f57';
const BRON: Record<Bron, { tekst: string; kleur: string }> = {
  hier: { tekst: 'Hier ingevuld', kleur: GROEN },
  server: { tekst: 'Uit de serveromgeving', kleur: '#9aa4ad' },
  leeg: { tekst: 'Leeg', kleur: '#5b646d' },
  onleesbaar: { tekst: 'Niet te lezen', kleur: ROOD },
};
const ACTIE: Record<string, string> = {
  'systeem.sleutel_gezet': 'vulde in', 'systeem.sleutel_gewist': 'wiste', 'systeem.getest': 'testte', 'systeem.ai_proef_gestart': 'startte de stille test van de AI', 'systeem.ai_proef': 'kreeg de uitslag van de stille test van de AI',
  'systeem.ai_instructie': 'wijzigde de werkinstructie van de AI', 'systeem.ai_voorbeeld': 'zette een voorbeeld voor de AI aan of uit', 'systeem.ai_testbericht': 'wijzigde de testset van de AI', 'systeem.ai_voorstellen': 'zette AI-voorstellen in de meldkamer aan of uit',
  'systeem.ontgrendeld': 'ontgrendelde wijzigen', 'systeem.code_fout': 'gaf een foute code',
};
const t = (iso: string) => new Date(iso).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function Systeem() {
  const [st, setSt] = useState<Stand | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [codeFout, setCodeFout] = useState<string | null>(null);
  const [tot, setTot] = useState(0);              // Date.now() waarop het ontgrendelen verloopt
  const [klok, setKlok] = useState(Date.now());
  const [bewerk, setBewerk] = useState<{ naam: string; waarde: string } | null>(null);
  const [melding, setMelding] = useState<{ naam: string; tekst: string; goed: boolean } | null>(null);
  const [test, setTest] = useState<Record<string, { ok: boolean; bericht: string } | 'bezig'>>({});
  const [bezig, setBezig] = useState(false);

  const neem = useCallback((s: Stand) => { setSt(s); setFout(null); if ('ontgrendeld' in s) setTot(Date.now() + s.ontgrendeld * 1000); }, []);
  const laad = useCallback(() => vraag<Stand>('/api/sak/systeem').then(neem).catch((e: ApiFout) => setFout(e.message)), [neem]);
  useEffect(() => { document.title = 'SAK · Systeem'; laad(); }, [laad]);
  useEffect(() => { const k = setInterval(() => setKlok(Date.now()), 1000); return () => clearInterval(k); }, []);
  const over = Math.max(0, Math.round((tot - klok) / 1000));
  const open = over > 0;

  async function ontgrendel(e: FormEvent) {
    e.preventDefault();
    setBezig(true); setCodeFout(null);
    try {
      const r = await vraag<{ ontgrendeld: number }>('/api/sak/systeem/ontgrendel', { method: 'POST', body: JSON.stringify({ code }) });
      setTot(Date.now() + r.ontgrendeld * 1000); setCode('');
      laad();
    } catch (x) { setCodeFout((x as ApiFout).message); setCode(''); } finally { setBezig(false); }
  }
  async function vergrendel() {
    await vraag('/api/sak/systeem/vergrendel', { method: 'POST' }).catch(() => null);
    setTot(0); setBewerk(null);
  }
  async function bewaar(e: FormEvent) {
    e.preventDefault();
    if (!bewerk) return;
    setBezig(true); setMelding(null);
    try {
      const s = await vraag<Stand>(`/api/sak/systeem/${bewerk.naam}`, { method: 'PUT', body: JSON.stringify({ waarde: bewerk.waarde }) });
      setSt(s); setMelding({ naam: bewerk.naam, tekst: 'Opgeslagen en versleuteld. SAK gebruikt hem binnen 15 seconden.', goed: true });
      setBewerk(null);
    } catch (x) {
      if ((x as { ontgrendel?: boolean }).ontgrendel) setTot(0);
      setMelding({ naam: bewerk.naam, tekst: (x as ApiFout).message, goed: false });
    } finally { setBezig(false); }
  }
  async function wis(v: Veld) {
    setBezig(true); setMelding(null);
    try {
      const s = await vraag<Stand>(`/api/sak/systeem/${v.naam}`, { method: 'DELETE' });
      setSt(s);
      setMelding({ naam: v.naam, tekst: v.server ? 'Gewist. SAK gebruikt weer de waarde uit de serveromgeving.' : 'Gewist. Deze sleutel is nu leeg.', goed: true });
    } catch (x) {
      if ((x as { ontgrendel?: boolean }).ontgrendel) setTot(0);
      setMelding({ naam: v.naam, tekst: (x as ApiFout).message, goed: false });
    } finally { setBezig(false); }
  }
  async function doeTest(d: Dienst) {
    setTest(o => ({ ...o, [d.id]: 'bezig' }));
    try {
      const r = await vraag<{ ok: boolean; bericht: string }>(`/api/sak/systeem/test/${d.id}`, { method: 'POST' });
      setTest(o => ({ ...o, [d.id]: r })); laad();
    } catch (x) { setTest(o => ({ ...o, [d.id]: { ok: false, bericht: (x as ApiFout).message } })); }
  }

  return (
    <div style={{ minHeight: '100vh', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', minHeight: 52, padding: '8px 14px', borderBottom: '1px solid #232a31', background: '#0d1013' }}>
        <a href="/" style={{ display: 'flex', alignItems: 'baseline', gap: 8, color: 'inherit', textDecoration: 'none' }}>
          <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: GOUD, letterSpacing: '.06em' }}>SAK</span>
          <span style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: '#8a949e' }}>Systeem · koppelingen</span>
        </a>
        <div style={{ flex: 1 }} />
        <Link to="/sak/beheer" style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6 }}>{ms('badge', 17)}Beheer</Link>
      </header>
      {fout && (
        <div role="alert" style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 14px', background: 'rgba(255,95,87,.12)', borderBottom: `1px solid ${ROOD}`, fontSize: 13 }}>
          {ms('error', 18)}<span style={{ flex: 1 }}>{fout}{st ? ' Wat je ziet kan verouderd zijn.' : ''}</span>
          <button style={knop()} onClick={laad}>Opnieuw</button>
        </div>
      )}
      {st && st.hoofdsleutel !== 'ok' && (
        <div role="alert" data-hoofdsleutel={st.hoofdsleutel} style={{ padding: '10px 14px', background: 'rgba(242,179,61,.1)', borderBottom: `1px solid ${GOUD}`, fontSize: 13, lineHeight: 1.5 }}>
          <b style={{ color: GOUD }}>{st.hoofdsleutel === 'te kort' ? 'De hoofdsleutel is te kort.' : 'De hoofdsleutel staat nog niet op de server.'}</b>{' '}
          Zonder hoofdsleutel slaat SAK geen geheimen op; alles blijft uit de serveromgeving komen. Zet in Render bij de dienst <code>sak</code> →
          Environment een variabele <code>SAK_SLEUTEL</code> met “Generate” (minstens 32 tekens). Bewaar hem ook ergens veilig: zonder die sleutel
          zijn wat hier is ingevuld niet meer te lezen.
        </div>
      )}

      {!st ? (
        <div style={{ padding: 24, color: '#8a949e' }}>{fout ? 'Systeem niet te laden.' : 'Systeem laden…'}</div>
      ) : (
        <main style={{ display: 'flex', flexWrap: 'wrap', gap: 14, padding: 14, alignItems: 'flex-start' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0, flex: '999 1 560px' }}>
            <section style={{ ...paneel, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 }} aria-label="Wijzigen">
              {ms(open ? 'lock_open' : 'lock', 20)}
              {open ? (
                <>
                  <span style={{ flex: 1, fontSize: 13 }} data-ontgrendeld>Wijzigen staat open, nog {Math.ceil(over / 60)} min. Daarna vraagt SAK de code opnieuw.</span>
                  <button style={knop()} onClick={vergrendel}>Vergrendel nu</button>
                </>
              ) : (
                <form onSubmit={ontgrendel} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, flex: 1 }}>
                  <span style={{ flex: '1 1 260px', fontSize: 13 }}>Bekijken kan zo. Om een sleutel in te vullen of te wissen: de code uit je authenticator-app.</span>
                  <input aria-label="Code uit je authenticator-app" inputMode="numeric" autoComplete="one-time-code" placeholder="123456"
                    value={code} style={{ ...invoer, width: 110, letterSpacing: '.2em' }}
                    onChange={e => { const v = e.target.value.replace(/\D/g, '').slice(0, 6); e.target.value = v; setCode(v); }} />
                  <button style={knop(true)} disabled={bezig || code.length !== 6}>Ontgrendel</button>
                  {codeFout && <span role="alert" style={{ color: ROOD, fontSize: 13, flexBasis: '100%' }}>{codeFout}</span>}
                </form>
              )}
            </section>

            {st.diensten.map(d => {
              const tr = test[d.id];
              const inGebruik = (d.id === 'meta' || d.id === 'twilio') && st.whatsapp.aangesloten && st.whatsapp.aanbieder === d.id;
              return (
                <section key={d.id} style={paneel} aria-label={d.naam} data-dienst={d.id}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <h2 style={{ ...kop, flex: 1 }}>{d.naam}</h2>
                    {d.compleet === true && <span style={{ fontSize: 13, color: GROEN }}>● Compleet{inGebruik ? ' · in gebruik voor WhatsApp' : ''}</span>}
                    {d.compleet === false && <span style={{ fontSize: 13, color: GOUD }}>○ Nog nodig: {d.ontbreekt.join(', ')}</span>}
                    {d.id === 'whatsapp' && <span style={{ fontSize: 13, color: st.whatsapp.aangesloten ? GROEN : GOUD }}>
                      {st.whatsapp.aangesloten ? `● Aangesloten via ${st.whatsapp.aanbieder === 'twilio' ? 'Twilio' : 'Meta'}` : `○ Niet aangesloten: vul ${st.whatsapp.aanbieder === 'twilio' ? 'Twilio' : 'Meta'} hieronder aan`}
                    </span>}
                  </div>
                  <div style={{ fontSize: 13, color: '#9aa4ad' }}>{d.uitleg}</div>

                  <div role="table" aria-label={`Sleutels ${d.naam}`} style={{ display: 'flex', flexDirection: 'column' }}>
                    {d.velden.map(v => {
                      const b = BRON[v.bron];
                      const hier = bewerk?.naam === v.naam;
                      const m = melding?.naam === v.naam ? melding : null;
                      return (
                        <div role="row" key={v.naam} data-veld={v.naam} style={{ borderTop: '1px solid #232a31', padding: '9px 0', display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 12px', alignItems: 'center' }}>
                            <div role="cell" style={{ minWidth: 0, flex: '1 1 200px' }}>
                              <div style={{ fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>{v.geheim && ms('key', 15)}{v.label}</div>
                              <div style={{ ...klein, fontFamily: "'JetBrains Mono', monospace", fontSize: 11 }}>{v.naam}</div>
                            </div>
                            <div role="cell" style={{ minWidth: 0, flex: '2 1 220px' }}>
                              <div data-toon style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 13, overflowWrap: 'anywhere', color: v.toon ? '#e6e9ec' : '#5b646d' }}>{v.toon ?? '—'}</div>
                              <div style={{ fontSize: 12, color: b.kleur }} data-bron={v.bron}>
                                {b.tekst}
                                {v.bron === 'onleesbaar' && (v.server ? ': versleuteld met een andere hoofdsleutel. SAK gebruikt de serverwaarde.' : ': versleuteld met een andere hoofdsleutel. Vul hem opnieuw in.')}
                                {v.bron === 'hier' && v.gewijzigd && <span style={{ color: '#8a949e' }}> · {v.gewijzigd.door ?? 'onbekend'}, {t(v.gewijzigd.tijd)}{v.server ? ' · gaat vóór de serverwaarde' : ''}</span>}
                              </div>
                            </div>
                            <div role="cell" style={{ display: 'flex', gap: 6 }}>
                              {!hier && <button style={{ ...knop(), opacity: open ? 1 : .5 }} disabled={!open || bezig} title={open ? undefined : 'Eerst ontgrendelen'}
                                onClick={() => { setMelding(null); setBewerk({ naam: v.naam, waarde: v.keuzes && !v.geheim && v.toon ? v.toon : '' }); }}
                                aria-label={`${v.toon ? 'Wijzig' : 'Vul in'}: ${v.label}`}>{v.toon && v.bron !== 'onleesbaar' ? 'Wijzig' : 'Vul in'}</button>}
                              {!hier && (v.bron === 'hier' || v.bron === 'onleesbaar') && <button style={{ ...knop(), opacity: open ? 1 : .5 }} disabled={!open || bezig}
                                title={open ? undefined : 'Eerst ontgrendelen'} onClick={() => wis(v)} aria-label={`Wis: ${v.label}`}>Wis</button>}
                            </div>
                          </div>
                          {v.uitleg && !hier && <div style={klein}>{v.uitleg}</div>}
                          {hier && bewerk && (
                            <form onSubmit={bewaar} aria-label={`${v.label} invullen`} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                              {v.keuzes ? (
                                <select aria-label={v.label} autoFocus value={bewerk.waarde} onChange={e => setBewerk({ ...bewerk, waarde: e.target.value })} style={{ ...invoer, flex: '1 1 220px', width: 'auto' }}>
                                  <option value="" disabled>Kies…</option>
                                  {v.keuzes.map(k => <option key={k} value={k}>{k}</option>)}
                                </select>
                              ) : (
                                // new-password: anders vult de browser hier het wachtwoord van SAK zelf in.
                                <input aria-label={v.label} autoFocus type={v.geheim ? 'password' : 'text'} autoComplete={v.geheim ? 'new-password' : 'off'}
                                  spellCheck={false} placeholder={v.voorbeeld ?? (v.geheim ? 'Plak de sleutel' : '')} value={bewerk.waarde}
                                  onChange={e => setBewerk({ ...bewerk, waarde: e.target.value })} style={{ ...invoer, flex: '1 1 220px', width: 'auto' }} />
                              )}
                              <button style={knop(true)} disabled={bezig || !bewerk.waarde.trim()}>Opslaan</button>
                              <button type="button" style={knop()} onClick={() => setBewerk(null)}>Annuleren</button>
                              {v.uitleg && <div style={{ ...klein, flexBasis: '100%' }}>{v.uitleg}</div>}
                            </form>
                          )}
                          {m && <div role={m.goed ? 'status' : 'alert'} style={{ fontSize: 13, color: m.goed ? TEAL : ROOD }}>{m.tekst}</div>}
                        </div>
                      );
                    })}
                  </div>

                  {d.webhooks.map(w => (
                    <div key={w.url} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', borderTop: '1px solid #232a31', paddingTop: 9 }}>
                      <span style={{ ...klein, flex: '0 0 auto' }}>{w.label}:</span>
                      <code style={{ fontSize: 12, color: TEAL, overflowWrap: 'anywhere', flex: '1 1 240px', minWidth: 0 }}>{w.url}</code>
                      <button style={knop()} onClick={() => navigator.clipboard?.writeText(w.url)}>Kopieer</button>
                    </div>
                  ))}
                  {d.test && (
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', borderTop: '1px solid #232a31', paddingTop: 9 }}>
                      <button style={knop()} disabled={tr === 'bezig'} onClick={() => doeTest(d)}>{ms('network_check', 16)} Test de verbinding</button>
                      {tr === 'bezig' && <span style={klein}>Vragen aan {d.naam.split(' ')[0]}…</span>}
                      {tr && tr !== 'bezig' && <span role="status" data-test={tr.ok ? 'ok' : 'fout'} style={{ fontSize: 13, color: tr.ok ? GROEN : ROOD }}>{tr.bericht}</span>}
                      {!tr && <span style={klein}>{d.id === 'ai'
                        ? 'Vraagt het model één voorstel voor een vast oefenbericht. Verstuurt niets naar een melder.'
                        : `Vraagt ${d.naam.split(' ')[0]} of de sleutels kloppen. Verstuurt niets.`}</span>}
                    </div>
                  )}
                  {d.id === 'ai' && <AiDeel open={open} opDicht={() => setTot(0)} opGewijzigd={laad} />}
                </section>
              );
            })}
          </div>

          <aside style={{ display: 'flex', flexDirection: 'column', gap: 14, flex: '1 1 280px', minWidth: 0 }}>
            <section style={paneel} aria-label="Hoe SAK de sleutels bewaart">
              <h2 style={kop}>Hoe SAK ze bewaart</h2>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: '#9aa4ad', lineHeight: 1.55 }}>
                <li>Versleuteld in de database (AES-256). De hoofdsleutel staat alleen op de server{st.hoofdsleutel === 'ok' ? <span style={{ color: GROEN }}> en is aanwezig</span> : <span style={{ color: GOUD }}> en ontbreekt nog</span>}.</li>
                <li>Een geheim komt er nooit meer uit: je ziet hooguit de laatste vier tekens.</li>
                <li>Hier ingevuld gaat vóór de serveromgeving. Wis je hem, dan gebruikt SAK weer de serverwaarde.</li>
                <li>Elke wijziging en test staat in het logboek, zonder de waarde.</li>
              </ul>
            </section>
            <section style={paneel} aria-label="Logboek">
              <h2 style={kop}>Logboek</h2>
              {st.geschiedenis.length === 0 ? (
                <div style={{ fontSize: 13, color: '#8a949e' }}>Nog niets gewijzigd of getest op deze pagina.</div>
              ) : (
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {st.geschiedenis.map((g, i) => (
                    <li key={i} style={{ fontSize: 13, color: g.actie === 'systeem.code_fout' || g.ok === false ? '#ff8a80' : '#c3cad1' }}>
                      <span style={{ ...klein, fontFamily: "'JetBrains Mono', monospace" }}>{t(g.tijd)}</span>{' '}
                      {g.door ?? 'onbekend'} {ACTIE[g.actie] ?? g.actie}
                      {g.veld && <> <code style={{ fontSize: 12 }}>{g.veld}</code></>}
                      {g.dienst && !g.veld && <> {g.dienst}{g.ok === true ? ': gelukt' : g.ok === false ? ': niet gelukt' : ''}</>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </aside>
        </main>
      )}
    </div>
  );
}


// ---------------------------------------------------------------- stille test AI

type ProefModel = {
  model: string; berichten: number; meldingen: number; alles_goed: number; kern_goed: number; p1_gemist: number;
  geen_voorstel: number; kosten_dollar: number; seconden_mediaan: number; poort: boolean;
};
type Proef = {
  stand: 'leeg' | 'bezig' | 'klaar' | 'fout'; klaar?: number; totaal?: number; bezig_met?: string; fout?: string;
  modellen?: ProefModel[]; keuze?: string; uitleg?: string; verslag?: string; eind?: number;
  project?: string | null; leren?: { voorbeelden: number; extra_testberichten: number; instructie: boolean } | null;
};
type Project = { id: string; naam: string };

// De AI-agent: testen (AiProef) en inleren per project (AiLeren). Het project
// geldt voor allebei: de stille test kan de instructie en voorbeelden meenemen.
// opGewijzigd laadt de pagina opnieuw, zodat het logboek bijblijft.
function AiDeel({ open, opDicht, opGewijzigd }: { open: boolean; opDicht: () => void; opGewijzigd: () => void }) {
  const [projecten, setProjecten] = useState<Project[] | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [pid, setPid] = useState('');
  useEffect(() => {
    vraag<{ opdrachtgevers: { naam: string; projecten: { id: string; naam: string }[] }[] }>('/api/sak/projecten')
      .then(o => {
        const l = o.opdrachtgevers.flatMap(a => a.projecten.map(p => ({ id: p.id, naam: `${a.naam} · ${p.naam}` })));
        setProjecten(l); setPid(p => p || l[0]?.id || '');
      })
      .catch((e: ApiFout) => setFout(e.message));
  }, []);
  const project = projecten?.find(p => p.id === pid) ?? null;
  return (
    <>
      <AiProef open={open} opDicht={opDicht} project={project} opGewijzigd={opGewijzigd} />
      <div data-ai-leren style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid #232a31', paddingTop: 9, minWidth: 0 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <h3 style={{ ...kop, fontSize: 14 }}>Inleren</h3>
          {projecten && projecten.length > 0 && (
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>Project
              <select aria-label="Project" value={pid} onChange={e => setPid(e.target.value)} style={{ ...invoer, width: 'auto', fontFamily: 'inherit' }}>
                {projecten.map(p => <option key={p.id} value={p.id}>{p.naam}</option>)}
              </select>
            </label>)}
        </div>
        {fout && <span role="alert" style={{ fontSize: 13, color: ROOD }}>Projecten niet te laden: {fout}</span>}
        {projecten?.length === 0 && <span style={klein}>Er is nog geen actief project. Inleren gaat per project.</span>}
        {project && <AiLeren key={project.id} project={project} opGewijzigd={opGewijzigd} />}
      </div>
      <AiTestset opGewijzigd={opGewijzigd} />
    </>
  );
}

type Testbericht = {
  id: string; nummer: number; berichten: string[]; kanaal: string; indeling: string; soort: string; plek: string;
  prioriteit: string | null; stijl: string; deel: 'oefen' | 'toets'; opmerking: string; gemaakt: string; door: string | null;
};
type Testset = {
  soorten: { sleutel: string; naam: string; standaard_prioriteit: string }[]; plekken: string[]; kanalen: string[];
  stijlen: string[]; vast: number; eigen: Testbericht[];
};
const LEEG_TB = { tekst: '', kanaal: 'whatsapp', indeling: 'melding', soort: 'geen', plek: 'onbekend', prioriteit: 'P2', stijl: '', deel: 'toets', opmerking: '' };

// Testberichten zelf aanvullen (Boaz 16-12): verzonnen bericht + het goede antwoord.
// Ze tellen in de stille test naast de vaste testset.
function AiTestset({ opGewijzigd }: { opGewijzigd: () => void }) {
  const [t, setT] = useState<Testset | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [f, setF] = useState(LEEG_TB);
  const [melding, setMelding] = useState<{ tekst: string; goed: boolean } | null>(null);
  const [alle, setAlle] = useState(false);
  useEffect(() => { vraag<Testset>('/api/sak/systeem/ai/testset').then(setT).catch((e: ApiFout) => setFout(e.message)); }, []);
  const zet = (k: keyof typeof LEEG_TB) => (e: { target: { value: string } }) => setF(x => ({ ...x, [k]: e.target.value }));
  const soort = t?.soorten.find(x => x.sleutel === f.soort);
  async function voegToe(e: FormEvent) {
    e.preventDefault(); setMelding(null);
    const melding_ = f.indeling === 'melding';
    try {
      setT(await vraag<Testset>('/api/sak/systeem/ai/testset', { method: 'POST', body: JSON.stringify({
        berichten: f.tekst.split('\n').map(x => x.trim()).filter(Boolean), kanaal: f.kanaal, indeling: f.indeling,
        soort: melding_ ? f.soort : 'geen', plek: melding_ ? f.plek : 'onbekend', prioriteit: melding_ ? f.prioriteit : null,
        stijl: f.stijl, deel: f.deel, opmerking: f.opmerking }) }));
      setF(x => ({ ...LEEG_TB, kanaal: x.kanaal, stijl: x.stijl, deel: x.deel }));    // stijl en deel blijven: vaak een reeks
      setMelding({ tekst: 'Toegevoegd. Het telt mee in de volgende stille test.', goed: true }); opGewijzigd();
    } catch (x) { setMelding({ tekst: (x as ApiFout).message, goed: false }); }
  }
  async function weg(id: string) {
    try { setT(await vraag<Testset>(`/api/sak/systeem/ai/testset/${id}`, { method: 'DELETE' })); opGewijzigd(); }
    catch (x) { setMelding({ tekst: (x as ApiFout).message, goed: false }); }
  }
  const veld: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12, color: '#8a949e', minWidth: 0 };
  const kies: CSSProperties = { ...invoer, fontFamily: 'inherit' };
  const cel: CSSProperties = { padding: '4px 8px', borderBottom: '1px solid #232a31', textAlign: 'left', fontSize: 13, verticalAlign: 'top' };
  return (
    <div data-ai-testset style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid #232a31', paddingTop: 9, minWidth: 0 }}>
      <h3 style={{ ...kop, fontSize: 14 }}>Testset aanvullen</h3>
      <span style={klein}>Verzin een bericht zoals iemand het echt zou sturen, en zet erbij wat de meldkamer ervan zou maken. Geen echte namen of nummers. <b>Toets</b> meet eerlijk hoe goed de AI is; <b>oefen</b> is om de werkinstructie op te schrijven.</span>
      {fout && <span role="alert" style={{ fontSize: 13, color: ROOD }}>Testset niet te laden: {fout}</span>}
      {!t && !fout && <span style={klein}>Laden…</span>}
      {t && <>
        <form onSubmit={voegToe} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8, minWidth: 0 }}>
          <label style={{ ...veld, gridColumn: '1 / -1' }}>Bericht <span>(meerdere regels = berichten die na elkaar binnenkomen)</span>
            <textarea aria-label="Testbericht" value={f.tekst} onChange={zet('tekst')} rows={3} maxLength={6 * 2000} placeholder="iemnad is ontwel bij d ebar" style={{ ...kies, resize: 'vertical' }} />
          </label>
          <label style={veld}>Kanaal<select aria-label="Kanaal" value={f.kanaal} onChange={zet('kanaal')} style={kies}>{t.kanalen.map(k => <option key={k}>{k}</option>)}</select></label>
          <label style={veld}>Indeling<select aria-label="Indeling" value={f.indeling} onChange={zet('indeling')} style={kies}>
            <option value="melding">melding (er is een voorval)</option><option value="bericht">bericht (vraag, groet, klacht)</option><option value="routine">routine (portoverkeer)</option></select></label>
          {f.indeling === 'melding' && <>
            <label style={veld}>Soort<select aria-label="Soort" value={f.soort} onChange={e => { const s = t.soorten.find(x => x.sleutel === e.target.value); setF(x => ({ ...x, soort: e.target.value, prioriteit: s ? s.standaard_prioriteit : x.prioriteit })); }} style={kies}>
              <option value="geen">geen: te vaag, mens kijkt</option>{t.soorten.map(s => <option key={s.sleutel} value={s.sleutel}>{s.naam}</option>)}</select></label>
            <label style={veld}>Plek<select aria-label="Plek" value={f.plek} onChange={zet('plek')} style={kies}><option value="onbekend">onbekend</option>{t.plekken.map(p => <option key={p}>{p}</option>)}</select></label>
            <label style={veld}>Prioriteit<select aria-label="Prioriteit" value={f.prioriteit} onChange={zet('prioriteit')} style={kies}>
              {['P1', 'P2', 'P3'].map(p => <option key={p} disabled={!!soort && p > soort.standaard_prioriteit}>{p}</option>)}</select></label>
          </>}
          <label style={veld}>Stijl<input aria-label="Stijl" list="ai-stijlen" value={f.stijl} onChange={zet('stijl')} maxLength={60} required placeholder="straattaal" style={kies} />
            <datalist id="ai-stijlen">{t.stijlen.map(s => <option key={s} value={s} />)}</datalist></label>
          <label style={veld}>Deel<select aria-label="Deel" value={f.deel} onChange={zet('deel')} style={kies}><option value="toets">toets</option><option value="oefen">oefen</option></select></label>
          <label style={{ ...veld, gridColumn: '1 / -1' }}>Opmerking (waarom dit het goede antwoord is)<input aria-label="Opmerking" value={f.opmerking} onChange={zet('opmerking')} maxLength={300} style={kies} /></label>
          <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="submit" style={knop(true)} disabled={!f.tekst.trim() || !f.stijl.trim()}>Testbericht toevoegen</button>
            {melding && <span role="status" style={{ fontSize: 13, color: melding.goed ? GROEN : ROOD }}>{melding.tekst}</span>}
          </div>
        </form>
        <AiPlakken naToevoegen={o => { setT(o); opGewijzigd(); }} />
        <span style={klein}>{t.vast} vaste berichten in de testset, {t.eigen.length} zelf ingevuld.</span>
        {t.eigen.length === 0
          ? <span data-leeg style={klein}>Nog niets zelf ingevuld.</span>
          : <div style={{ overflowX: 'auto', minWidth: 0 }}>
            <table style={{ borderCollapse: 'collapse', minWidth: '100%' }}>
              <thead><tr>{['#', 'Bericht', 'Goede antwoord', 'Stijl', 'Deel', ''].map(h => <th key={h} style={{ ...cel, color: '#8a949e', fontWeight: 600 }}>{h}</th>)}</tr></thead>
              <tbody>{(alle ? t.eigen : t.eigen.slice(0, 15)).map(b => (
                <tr key={b.id} data-testbericht={b.nummer}>
                  <td style={cel}>{b.nummer}</td>
                  <td style={{ ...cel, maxWidth: 360 }}>{b.berichten.join(' / ')}{b.opmerking && <div style={klein}>{b.opmerking}</div>}</td>
                  <td style={{ ...cel, whiteSpace: 'nowrap' }}>{b.indeling === 'melding' ? `${t.soorten.find(s => s.sleutel === b.soort)?.naam ?? 'geen soort'} · ${b.plek} · ${b.prioriteit}` : b.indeling}</td>
                  <td style={cel}>{b.stijl}</td>
                  <td style={cel}>{b.deel}</td>
                  <td style={cel}><button style={knop()} aria-label={`Verwijder testbericht ${b.nummer}`} onClick={() => weg(b.id)}>Verwijder</button></td>
                </tr>))}
              </tbody>
            </table>
          </div>}
        {t.eigen.length > 15 && <button style={{ ...knop(), alignSelf: 'flex-start' }} onClick={() => setAlle(a => !a)}>{alle ? 'Toon de nieuwste 15' : `Toon alle ${t.eigen.length}`}</button>}
      </>}
    </div>
  );
}

// Een hele lijst tegelijk: de rijen uit het Google-sjabloon of het antwoord van Gemini.
// Eerst controleren, dan alleen de goede toevoegen.
type PlakUitslag = { goed: number; fouten: { nr: number; fout: string; bericht?: string }[]; toegevoegd: number; overzicht: Testset | null };
function AiPlakken({ naToevoegen }: { naToevoegen: (t: Testset) => void }) {
  const [tekst, setTekst] = useState('');
  const [u, setU] = useState<PlakUitslag | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  async function stuur(toevoegen: boolean) {
    setBezig(true); setFout(null);
    try {
      const r = await vraag<PlakUitslag>('/api/sak/systeem/ai/testset/plak', { method: 'POST', body: JSON.stringify({ tekst, toevoegen }) });
      setU(r);
      if (toevoegen && r.overzicht) { naToevoegen(r.overzicht); setTekst(''); }
    } catch (x) { setU(null); setFout((x as ApiFout).message); }
    setBezig(false);
  }
  return (
    <details data-ai-plakken style={{ border: '1px solid #232a31', borderRadius: 6, padding: '6px 10px' }}>
      <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>Een lijst plakken (uit het Google-sjabloon of van Gemini)</summary>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
        <span style={klein}>Kopieer in Google Sheets de rijen mét de kopregel (bericht, kanaal, indeling, …), of plak het JSON-antwoord van Gemini. Eerst controleren; daarna gaan alleen de goede rijen erin.</span>
        <textarea aria-label="Geplakte lijst" value={tekst} onChange={e => { setTekst(e.target.value); setU(null); }} rows={5} maxLength={200_000}
          style={{ ...invoer, fontFamily: 'ui-monospace, monospace', fontSize: 12, resize: 'vertical' }} />
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <button style={knop()} disabled={!tekst.trim() || bezig} onClick={() => stuur(false)}>Controleren</button>
          {u && u.toegevoegd === 0 && u.goed > 0 && <button style={knop(true)} disabled={bezig} onClick={() => stuur(true)}>{u.goed} toevoegen</button>}
          {u && <span role="status" style={{ fontSize: 13, color: u.toegevoegd ? GROEN : (u.goed ? GOUD : ROOD) }}>
            {u.toegevoegd ? `${u.toegevoegd} toegevoegd. Ze tellen mee in de volgende stille test.` : `${u.goed} goed, ${u.fouten.length} niet.`}</span>}
          {fout && <span role="alert" style={{ fontSize: 13, color: ROOD }}>{fout}</span>}
        </div>
        {u && u.fouten.length > 0 && <ul data-plakfouten style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
          {u.fouten.map(x => <li key={x.nr}>Bericht {x.nr}: {x.fout}{x.bericht && <span style={klein}> ({x.bericht})</span>}</li>)}</ul>}
      </div>
    </details>
  );
}

type Voorbeeld = {
  bron: 'gesprek' | 'melding'; id: string; kanaal: string; tijd: string; berichten: string[]; indeling: string;
  nummer: number | null; soort: string | null; soort_naam: string | null; plek: string | null; prioriteit: string | null; uit: boolean;
};
type Leren = { instructie: { tekst: string; bijgewerkt: string; door: string | null } | null; voorbeelden: Voorbeeld[]; gebruikt: number };

// AI-voorstellen in de meldkamer aan of uit, per evenement (17-12-2026). Standaard uit.
type VoorstellenStand = { aan: boolean; maandKosten: number; maandLimiet: number; klaar: number; gebruikt: number; zonderWijziging: number };
export function AiVoorstellenAan({ project, opGewijzigd }: { project: Project; opGewijzigd: () => void }) {
  const [v, setV] = useState<VoorstellenStand | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  useEffect(() => {
    vraag<VoorstellenStand>(`/api/sak/systeem/ai/voorstellen?project=${project.id}`).then(x => { setV(x); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  }, [project.id]);
  async function zet(aan: boolean) {
    setV(x => x && { ...x, aan });
    try { setV(await vraag<VoorstellenStand>('/api/sak/systeem/ai/voorstellen', { method: 'PUT', body: JSON.stringify({ project: project.id, aan }) })); setFout(null); opGewijzigd(); }
    catch (e) { setFout((e as ApiFout).message); setV(x => x && { ...x, aan: !aan }); }
  }
  if (fout && !v) return <span role="alert" style={{ fontSize: 13, color: ROOD }}>AI-voorstellen niet te laden: {fout}</span>;
  if (!v) return <span style={klein}>Laden…</span>;
  return (
    <div data-ai-voorstellen style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}>
        <input type="checkbox" checked={v.aan} onChange={e => zet(e.target.checked)} />
        <b>AI-voorstellen in de meldkamer</b>
      </label>
      <span style={klein}>
        Aan: bij elk WhatsApp-gesprek dat nog niet is ingedeeld staat onder Melders in de meldkamer een goud voorstel (soort, plek, prioriteit, en een vervolgvraag). De centralist neemt het over of niet; de AI maakt niets aan en stuurt niets.
        {' '}Deze maand ${v.maandKosten.toFixed(2)} van de ${v.maandLimiet.toFixed(0)} limiet (alle evenementen). Bij dit evenement {v.klaar} voorstellen, {v.gebruikt} gebruikt, waarvan {v.zonderWijziging} zonder wijziging.
      </span>
      {fout && <span role="alert" style={{ fontSize: 13, color: ROOD }}>{fout}</span>}
    </div>
  );
}

function AiLeren({ project, opGewijzigd }: { project: Project; opGewijzigd: () => void }) {
  const [l, setL] = useState<Leren | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [tekst, setTekst] = useState('');
  const [melding, setMelding] = useState<string | null>(null);
  const [alle, setAlle] = useState(false);
  useEffect(() => {
    vraag<Leren>(`/api/sak/systeem/ai/leren?project=${project.id}`)
      .then(x => { setL(x); setTekst(x.instructie?.tekst ?? ''); setFout(null); })
      .catch((e: ApiFout) => setFout(e.message));
  }, [project.id]);
  async function bewaar() {
    setMelding(null);
    try {
      const x = await vraag<Leren>('/api/sak/systeem/ai/instructie', { method: 'PUT', body: JSON.stringify({ project: project.id, tekst }) });
      setL(x); setTekst(x.instructie?.tekst ?? ''); setMelding('Opgeslagen. De AI krijgt dit bij elk bericht van dit project mee.'); opGewijzigd();
    } catch (e) { setMelding((e as ApiFout).message); }
  }
  async function zet(v: Voorbeeld, gebruiken: boolean) {
    // Meteen tonen; het antwoord van de server zet het daarna vast (of terug bij een fout).
    setL(x => x && { ...x, gebruikt: x.gebruikt + (gebruiken ? 1 : -1), voorbeelden: x.voorbeelden.map(w => w.id === v.id ? { ...w, uit: !gebruiken } : w) });
    try {
      setL(await vraag<Leren>('/api/sak/systeem/ai/voorbeeld', { method: 'POST', body: JSON.stringify({ project: project.id, bron: v.bron, id: v.id, gebruiken }) }));
      opGewijzigd();
    } catch (e) {
      setFout((e as ApiFout).message);
      setL(x => x && { ...x, gebruikt: x.gebruikt + (gebruiken ? -1 : 1), voorbeelden: x.voorbeelden.map(w => w.id === v.id ? { ...w, uit: gebruiken } : w) });
    }
  }
  if (fout && !l) return <span role="alert" style={{ fontSize: 13, color: ROOD }}>Inleren niet te laden: {fout}</span>;
  if (!l) return <span style={klein}>Laden…</span>;
  const gewijzigd = tekst.trim() !== (l.instructie?.tekst ?? '');
  const cel: CSSProperties = { padding: '4px 8px', borderBottom: '1px solid #232a31', textAlign: 'left', fontSize: 13, verticalAlign: 'top' };
  const lijst = alle ? l.voorbeelden : l.voorbeelden.slice(0, 20);
  return (
    <>
      <AiVoorstellenAan project={project} opGewijzigd={opGewijzigd} />
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
        <span><b>Werkinstructie</b> <span style={klein}>· in gewone taal: wat de soorten hier betekenen, bijnamen van plekken ("de kelder" is de Garderobe), wat altijd P1 is. Gaat mee met elk bericht van dit project.</span></span>
        <textarea aria-label="Werkinstructie" value={tekst} maxLength={4000} rows={5} onChange={e => setTekst(e.target.value)}
          placeholder="Bijvoorbeeld: De kelder is de Garderobe. Iemand die niet meer aanspreekbaar is, is altijd P1."
          style={{ ...invoer, fontFamily: 'inherit', resize: 'vertical' }} />
      </label>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <button style={knop(gewijzigd)} disabled={!gewijzigd} onClick={bewaar}>Werkinstructie opslaan</button>
        <span style={klein}>{tekst.length} / 4000 tekens{l.instructie ? ` · laatst gewijzigd door ${l.instructie.door ?? 'onbekend'}, ${t(l.instructie.bijgewerkt)}` : ' · nog geen werkinstructie'}</span>
        {melding && <span role="status" style={{ fontSize: 13, color: melding.startsWith('Opgeslagen') ? GROEN : ROOD }}>{melding}</span>}
      </div>
      <span style={{ fontSize: 13 }}><b>Voorbeelden</b> <span style={klein}>· wat de meldkamer zelf indeelde: elke ingedeelde WhatsApp, en elke melding van de meldpagina waarvan de meldkamer de soort veranderde. Per bericht krijgt de AI de vijf meest gelijkende mee. Zet een verkeerd ingedeeld voorbeeld uit.</span></span>
      {fout && <span role="alert" style={{ fontSize: 13, color: ROOD }}>{fout}</span>}
      {l.voorbeelden.length === 0
        ? <span data-leeg style={klein}>Nog geen voorbeelden in dit project. Ze komen vanzelf zodra de meldkamer WhatsApp-berichten indeelt of de soort van een melding verbetert.</span>
        : <>
          <span style={klein}>{l.gebruikt} van {l.voorbeelden.length} voorbeelden in gebruik.</span>
          <div style={{ overflowX: 'auto', minWidth: 0 }}>
            <table style={{ borderCollapse: 'collapse', minWidth: '100%' }}>
              <thead><tr>{['Gebruiken', 'Bericht', 'Ingedeeld als', 'Melding', 'Kanaal'].map(h => <th key={h} style={{ ...cel, color: '#8a949e', fontWeight: 600, whiteSpace: 'nowrap' }}>{h}</th>)}</tr></thead>
              <tbody>{lijst.map(v => (
                <tr key={v.id} data-voorbeeld={v.id} style={{ opacity: v.uit ? 0.5 : 1 }}>
                  <td style={cel}><input type="checkbox" aria-label={`Gebruiken: ${v.berichten[0]}`} checked={!v.uit} onChange={e => zet(v, e.target.checked)} /></td>
                  <td style={{ ...cel, maxWidth: 380 }}>{v.berichten.join(' / ')}</td>
                  <td style={{ ...cel, whiteSpace: 'nowrap' }}>{v.indeling === 'melding' ? `${v.soort_naam} · ${v.plek || 'geen plek'} · ${v.prioriteit}` : v.indeling}</td>
                  <td style={cel}>{v.nummer ? `#${v.nummer}` : '—'}</td>
                  <td style={cel}>{v.kanaal === 'whatsapp' ? 'WhatsApp' : 'Meldpagina'}</td>
                </tr>))}
              </tbody>
            </table>
          </div>
          {l.voorbeelden.length > 20 && <button style={{ ...knop(), alignSelf: 'flex-start' }} onClick={() => setAlle(a => !a)}>{alle ? 'Toon de nieuwste 20' : `Toon alle ${l.voorbeelden.length}`}</button>}
        </>}
    </>
  );
}

// De stille test draait op de server (de sleutel blijft daar). Kost een paar cent
// tot een paar dollar bij de aanbieder, dus alleen ontgrendeld. Geen score: tellingen.
function AiProef({ open, opDicht, project, opGewijzigd }: { open: boolean; opDicht: () => void; project: Project | null; opGewijzigd: () => void }) {
  const [p, setP] = useState<Proef | null>(null);
  const [metProject, setMetProject] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const [volledig, setVolledig] = useState(false);
  const laad = useCallback(() => vraag<Proef>('/api/sak/systeem/ai/proef').then(x => { setP(x); setFout(null); })
    .catch((e: ApiFout) => setFout(e.message)), []);
  useEffect(() => { laad(); }, [laad]);
  const stand = p?.stand;
  const vorige = useRef(stand);
  useEffect(() => {                 // gestart of klaar: het logboek heeft een nieuwe regel
    if (stand !== vorige.current && stand !== 'leeg' && vorige.current !== undefined) opGewijzigd();
    vorige.current = stand;
  }, [stand, opGewijzigd]);
  useEffect(() => {
    if (p?.stand !== 'bezig') return;
    const k = setInterval(laad, 2000);
    return () => clearInterval(k);
  }, [p?.stand, laad]);
  async function start() {
    setFout(null);
    try { setP(await vraag<Proef>('/api/sak/systeem/ai/proef', { method: 'POST', body: JSON.stringify({ project: metProject && project ? project.id : null }) })); }
    catch (x) { if ((x as { ontgrendel?: boolean }).ontgrendel) opDicht(); setFout((x as ApiFout).message); }
  }
  const cel: CSSProperties = { padding: '4px 8px', borderBottom: '1px solid #232a31', textAlign: 'left', fontSize: 13, whiteSpace: 'nowrap' };
  return (
    <div data-ai-proef style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid #232a31', paddingTop: 9, minWidth: 0 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <button style={knop()} disabled={!open || p?.stand === 'bezig'} onClick={start}>{ms('science', 16)} Stille test draaien</button>
        <span style={klein}>
          {open ? 'De verzonnen testset (300 berichten in allerlei stijlen) op Claude Haiku, Sonnet en Opus (met een Anthropic-sleutel), plus het gekozen model als dat bij een andere aanbieder staat. Kost centen tot een paar dollar; er gaat niets naar een melder.'
            : 'Ontgrendel eerst met de code uit je authenticator-app: de test kost geld bij de aanbieder.'}
        </span>
      </div>
      {project && (
        <label style={{ display: 'flex', gap: 6, alignItems: 'flex-start', fontSize: 13 }}>
          <input type="checkbox" checked={metProject} onChange={e => setMetProject(e.target.checked)} />
          <span>Met de werkinstructie en voorbeelden van {project.naam} <span style={{ ...klein, color: metProject ? GOUD : klein.color }}>· de voorbeelden zijn echte berichten: ze gaan zonder telefoonnummer, e-mailadres en naam van de melder naar de aanbieder.</span></span>
        </label>)}
      {fout && <span role="alert" style={{ fontSize: 13, color: ROOD }}>{fout}</span>}
      {p?.stand === 'leeg' && <span style={klein}>Nog geen stille test gedraaid sinds de laatste herstart van de server.</span>}
      {p?.stand === 'bezig' && <span role="status" style={{ fontSize: 13, color: GOUD }}>Bezig: {p.klaar ?? 0} van {p.totaal} voorstellen{p.bezig_met ? ` (${p.bezig_met})` : ''}…</span>}
      {p?.stand === 'fout' && <span role="alert" style={{ fontSize: 13, color: ROOD }}>De test is gestopt: {p.fout}</span>}
      {p?.stand === 'klaar' && p.modellen && (
        <>
          <div style={{ overflowX: 'auto', minWidth: 0 }}>
            <table style={{ borderCollapse: 'collapse', minWidth: '100%' }}>
              <thead><tr>{['Model', 'Alles goed', 'Soort + plek goed', 'P1 gemist', 'Geen voorstel', 'Kosten', 'Poort'].map(h => <th key={h} style={{ ...cel, color: '#8a949e', fontWeight: 600 }}>{h}</th>)}</tr></thead>
              <tbody>{p.modellen.map(m => (
                <tr key={m.model} data-model={m.model}>
                  <td style={{ ...cel, fontFamily: "'JetBrains Mono', monospace" }}>{m.model}</td>
                  <td style={cel}>{m.alles_goed} / {m.berichten}</td>
                  <td style={cel}>{m.kern_goed} / {m.meldingen}</td>
                  <td style={{ ...cel, color: m.p1_gemist ? ROOD : undefined }}>{m.p1_gemist}</td>
                  <td style={{ ...cel, color: m.geen_voorstel ? GOUD : undefined }}>{m.geen_voorstel}</td>
                  <td style={cel}>${m.kosten_dollar.toFixed(2)}</td>
                  <td style={{ ...cel, color: m.poort ? GROEN : GOUD }}>{m.poort ? 'gehaald' : 'niet gehaald'}</td>
                </tr>))}
              </tbody>
            </table>
          </div>
          {p.leren && <span style={klein}>Met de werkinstructie{p.leren.instructie ? '' : ' (leeg)'} en {p.leren.voorbeelden} voorbeelden van het project; {p.leren.extra_testberichten} daarvan telden ook als testbericht.</span>}
          <span style={{ fontSize: 13 }}><b>Keuze volgens de regel:</b> {p.keuze}. <span style={klein}>{p.uitleg}</span></span>
          <span style={klein}>De tabel telt alleen het toetsdeel; het oefendeel is om de werkinstructie op te schrijven. Per stijl staat in het volledige verslag. Poort: soort en plek goed in 9 van de 10 meldingen, en geen P1 gemist. Een duurder model wint alleen bij minstens 5 per 100 meer goed én een tekentoets onder 0,05.</span>
          <button style={{ ...knop(), alignSelf: 'flex-start' }} onClick={() => setVolledig(v => !v)}>{volledig ? 'Verberg' : 'Toon'} het volledige verslag</button>
          {volledig && <pre style={{ margin: 0, maxHeight: 420, overflow: 'auto', fontSize: 12, background: '#0a0c0e', border: '1px solid #232a31', padding: 10, whiteSpace: 'pre-wrap' }}>{p.verslag}</pre>}
        </>
      )}
    </div>
  );
}

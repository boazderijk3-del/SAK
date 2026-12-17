// Ruimtes (Boaz, 17-12-2026): "ik moet een super admin account hebben om ook
// andere ruimtes voor andere beheerders in te richten. en ik moet er in
// noodgevallen bij kunnen". Geen ontwerp in het pakket: bouwstenen van Systeem.
//
// - De superadmin ziet alle ruimtes, maakt er een met haar eerste beheerder, en
//   stapt er met noodtoegang in (reden + code uit de authenticator-app, vier uur).
// - Een beheerder ziet zijn eigen ruimte, en elke keer dat de superadmin erin was.
// - Goud = hier moet een mens iets mee: een wachtwoord doorgeven, een lopende noodtoegang.
import { useCallback, useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiFout } from './api';
import { useSessie } from '../sessie/sessie';

type Beheerder = { naam: string; email: string; ingetrokken: boolean };
type Ruimte = { id: string; naam: string; hoofd: boolean; aangemaakt: string; opdrachtgevers: number; actief: number; beheerders: Beheerder[] };
type Toegang = { van: string; tot: string; lopend: boolean; reden: string; ruimte: string; door: string };
type Overzicht = {
  ruimtes: Ruimte[];
  toegang: { ruimteId: string; ruimte: string; reden: string; van: string; tot: string } | null;
  geschiedenis: Toegang[];
};
type Eigen = { ruimte: { id: string; naam: string; hoofd: boolean }; toegangen: Toegang[] };
type NieuwAccount = { wachtwoord: string; otpauth: string; qr: string };

async function vraag<T>(pad: string, init?: RequestInit): Promise<T> {
  let r: Response;
  try { r = await fetch(pad, { credentials: 'same-origin', ...init, headers: { 'Content-Type': 'application/json' } }); }
  catch { throw new ApiFout(0, 'Geen verbinding met de server.'); }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new ApiFout(r.status, d?.detail?.fout ?? `Fout ${r.status}`);
  return d as T;
}

const ms = (n: string, s: number) => <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'" }}>{n}</span>;
const TEAL = '#35d0c4', GOUD = '#f2b33d', ROOD = '#ff5f57';
const paneel: CSSProperties = { border: '1px solid #232a31', background: '#0d1013', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };
const kop: CSSProperties = { font: "700 15px Barlow, sans-serif", color: '#e6e9ec', margin: 0 };
const klein: CSSProperties = { fontSize: 12, color: '#8a949e' };
const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, width: '100%', minWidth: 0, boxSizing: 'border-box', colorScheme: 'dark' };
const knop = (sterk = false): CSSProperties => ({ border: sterk ? 0 : '1px solid #2c343c', background: sterk ? GOUD : 'transparent', color: sterk ? '#0a0c0e' : '#c3cad1', padding: '6px 10px', cursor: 'pointer', fontSize: 13, fontWeight: sterk ? 700 : 400, whiteSpace: 'nowrap', textDecoration: 'none' });
const t = (iso: string) => new Date(iso).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const uur = (iso: string) => new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });

/** Zes cijfers uit de authenticator-app. De waarde meteen gelijktrekken (zie CLAUDE.md, 2FA-veld). */
function CodeVeld({ waarde, zet }: { waarde: string; zet: (v: string) => void }) {
  return (
    <input aria-label="Code uit je authenticator-app" inputMode="numeric" autoComplete="one-time-code" placeholder="123456"
      value={waarde} style={{ ...invoer, width: 110, letterSpacing: '.2em', fontFamily: "'JetBrains Mono', monospace" }}
      onChange={e => { const v = e.target.value.replace(/\D/g, '').slice(0, 6); e.target.value = v; zet(v); }} />
  );
}

function Kop() {
  return (
    <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', minHeight: 52, padding: '8px 14px', borderBottom: '1px solid #232a31', background: '#0d1013' }}>
      <a href="/" style={{ display: 'flex', alignItems: 'baseline', gap: 8, color: 'inherit', textDecoration: 'none' }}>
        <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: GOUD, letterSpacing: '.06em' }}>SAK</span>
        <span style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: '#8a949e' }}>Ruimtes</span>
      </a>
      <div style={{ flex: 1 }} />
      <Link to="/sak/beheer" style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6 }}>{ms('badge', 17)}Beheer</Link>
    </header>
  );
}

/** Het eenmalige wachtwoord en de tweestaps-QR van een nieuwe beheerder. */
function Eenmalig({ naam, email, a, sluit }: { naam: string; email: string; a: NieuwAccount; sluit: () => void }) {
  return (
    <section role="status" aria-label="Nieuwe beheerder" data-eenmalig style={{ ...paneel, borderColor: GOUD }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {ms('key', 18)}<h2 style={{ ...kop, flex: 1, color: GOUD }}>Geef dit door aan {naam}</h2>
        <button style={knop()} onClick={sluit}>Doorgegeven, sluit</button>
      </div>
      <div style={{ fontSize: 13, lineHeight: 1.5 }}>
        Dit zie je één keer. {naam} logt in met <b>{email}</b> en dit tijdelijke wachtwoord, en scant de QR met een
        authenticator-app. Geef het wachtwoord en de QR via een ander kanaal door dan het e-mailadres.
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center' }}>
        <code data-wachtwoord style={{ font: "600 16px 'JetBrains Mono', monospace", background: '#0a0c0e', border: '1px solid #2c343c', padding: '8px 12px' }}>{a.wachtwoord}</code>
        <div style={{ background: '#fff', padding: 6, lineHeight: 0 }} dangerouslySetInnerHTML={{ __html: a.qr }} />
      </div>
    </section>
  );
}

export function Ruimtes() {
  const [o, setO] = useState<Overzicht | null>(null);
  const [eigen, setEigen] = useState<Eigen | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [geen, setGeen] = useState(false);
  const [bezig, setBezig] = useState(false);
  const [melding, setMelding] = useState<{ tekst: string; goed: boolean } | null>(null);
  const [nieuw, setNieuw] = useState({ naam: '', beheerderNaam: '', beheerderEmail: '', code: '' });
  const [eenmalig, setEenmalig] = useState<{ naam: string; email: string; a: NieuwAccount } | null>(null);
  const [open, setOpen] = useState<{ id: string; wat: 'toegang' | 'beheerder' } | null>(null);
  const [form, setForm] = useState({ reden: '', naam: '', email: '', code: '' });

  const laad = useCallback(async () => {
    try {
      setO(await vraag<Overzicht>('/api/sak/ruimtes')); setFout(null);
    } catch (e) {
      if ((e as ApiFout).status !== 403) { setFout((e as ApiFout).message); return; }
      // Geen superadmin: de eigen ruimte (alleen voor de beheerder).
      try { setEigen(await vraag<Eigen>('/api/sak/ruimte')); setFout(null); }
      catch (x) { if ((x as ApiFout).status === 403) setGeen(true); else setFout((x as ApiFout).message); }
    }
  }, []);
  useEffect(() => { document.title = 'SAK · Ruimtes'; laad(); }, [laad]);

  async function doe<T>(f: () => Promise<T>, goed: string, na?: (x: T) => void) {
    setBezig(true); setMelding(null);
    try {
      const x = await f();
      if (na) na(x);
      setMelding({ tekst: goed, goed: true });
      return true;
    } catch (e) { setMelding({ tekst: (e as ApiFout).message, goed: false }); return false; }
    finally { setBezig(false); }
  }

  async function maak(e: FormEvent) {
    e.preventDefault();
    const n = { ...nieuw };
    const ok = await doe(() => vraag<Overzicht & { beheerder: NieuwAccount }>('/api/sak/ruimtes', { method: 'POST', body: JSON.stringify(n) }),
      `Ruimte ${n.naam.trim()} staat klaar.`, x => { setO(x); setEenmalig({ naam: n.beheerderNaam.trim(), email: n.beheerderEmail.trim(), a: x.beheerder }); });
    setNieuw(ok ? { naam: '', beheerderNaam: '', beheerderEmail: '', code: '' } : { ...n, code: '' });
  }
  async function stuur(e: FormEvent, r: Ruimte) {
    e.preventDefault();
    if (!open) return;
    const f = { ...form };
    const ok = open.wat === 'toegang'
      ? await doe(() => vraag<Overzicht>(`/api/sak/ruimtes/${r.id}/toegang`, { method: 'POST', body: JSON.stringify({ reden: f.reden, code: f.code }) }),
        r.hoofd ? 'Terug in de hoofdruimte.' : `Je zit nu in ${r.naam}. Meldkamer en Beheer tonen deze ruimte tot je stopt.`, setO)
      : await doe(() => vraag<Overzicht & { beheerder: NieuwAccount }>(`/api/sak/ruimtes/${r.id}/beheerders`, { method: 'POST', body: JSON.stringify({ naam: f.naam, email: f.email, code: f.code }) }),
        `Beheerder erbij in ${r.naam}.`, x => { setO(x); setEenmalig({ naam: f.naam.trim(), email: f.email.trim(), a: x.beheerder }); });
    setForm(ok ? { reden: '', naam: '', email: '', code: '' } : { ...f, code: '' });
    if (ok) setOpen(null);
  }
  const stop = () => doe(() => vraag<Overzicht>('/api/sak/ruimtes/toegang/stoppen', { method: 'POST' }), 'Noodtoegang gestopt. Je zit weer in je eigen ruimte.', setO);

  return (
    <div style={{ minHeight: '100vh', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif' }}>
      <Kop />
      {fout && (
        <div role="alert" style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 14px', background: 'rgba(255,95,87,.12)', borderBottom: `1px solid ${ROOD}`, fontSize: 13 }}>
          {ms('error', 18)}<span style={{ flex: 1 }}>{fout}{o || eigen ? ' Wat je ziet kan verouderd zijn.' : ''}</span>
          <button style={knop()} onClick={laad}>Opnieuw</button>
        </div>
      )}
      {melding && (
        <div role={melding.goed ? 'status' : 'alert'} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 14px', borderBottom: `1px solid ${melding.goed ? TEAL : ROOD}`, background: melding.goed ? 'rgba(53,208,196,.08)' : 'rgba(255,95,87,.12)', fontSize: 13 }}>
          {ms(melding.goed ? 'check_circle' : 'error', 18)}<span style={{ flex: 1 }}>{melding.tekst}</span>
          <button style={knop()} onClick={() => setMelding(null)}>Sluit</button>
        </div>
      )}

      {geen ? (
        <div style={{ padding: 24, color: '#8a949e' }}>Ruimtes zijn alleen voor de beheerder.</div>
      ) : eigen ? (
        <main style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: 14, maxWidth: 820 }}>
          <section style={paneel} aria-label="Jouw ruimte">
            <h2 style={kop}>Jouw ruimte: {eigen.ruimte.naam}</h2>
            <div style={{ fontSize: 13, color: '#9aa4ad', lineHeight: 1.5 }}>
              Alles wat je in Beheer en de meldkamer ziet, hoort bij deze ruimte: jouw opdrachtgevers, hun evenementen, je personeel
              en je materiaal. Andere bedrijven zien het niet. Alleen de beheerder van SAK kan er in een noodgeval bij, met een reden
              en zijn tweestapscode. Elke keer staat hieronder.
            </div>
          </section>
          <section style={paneel} aria-label="Noodtoegang tot jouw ruimte">
            <h2 style={kop}>Noodtoegang door de beheerder van SAK</h2>
            {eigen.toegangen.length === 0
              ? <div style={{ fontSize: 13, color: '#9aa4ad' }} data-leeg>Niemand van buiten je ruimte is erin geweest.</div>
              : <ToegangLijst rijen={eigen.toegangen} metRuimte={false} />}
          </section>
        </main>
      ) : !o ? (
        <div style={{ padding: 24, color: '#8a949e' }}>{fout ? 'Ruimtes niet te laden.' : 'Ruimtes laden…'}</div>
      ) : (
        <main style={{ display: 'flex', flexWrap: 'wrap', gap: 14, padding: 14, alignItems: 'flex-start' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0, flex: '999 1 560px' }}>
            {o.toegang && (
              <section role="status" aria-label="Lopende noodtoegang" data-noodtoegang style={{ ...paneel, borderColor: GOUD, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }}>
                {ms('emergency', 20)}
                <span style={{ flex: '1 1 300px', fontSize: 13, lineHeight: 1.5 }}>
                  <b style={{ color: GOUD }}>Je zit in {o.toegang.ruimte}</b> tot {uur(o.toegang.tot)}. Reden: {o.toegang.reden}.
                  De beheerders van {o.toegang.ruimte} zien dit.
                </span>
                <button style={knop(true)} onClick={stop} disabled={bezig}>Stoppen</button>
              </section>
            )}
            {eenmalig && <Eenmalig {...eenmalig} sluit={() => setEenmalig(null)} />}

            {o.ruimtes.map(r => {
              const hier = o.toegang ? o.toegang.ruimteId === r.id : r.hoofd;
              const f = open?.id === r.id ? open.wat : null;
              return (
                <section key={r.id} style={paneel} aria-label={r.naam} data-ruimte={r.naam}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <h2 style={{ ...kop, flex: 1 }}>{r.naam}</h2>
                    {r.hoofd && <span style={{ ...klein, border: '1px solid #2c343c', padding: '1px 8px', borderRadius: 999 }}>Hoofdruimte: Systeem, WhatsApp-nummer, website</span>}
                    {hier && <span style={{ fontSize: 13, color: TEAL }}>● Hier zit je nu</span>}
                  </div>
                  <div style={{ fontSize: 13, color: '#9aa4ad' }}>
                    {r.opdrachtgevers === 0 ? 'Nog geen opdrachtgevers' : `${r.opdrachtgevers} ${r.opdrachtgevers === 1 ? 'opdrachtgever' : 'opdrachtgevers'}`}
                    {' · '}{r.actief === 0 ? 'geen actief evenement' : `${r.actief} actief ${r.actief === 1 ? 'evenement' : 'evenementen'}`}
                    {' · '}sinds {t(r.aangemaakt)}
                  </div>
                  <div style={{ fontSize: 13 }}>
                    <span style={klein}>Beheerders: </span>
                    {r.beheerders.length === 0
                      ? <span style={{ color: GOUD }}>nog geen (alleen jij)</span>
                      : <>{r.beheerders.slice(0, 6).map((b, i) => <span key={b.email} style={{ color: b.ingetrokken ? '#5b646d' : undefined }}>{i ? ', ' : ''}{b.naam} ({b.email}){b.ingetrokken ? ', ingetrokken' : ''}</span>)}
                          {r.beheerders.length > 6 && <span style={klein}> en {r.beheerders.length - 6} meer</span>}</>}
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {!hier && !r.hoofd && <button style={knop()} aria-expanded={f === 'toegang'} onClick={() => setOpen(f === 'toegang' ? null : { id: r.id, wat: 'toegang' })}>{ms('emergency', 16)} Noodtoegang</button>}
                    {!hier && r.hoofd && <button style={knop()} onClick={stop} disabled={bezig}>Terug naar de hoofdruimte</button>}
                    <button style={knop()} aria-expanded={f === 'beheerder'} onClick={() => setOpen(f === 'beheerder' ? null : { id: r.id, wat: 'beheerder' })}>{ms('person_add', 16)} Beheerder erbij</button>
                  </div>
                  {f && (
                    <form onSubmit={e => stuur(e, r)} aria-label={f === 'toegang' ? `Noodtoegang tot ${r.naam}` : `Beheerder erbij in ${r.naam}`}
                      style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', borderTop: '1px solid #232a31', paddingTop: 10 }}>
                      {f === 'toegang' ? <>
                        <span style={{ fontSize: 13, flexBasis: '100%', color: '#9aa4ad' }}>
                          Vier uur lang zie en doe je alles in {r.naam}, en niets van je eigen ruimte. De beheerders van {r.naam} zien je reden.
                        </span>
                        <input aria-label="Reden" placeholder="Waarom moet je erin?" value={form.reden} maxLength={300}
                          onChange={e => setForm({ ...form, reden: e.target.value })} style={{ ...invoer, flex: '1 1 280px', width: 'auto' }} />
                      </> : <>
                        <input aria-label="Naam beheerder" placeholder="Naam" value={form.naam} onChange={e => setForm({ ...form, naam: e.target.value })} style={{ ...invoer, flex: '1 1 160px', width: 'auto' }} />
                        <input aria-label="E-mailadres beheerder" placeholder="naam@bedrijf.nl" type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} style={{ ...invoer, flex: '1 1 200px', width: 'auto' }} />
                      </>}
                      <CodeVeld waarde={form.code} zet={code => setForm({ ...form, code })} />
                      <button style={knop(true)} disabled={bezig || form.code.length !== 6 || (f === 'toegang' ? form.reden.trim().length < 3 : !form.naam.trim() || !form.email.includes('@'))}>
                        {f === 'toegang' ? 'Stap erin' : 'Maak beheerder'}
                      </button>
                    </form>
                  )}
                </section>
              );
            })}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0, flex: '1 1 320px' }}>
            <form onSubmit={maak} style={paneel} aria-label="Nieuwe ruimte">
              <h2 style={kop}>Nieuwe ruimte</h2>
              <div style={{ fontSize: 13, color: '#9aa4ad', lineHeight: 1.5 }}>
                Voor een ander beveiligingsbedrijf. Je maakt de ruimte met haar eerste beheerder; die richt de rest zelf in.
              </div>
              <label style={klein}>Naam van het bedrijf
                <input value={nieuw.naam} maxLength={80} onChange={e => setNieuw({ ...nieuw, naam: e.target.value })} style={invoer} />
              </label>
              <label style={klein}>Naam van de beheerder
                <input value={nieuw.beheerderNaam} maxLength={80} onChange={e => setNieuw({ ...nieuw, beheerderNaam: e.target.value })} style={invoer} />
              </label>
              <label style={klein}>E-mailadres van de beheerder
                <input type="email" value={nieuw.beheerderEmail} maxLength={200} onChange={e => setNieuw({ ...nieuw, beheerderEmail: e.target.value })} style={invoer} />
              </label>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <CodeVeld waarde={nieuw.code} zet={code => setNieuw({ ...nieuw, code })} />
                <button style={knop(true)} disabled={bezig || nieuw.code.length !== 6 || nieuw.naam.trim().length < 2 || nieuw.beheerderNaam.trim().length < 2 || !nieuw.beheerderEmail.includes('@')}>
                  Maak ruimte
                </button>
              </div>
            </form>
            <section style={paneel} aria-label="Noodtoegang, geschiedenis">
              <h2 style={kop}>Noodtoegang</h2>
              {o.geschiedenis.length === 0
                ? <div style={{ fontSize: 13, color: '#9aa4ad' }} data-leeg>Nog nooit gebruikt.</div>
                : <ToegangLijst rijen={o.geschiedenis} metRuimte />}
            </section>
          </div>
        </main>
      )}
    </div>
  );
}

function ToegangLijst({ rijen, metRuimte }: { rijen: Toegang[]; metRuimte: boolean }) {
  return (
    <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column' }}>
      {rijen.map((r, i) => (
        <li key={i} data-toegang style={{ borderTop: i ? '1px solid #232a31' : 0, padding: '7px 0', fontSize: 13, lineHeight: 1.45 }}>
          <div>
            {r.lopend && <b style={{ color: GOUD }}>Nu binnen · </b>}
            {t(r.van)} tot {r.lopend ? uur(r.tot) + ' (uiterlijk)' : uur(r.tot)}
            {metRuimte ? <> · <b>{r.ruimte}</b></> : <> · {r.door}</>}
          </div>
          <div style={{ color: '#9aa4ad' }}>{r.reden}</div>
        </li>
      ))}
    </ul>
  );
}

/** Op elk scherm, alleen voor de superadmin: zit je met noodtoegang in een andere
 *  ruimte, dan zie je dat. Anders zou je in de verkeerde meldkamer kunnen werken. */
export function NoodtoegangBalk() {
  const { gebruiker } = useSessie();
  const [n, setN] = useState<{ ruimte: string; tot: string } | null>(null);
  const superadmin = !!gebruiker?.superadmin;
  useEffect(() => {
    if (!superadmin) { setN(null); return; }
    let weg = false;
    const kijk = () => vraag<{ ruimte: { noodtoegang: { ruimte: string; tot: string } | null } | null }>('/api/sak/projecten')
      .then(d => { if (!weg) setN(d.ruimte?.noodtoegang ?? null); }).catch(() => null);
    kijk();
    const k = setInterval(kijk, 60_000);
    return () => { weg = true; clearInterval(k); };
  }, [superadmin]);
  if (!n) return null;
  return (
    <div role="status" data-noodtoegang-balk style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '6px 14px', background: 'rgba(242,179,61,.14)', borderBottom: `1px solid ${GOUD}`, color: '#e6e9ec', fontFamily: 'Barlow, sans-serif', fontSize: 13 }}>
      {ms('emergency', 17)}
      <span style={{ flex: 1 }}><b style={{ color: GOUD }}>Noodtoegang:</b> je werkt in {n.ruimte}, tot {uur(n.tot)}.</span>
      <Link to="/sak/ruimtes" style={{ color: GOUD }}>Stoppen</Link>
    </div>
  );
}

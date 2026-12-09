// De publieke website vanuit Beheer (Boaz, 09-12-2026): veilige havens
// invoeren en contactberichten lezen. Alleen de beheerder. Geen ontwerp in het
// pakket: bouwstenen van Beheer (zelfde stijl als Opdrachten).
import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiFout } from './api';

type Tijden = Record<string, { open: string; dicht: string }>;
type Haven = { id: string; naam: string; adres: string; lat: number; lng: number; ehbo: boolean; openingstijden: Tijden; actief: boolean; nuOpen: boolean };
type Bericht = { id: string; tijd: string; naam: string; organisatie: string; rol: string; email: string; telefoon: string; bericht: string; gelezen: { naam: string; tijd: string } | null };
const DAGEN = [['ma', 'Ma'], ['di', 'Di'], ['wo', 'Wo'], ['do', 'Do'], ['vr', 'Vr'], ['za', 'Za'], ['zo', 'Zo']] as const;

async function vraag<T>(pad: string, init?: RequestInit): Promise<T> {
  let r: Response;
  try { r = await fetch(pad, { credentials: 'same-origin', ...init, headers: { 'Content-Type': 'application/json' } }); }
  catch { throw new ApiFout(0, 'Geen verbinding met de server.'); }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new ApiFout(r.status, d?.detail?.fout ?? `Fout ${r.status}`);
  return d as T;
}

const ms = (n: string, s: number) => <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'" }}>{n}</span>;
const paneel: CSSProperties = { border: '1px solid #232a31', background: '#0d1013', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };
const kop: CSSProperties = { font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase', color: '#8a949e', margin: 0 };
const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, width: '100%', minWidth: 0, boxSizing: 'border-box', fontFamily: 'inherit', colorScheme: 'dark' };
const knop = (sterk = false): CSSProperties => ({ border: sterk ? 0 : '1px solid #2c343c', background: sterk ? '#f2b33d' : 'transparent', color: sterk ? '#0a0c0e' : '#c3cad1', padding: '6px 10px', cursor: 'pointer', fontSize: 13, fontWeight: sterk ? 700 : 400, whiteSpace: 'nowrap', textDecoration: 'none' });
const label: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: '#8a949e', minWidth: 0 };
const TEAL = '#35d0c4', GOUD = '#f2b33d';
const leeg = () => ({ naam: '', adres: '', coord: '', ehbo: false, actief: true, tijden: {} as Tijden });
const t = (iso: string) => new Date(iso).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** "52.1601, 4.4970" (zoals Google Maps het kopieert) -> [lat, lng]. */
function coord(s: string): [number, number] | null {
  const m = s.match(/(-?\d+(?:\.\d+)?)\s*[,; ]\s*(-?\d+(?:\.\d+)?)/);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

export function Website() {
  const [havens, setHavens] = useState<Haven[] | null>(null);
  const [berichten, setBerichten] = useState<Bericht[] | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [f, setF] = useState(leeg());
  const [bewerk, setBewerk] = useState<string | null>(null);
  const [melding, setMelding] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);

  useEffect(() => {
    document.title = 'SAK · Website';
    vraag<{ havens: Haven[] }>('/api/sak/havens').then(d => setHavens(d.havens)).catch((e: ApiFout) => setFout(e.message));
    vraag<{ berichten: Bericht[] }>('/api/sak/contact').then(d => setBerichten(d.berichten)).catch((e: ApiFout) => setFout(e.message));
  }, []);

  function begin(h: Haven) {
    setBewerk(h.id); setMelding(null);
    setF({ naam: h.naam, adres: h.adres, coord: `${h.lat}, ${h.lng}`, ehbo: h.ehbo, actief: h.actief, tijden: h.openingstijden });
  }

  async function bewaar(e: FormEvent) {
    e.preventDefault();
    const c = coord(f.coord);
    if (!c) { setMelding('Plak de coördinaten, bijvoorbeeld 52.1601, 4.4970.'); return; }
    setBezig(true); setMelding(null);
    try {
      const body = JSON.stringify({ naam: f.naam, adres: f.adres, lat: c[0], lng: c[1], ehbo: f.ehbo, actief: f.actief, openingstijden: f.tijden });
      const d = await vraag<{ havens: Haven[] }>(bewerk ? `/api/sak/havens/${bewerk}` : '/api/sak/havens', { method: bewerk ? 'PUT' : 'POST', body });
      setHavens(d.havens); setMelding(bewerk ? 'Opgeslagen.' : 'Toegevoegd.'); setBewerk(null); setF(leeg());
    } catch (x) { setMelding((x as ApiFout).message); } finally { setBezig(false); }
  }

  async function gelezen(id: string) {
    try {
      await vraag(`/api/sak/contact/${id}/gelezen`, { method: 'POST' });
      setBerichten((await vraag<{ berichten: Bericht[] }>('/api/sak/contact')).berichten);
    } catch (x) { setFout((x as ApiFout).message); }
  }

  const zetTijd = (dag: string, k: 'open' | 'dicht', v: string) => setF(o => {
    const cur = o.tijden[dag] ?? { open: '', dicht: '' };
    const nieuw = { ...o.tijden, [dag]: { ...cur, [k]: v } };
    if (!nieuw[dag].open && !nieuw[dag].dicht) delete nieuw[dag];
    return { ...o, tijden: nieuw };
  });
  const ongelezen = berichten?.filter(b => !b.gelezen).length ?? 0;

  return (
    <div style={{ minHeight: '100vh', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', minHeight: 52, padding: '8px 14px', borderBottom: '1px solid #232a31', background: '#0d1013' }}>
        <a href="/" style={{ display: 'flex', alignItems: 'baseline', gap: 8, color: 'inherit', textDecoration: 'none' }}>
          <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: GOUD, letterSpacing: '.06em' }}>SAK</span>
          <span style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: '#8a949e' }}>Publieke website</span>
        </a>
        <div style={{ flex: 1 }} />
        <Link to="/sak/beheer" style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6 }}>{ms('badge', 17)}Beheer</Link>
      </header>
      {fout && <div role="alert" style={{ padding: '8px 14px', background: 'rgba(255,95,87,.12)', borderBottom: '1px solid #ff5f57', fontSize: 13 }}>{fout}</div>}

      <main style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 14, padding: 14, alignItems: 'start' }}>
        <section style={paneel} aria-label="Veilige havens">
          <h2 style={kop}>Veilige havens</h2>
          <div style={{ fontSize: 13, color: '#9aa4ad' }}>Op de openbare meldkaart staat een haven alleen zolang hij volgens zijn openingstijden open is. Er staat altijd een portier.</div>
          {havens === null ? <div style={{ fontSize: 13, color: '#8a949e' }}>{fout ? 'Niet te laden.' : 'Ophalen…'}</div>
            : havens.length === 0 ? <div style={{ fontSize: 13, color: '#8a949e' }}>Nog geen veilige havens. Voeg hieronder de eerste toe.</div>
            : (
              <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {havens.map(h => (
                  <li key={h.id} data-haven={h.naam} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 0', borderBottom: '1px solid #232a31', opacity: h.actief ? 1 : .55 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>{h.naam}</div>
                      <div style={{ fontSize: 12, color: '#8a949e' }}>{h.adres} · {h.ehbo ? 'portier + EHBO' : 'portier'}</div>
                    </div>
                    <span style={{ fontSize: 12, color: !h.actief ? '#8a949e' : h.nuOpen ? TEAL : '#8a949e' }}>{!h.actief ? 'Uitgezet' : h.nuOpen ? 'Nu op de kaart' : 'Nu dicht'}</span>
                    <button style={knop()} onClick={() => begin(h)}>Wijzig</button>
                  </li>
                ))}
              </ul>
            )}

          <form onSubmit={bewaar} aria-label={bewerk ? 'Haven wijzigen' : 'Haven toevoegen'} style={{ display: 'grid', gap: 10, borderTop: '1px solid #232a31', paddingTop: 12 }}>
            <h3 style={kop}>{bewerk ? 'Wijzigen' : 'Toevoegen'}</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 10 }}>
              <label style={label}>Naam<input aria-label="Naam" style={invoer} value={f.naam} maxLength={100} onChange={e => setF({ ...f, naam: e.target.value })} /></label>
              <label style={label}>Adres<input aria-label="Adres" style={invoer} value={f.adres} maxLength={200} onChange={e => setF({ ...f, adres: e.target.value })} /></label>
            </div>
            <label style={label}>Coördinaten (rechtsklik op de plek in Google Maps en kopieer de getallen)
              <input aria-label="Coördinaten" style={invoer} value={f.coord} placeholder="52.1601, 4.4970" onChange={e => setF({ ...f, coord: e.target.value })} />
            </label>
            <div style={label}>Openingstijden (dicht vóór open = loopt door na middernacht)</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0,1fr) minmax(0,1fr)', gap: '4px 8px', alignItems: 'center', fontSize: 13 }}>
              {DAGEN.map(([k, n]) => [
                <span key={k + 'n'}>{n}</span>,
                <input key={k + 'o'} aria-label={`${n} open`} type="time" style={invoer} value={f.tijden[k]?.open ?? ''} onChange={e => zetTijd(k, 'open', e.target.value)} />,
                <input key={k + 'd'} aria-label={`${n} dicht`} type="time" style={invoer} value={f.tijden[k]?.dicht ?? ''} onChange={e => zetTijd(k, 'dicht', e.target.value)} />,
              ])}
            </div>
            <label style={{ fontSize: 13, display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={f.ehbo} onChange={e => setF({ ...f, ehbo: e.target.checked })} />Er is meestal iemand met EHBO</label>
            <label style={{ fontSize: 13, display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={f.actief} onChange={e => setF({ ...f, actief: e.target.checked })} />Aangesloten (uitvinken haalt hem meteen van de kaart)</label>
            {melding && <div role="status" style={{ fontSize: 13, color: /^(Opgeslagen|Toegevoegd)/.test(melding) ? TEAL : '#ff8a80' }}>{melding}</div>}
            <div style={{ display: 'flex', gap: 8 }}>
              <button style={knop(true)} disabled={bezig}>{bewerk ? 'Opslaan' : 'Toevoegen'}</button>
              {bewerk && <button type="button" style={knop()} onClick={() => { setBewerk(null); setF(leeg()); setMelding(null); }}>Annuleren</button>}
            </div>
          </form>
        </section>

        <section style={paneel} aria-label="Contactberichten">
          <h2 style={kop}>Contactberichten {ongelezen > 0 && <span style={{ color: GOUD }}>· {ongelezen} nieuw</span>}</h2>
          {berichten === null ? <div style={{ fontSize: 13, color: '#8a949e' }}>{fout ? 'Niet te laden.' : 'Ophalen…'}</div>
            : berichten.length === 0 ? <div style={{ fontSize: 13, color: '#8a949e' }}>Nog geen berichten via het contactformulier.</div>
            : berichten.map(b => (
              <article key={b.id} data-bericht={b.email} style={{ borderLeft: `3px solid ${b.gelezen ? '#2c343c' : GOUD}`, padding: '6px 10px', display: 'grid', gap: 4 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <strong>{b.naam}</strong>
                  <span style={{ fontSize: 12, color: '#8a949e' }}>{[b.rol, b.organisatie].filter(Boolean).join(' · ')}</span>
                  <span style={{ flex: 1 }} />
                  <span style={{ fontSize: 12, color: '#8a949e' }}>{t(b.tijd)}</span>
                </div>
                <div style={{ fontSize: 14, whiteSpace: 'pre-wrap' }}>{b.bericht}</div>
                <div style={{ fontSize: 13, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                  <a href={`mailto:${b.email}`} style={{ color: TEAL }}>{b.email}</a>
                  {b.telefoon && <a href={`tel:${b.telefoon}`} style={{ color: TEAL }}>{b.telefoon}</a>}
                  <span style={{ flex: 1 }} />
                  {b.gelezen
                    ? <span style={{ fontSize: 12, color: '#8a949e' }}>Gelezen door {b.gelezen.naam}</span>
                    : <button style={knop()} onClick={() => gelezen(b.id)}>Gelezen</button>}
                </div>
              </article>
            ))}
        </section>
      </main>
    </div>
  );
}

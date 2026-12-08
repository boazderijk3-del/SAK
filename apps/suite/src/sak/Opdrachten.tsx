// Opdrachtgevers en opdrachten (Boaz, 08-12-2026). Geen ontwerp in het
// pakket: bouwstenen van Beheer. Een opdracht is eenmalig (een feest met data)
// of doorlopend (een discotheek met vaste openingstijden per weekdag), en
// heeft een eigen meldpagina op /{opdrachtgever}/{opdracht}.
import { useEffect, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { ApiFout } from './api';
import { fotoNaarData } from './incident-api';

type Opdracht = { id: string; slug: string; naam: string; type: string; status: string; meldpagina: string; info: Record<string, unknown> };
type Og = { id: string; slug: string; naam: string; soort: string; bron: 'bestand' | 'beheer'; kleur: string | null; plekken: string[]; logo: string | null; opdrachten: Opdracht[] };
const DAGEN = [['ma', 'Maandag'], ['di', 'Dinsdag'], ['wo', 'Woensdag'], ['do', 'Donderdag'], ['vr', 'Vrijdag'], ['za', 'Zaterdag'], ['zo', 'Zondag']] as const;

async function vraag<T>(pad: string, init?: RequestInit): Promise<T> {
  let r: Response;
  try { r = await fetch(pad, { credentials: 'same-origin', ...init, headers: { 'Content-Type': 'application/json' } }); }
  catch { throw new ApiFout(0, 'Geen verbinding met de server.'); }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new ApiFout(r.status, d?.detail?.fout ?? `Fout ${r.status}`);
  return d as T;
}
const post = (b: unknown, m = 'POST'): RequestInit => ({ method: m, body: JSON.stringify(b) });

const ms = (n: string, s: number) => <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'" }}>{n}</span>;
const paneel: CSSProperties = { border: '1px solid #232a31', background: '#0d1013', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };
const kop: CSSProperties = { font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase', color: '#8a949e' };
const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, minWidth: 0, fontFamily: 'inherit' };
const knop = (sterk = false): CSSProperties => ({ border: sterk ? 0 : '1px solid #2c343c', background: sterk ? '#f2b33d' : 'transparent', color: sterk ? '#0a0c0e' : '#c3cad1', padding: '5px 9px', cursor: 'pointer', fontSize: 13, fontWeight: sterk ? 700 : 400, whiteSpace: 'nowrap', textDecoration: 'none' });
const label: CSSProperties = { fontSize: 12, color: '#8a949e' };

export function Opdrachten() {
  const [lijst, setLijst] = useState<Og[] | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [melding, setMelding] = useState<string | null>(null);
  const [nieuwOg, setNieuwOg] = useState({ naam: '', soort: '', kleur: '#2f5b94', plekken: '', logo: '' });
  const [opdrachtVoor, setOpdrachtVoor] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);

  useEffect(() => {
    document.title = 'SAK · Opdrachten';
    vraag<{ opdrachtgevers: Og[] }>('/api/sak/opdrachtgevers').then(d => setLijst(d.opdrachtgevers)).catch((e: ApiFout) => setFout(e.message));
  }, []);
  async function doe(f: () => Promise<{ opdrachtgevers: Og[] }>, klaar: string, na?: () => void) {
    setBezig(true); setMelding(null);
    try { setLijst((await f()).opdrachtgevers); setMelding(klaar); na?.(); } catch (e) { setMelding((e as ApiFout).message); } finally { setBezig(false); }
  }

  return (
    <div style={{ minHeight: '100vh', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', minHeight: 52, padding: '8px 14px', borderBottom: '1px solid #232a31', background: '#0d1013' }}>
        <a href="/" style={{ display: 'flex', alignItems: 'baseline', gap: 8, color: 'inherit', textDecoration: 'none' }}>
          <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: '#f2b33d', letterSpacing: '.06em' }}>SAK</span>
          <span style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: '#8a949e' }}>Opdrachtgevers en opdrachten</span>
        </a>
        <div style={{ flex: 1 }} />
        <Link to="/sak/beheer" style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6 }}>{ms('badge', 17)}Beheer</Link>
        <Link to="/sak/meldkamer" style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6 }}>{ms('notifications', 17)}Meldkamer</Link>
      </header>
      {fout && <div role="alert" style={{ padding: '8px 14px', background: 'rgba(255,95,87,.12)', borderBottom: '1px solid #ff5f57', fontSize: 13 }}>{fout}</div>}
      {melding && <div role="status" style={{ padding: '8px 14px', background: 'rgba(242,179,61,.1)', borderBottom: '1px solid #f2b33d', fontSize: 13 }}>{melding}</div>}
      <main style={{ padding: 16, display: 'grid', gridTemplateColumns: 'minmax(0,2fr) minmax(300px,1fr)', gap: 16, alignItems: 'start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {!lijst ? <div style={{ color: '#8a949e' }}>{fout ? '' : 'Laden…'}</div> : lijst.map(o => (
            <section key={o.id} aria-label={o.naam} style={paneel}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {o.logo ? <img src={o.logo} alt="" style={{ height: 32, background: o.kleur ?? '#2c343c', padding: 4 }} /> : <span style={{ width: 32, height: 32, background: o.kleur ?? '#2c343c' }} />}
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 17, fontWeight: 600 }}>{o.naam}</div>
                  <div style={label}>{o.soort || 'Opdrachtgever'} · /{o.slug}{o.bron === 'bestand' ? ' · huisstijl uit een bestand in de code' : ''}</div>
                </div>
                <button onClick={() => setOpdrachtVoor(opdrachtVoor === o.id ? null : o.id)} style={knop()}>+ Opdracht</button>
              </div>
              {o.opdrachten.length === 0 && <div style={label}>Nog geen opdrachten.</div>}
              {o.opdrachten.map(p => {
                const info = p.info as { soort?: string; datum?: string; einddatum?: string; open?: string; dicht?: string; adres?: string; openingstijden?: Record<string, { open: string; dicht: string }> };
                const tijden = info.soort === 'doorlopend'
                  ? DAGEN.filter(([k]) => info.openingstijden?.[k]).map(([k]) => `${k} ${info.openingstijden![k].open}–${info.openingstijden![k].dicht}`).join(' · ')
                  : [info.datum && (info.einddatum ? `${info.datum} t/m ${info.einddatum}` : info.datum), info.open && `${info.open}–${info.dicht}`].filter(Boolean).join(' · ') || 'Datum nog niet ingevuld';
                return (
                  <div key={p.id} data-opdracht={p.naam} style={{ display: 'flex', gap: 10, alignItems: 'center', borderTop: '1px solid #232a31', paddingTop: 8, opacity: p.status === 'Actief' ? 1 : .55 }}>
                    <div style={{ flex: 1, minWidth: 0, fontSize: 13 }}>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>{p.naam} <span style={{ ...label, fontWeight: 400 }}>· {info.soort === 'doorlopend' ? 'doorlopend' : 'eenmalig'}{p.status !== 'Actief' ? ' · afgerond' : ''}</span></div>
                      <div style={{ color: '#c3cad1' }}>{tijden}{info.adres ? ` · ${info.adres}` : ''}</div>
                      <a href={p.meldpagina} target="_blank" rel="noreferrer" style={{ font: "500 12px 'JetBrains Mono',monospace", color: '#f2b33d' }}>{location.host}{p.meldpagina}</a>
                    </div>
                    {p.status === 'Actief' && <>
                      <Link to={`/sak/dashboard?project=${p.id}`} style={knop()}>Dashboard</Link>
                      <Link to={`/sak/beheer?project=${p.id}`} style={knop()}>Personeel</Link>
                    </>}
                    <button disabled={bezig} onClick={() => doe(() => vraag(`/api/sak/opdrachten/${p.id}/status`, post({ status: p.status === 'Actief' ? 'Afgerond' : 'Actief' }, 'PUT')), p.status === 'Actief' ? `${p.naam} afgerond.` : `${p.naam} weer actief.`)} style={knop()}>
                      {p.status === 'Actief' ? 'Afronden' : 'Heropenen'}
                    </button>
                  </div>
                );
              })}
              {opdrachtVoor === o.id && <NieuweOpdracht bezig={bezig} opslaan={b => doe(() => vraag(`/api/sak/opdrachtgevers/${o.id}/opdrachten`, post(b)), `Opdracht ${b.naam} aangemaakt. De meldpagina werkt meteen.`, () => setOpdrachtVoor(null))} />}
            </section>
          ))}
        </div>
        <section aria-label="Nieuwe opdrachtgever" style={paneel}>
          <div style={kop}>Nieuwe opdrachtgever</div>
          <input aria-label="Naam opdrachtgever" value={nieuwOg.naam} onChange={e => setNieuwOg({ ...nieuwOg, naam: e.target.value })} placeholder="Naam, bijv. Club Next" style={invoer} />
          <input aria-label="Soort" value={nieuwOg.soort} onChange={e => setNieuwOg({ ...nieuwOg, soort: e.target.value })} placeholder="Soort: Discotheek, Studentenvereniging…" style={invoer} />
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, ...label }}>Huiskleur meldpagina
            <input aria-label="Kleur" type="color" value={nieuwOg.kleur} onChange={e => setNieuwOg({ ...nieuwOg, kleur: e.target.value })} style={{ width: 44, height: 28, background: 'none', border: '1px solid #2c343c' }} />
          </label>
          <textarea aria-label="Plekken" value={nieuwOg.plekken} onChange={e => setNieuwOg({ ...nieuwOg, plekken: e.target.value })} rows={4} placeholder={'Plekken op de meldpagina, één per regel.\nBijv. Ingang, Bar, Toiletten'} style={{ ...invoer, resize: 'vertical' }} />
          <label style={{ ...knop(), textAlign: 'center' }}>{nieuwOg.logo ? 'Logo gekozen' : 'Logo (optioneel)'}
            <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={async e => { const f = e.target.files?.[0]; if (f) setNieuwOg({ ...nieuwOg, logo: await fotoNaarData(f, 800) }); }} />
          </label>
          <button disabled={bezig || nieuwOg.naam.trim().length < 2} style={knop(true)} onClick={() => doe(
            () => vraag('/api/sak/opdrachtgevers', post({ naam: nieuwOg.naam, soort: nieuwOg.soort, kleur: nieuwOg.kleur, plekken: nieuwOg.plekken.split('\n'), logo: nieuwOg.logo || null })),
            `${nieuwOg.naam} toegevoegd. Maak er nu een opdracht onder.`, () => setNieuwOg({ naam: '', soort: '', kleur: '#2f5b94', plekken: '', logo: '' }))}>Toevoegen</button>
          <div style={label}>Alleen een beheerder kan dit. Een te lichte kleur wordt geweigerd: witte tekst moet erop leesbaar zijn.</div>
        </section>
      </main>
    </div>
  );
}

type OpdrachtInvoer = { naam: string; type: string; soort: 'eenmalig' | 'doorlopend'; adres: string; datum: string; einddatum: string; open: string; dicht: string; openingstijden: Record<string, { open: string; dicht: string }> };

function NieuweOpdracht({ bezig, opslaan }: { bezig: boolean; opslaan: (b: OpdrachtInvoer) => void }) {
  const [b, setB] = useState<OpdrachtInvoer>({ naam: '', type: '', soort: 'eenmalig', adres: '', datum: '', einddatum: '', open: '', dicht: '', openingstijden: {} });
  const tijd = (dag: string, k: 'open' | 'dicht', v: string) => setB({ ...b, openingstijden: { ...b.openingstijden, [dag]: { open: '', dicht: '', ...b.openingstijden[dag], [k]: v } } });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, border: '1px solid #f2b33d', padding: 10 }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <input aria-label="Naam opdracht" value={b.naam} onChange={e => setB({ ...b, naam: e.target.value })} placeholder="Naam, bijv. Sine Regno of Clubavonden" style={{ ...invoer, flex: 2 }} />
        <input aria-label="Type" value={b.type} onChange={e => setB({ ...b, type: e.target.value })} placeholder="Type: Feest, Discotheek…" style={{ ...invoer, flex: 1 }} />
      </div>
      <input aria-label="Adres" value={b.adres} onChange={e => setB({ ...b, adres: e.target.value })} placeholder="Adres" style={invoer} />
      <div style={{ display: 'flex', gap: 4 }}>
        {(['eenmalig', 'doorlopend'] as const).map(s => (
          <button key={s} aria-pressed={b.soort === s} onClick={() => setB({ ...b, soort: s })} style={{ ...knop(), borderColor: b.soort === s ? '#f2b33d' : '#2c343c', color: b.soort === s ? '#f2b33d' : '#c3cad1' }}>
            {s === 'eenmalig' ? 'Eenmalig (feest met data)' : 'Doorlopend (vaste openingstijden)'}
          </button>
        ))}
      </div>
      {b.soort === 'eenmalig' ? (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', ...label }}>
          <span>Van</span><input aria-label="Eerste dag" type="date" value={b.datum} onChange={e => setB({ ...b, datum: e.target.value })} style={invoer} />
          <span>t/m</span><input aria-label="Laatste dag" type="date" value={b.einddatum} onChange={e => setB({ ...b, einddatum: e.target.value })} style={invoer} />
          <span>open</span><input aria-label="Open" type="time" value={b.open} onChange={e => setB({ ...b, open: e.target.value })} style={invoer} />
          <span>dicht</span><input aria-label="Dicht" type="time" value={b.dicht} onChange={e => setB({ ...b, dicht: e.target.value })} style={invoer} />
          <span>Mag later; je kunt het aanpassen op het dashboard.</span>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: '90px auto auto 1fr', gap: '4px 8px', alignItems: 'center', ...label }}>
          {DAGEN.map(([k, n]) => (
            <div key={k} style={{ display: 'contents' }}>
              <span>{n}</span>
              <input aria-label={`${n} open`} type="time" value={b.openingstijden[k]?.open ?? ''} onChange={e => tijd(k, 'open', e.target.value)} style={invoer} />
              <input aria-label={`${n} dicht`} type="time" value={b.openingstijden[k]?.dicht ?? ''} onChange={e => tijd(k, 'dicht', e.target.value)} style={invoer} />
              <span>{b.openingstijden[k]?.open ? '' : 'dicht'}</span>
            </div>
          ))}
        </div>
      )}
      <button disabled={bezig || b.naam.trim().length < 2} onClick={() => opslaan(b)} style={{ ...knop(true), alignSelf: 'flex-start' }}>Opdracht aanmaken</button>
    </div>
  );
}

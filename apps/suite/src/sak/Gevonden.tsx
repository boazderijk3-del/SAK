// Gevonden voorwerpen, lost & found (Boaz, 08-12-2026). Geen ontwerp in het
// pakket: bouwstenen van Materiaal. Wat nog niet is opgehaald staat bovenaan;
// zoeken gaat op nummer, soort, omschrijving en vindplaats.
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiFout, useStroom, wanneer, type Opdrachtgever } from './api';
import { fotoNaarData, gevonden as gv, type Voorwerp } from './incident-api';
import { uuid7 } from './uuid7';

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const paneel: CSSProperties = { border: '1px solid #232a31', background: '#0d1013', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };
const kop: CSSProperties = { font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase', color: '#8a949e' };
const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, minWidth: 0, fontFamily: 'inherit' };
const knop = (sterk = false, kleur = '#f2b33d'): CSSProperties => ({
  border: sterk ? 0 : '1px solid #2c343c', background: sterk ? kleur : 'transparent', color: sterk ? '#0a0c0e' : '#c3cad1',
  padding: '5px 9px', cursor: 'pointer', fontSize: 13, fontWeight: sterk ? 700 : 400, whiteSpace: 'nowrap',
});

// Zelfde lijst als gevonden.py (LEGITIMATIE). Geen documentnummer: alleen wat voor legitimatie.
const LEGITIMATIE = ['ID-kaart', 'Rijbewijs', 'Paspoort', 'Studentenpas / ledenpas', 'Anders', 'Geen'];

export function Gevonden() {
  const [zoek, setZoek] = useSearchParams();
  const [ogs, setOgs] = useState<Opdrachtgever[] | null>(null);
  const [lijst, setLijst] = useState<Awaited<ReturnType<typeof gv.lijst>> | null>(null);
  const [q, setQ] = useState('');
  const [stand, setStand] = useState<'open' | 'opgehaald' | 'alle'>('open');
  const [fout, setFout] = useState<string | null>(null);
  const [melding, setMelding] = useState<string | null>(null);
  const [nieuw, setNieuw] = useState({ soort: 'Telefoon', omschrijving: '', vindplaats: '', fotos: [] as string[] });
  const [mee, setMee] = useState<{ id: string; naam: string; notitie: string; telefoon: string; legitimatie: string; bewijs: string } | null>(null);
  const [bezig, setBezig] = useState(false);

  const projecten = useMemo(() => ogs?.flatMap(o => o.projecten.map(p => ({ ...p, og: o.naam }))) ?? [], [ogs]);
  const pid = zoek.get('project') ?? projecten[0]?.id ?? null;
  useEffect(() => { api.projecten().then(setOgs).catch((e: ApiFout) => setFout(e.message)); document.title = 'SAK · Gevonden voorwerpen'; }, []);
  const laad = useCallback(() => {
    if (pid) gv.lijst(pid, q, stand).then(x => { setLijst(x); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  }, [pid, q, stand]);
  useEffect(() => { const t = setTimeout(laad, 200); return () => clearTimeout(t); }, [laad]);
  const verbonden = useStroom(laad);

  async function doe(f: () => Promise<Voorwerp>, na: () => void) {
    setBezig(true); setMelding(null);
    try { await f(); na(); laad(); } catch (e) { setMelding((e as ApiFout).message); } finally { setBezig(false); }
  }

  return (
    <div style={{ minHeight: '100vh', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif', display: 'flex', flexDirection: 'column' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', minHeight: 52, padding: '8px 14px', borderBottom: '1px solid #232a31', background: '#0d1013' }}>
        <a href="/" title="Wissel van programma" style={{ display: 'flex', alignItems: 'baseline', gap: 8, color: 'inherit', textDecoration: 'none' }}>
          <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: '#f2b33d', letterSpacing: '.06em' }}>SAK</span>
          <span style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: '#8a949e' }}>Gevonden voorwerpen</span>
        </a>
        <select aria-label="Evenement" value={pid ?? ''} onChange={e => setZoek({ project: e.target.value }, { replace: true })} style={{ ...invoer, maxWidth: 300 }}>
          {projecten.map(p => <option key={p.id} value={p.id}>{p.og} · {p.naam}</option>)}
        </select>
        <span style={{ fontSize: 12, color: verbonden ? '#4fd18b' : '#ff5f57' }}>{verbonden ? '● Live' : '● Verbinding kwijt'}</span>
        <div style={{ flex: 1 }} />
        <Link to={pid ? `/sak/incidenten?project=${pid}` : '/sak/incidenten'} style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>{ms('folder_open', 17)}Incidenten</Link>
        <Link to={pid ? `/sak/meldkamer?project=${pid}` : '/sak/meldkamer'} style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>{ms('notifications', 17)}Meldkamer</Link>
      </header>
      {fout && <div role="alert" style={{ padding: '8px 14px', background: 'rgba(255,95,87,.12)', borderBottom: '1px solid #ff5f57', fontSize: 13 }}>{fout} Wat je ziet kan verouderd zijn.</div>}
      {melding && <div role="alert" style={{ padding: '8px 14px', background: 'rgba(242,179,61,.1)', borderBottom: '1px solid #f2b33d', fontSize: 13 }}>{melding}</div>}

      <main style={{ padding: 16, display: 'grid', gridTemplateColumns: 'minmax(0,2fr) minmax(280px,1fr)', gap: 16, alignItems: 'start' }}>
        <section aria-label="Lijst" style={paneel}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input aria-label="Zoeken" value={q} onChange={e => setQ(e.target.value)} placeholder="Zoek: G-0012, iPhone, zwart, garderobe…" style={{ ...invoer, flex: 1, minWidth: 200 }} />
            {(['open', 'opgehaald', 'alle'] as const).map(s => (
              <button key={s} aria-pressed={stand === s} onClick={() => setStand(s)}
                style={{ ...knop(), borderColor: stand === s ? '#f2b33d' : '#2c343c', color: stand === s ? '#f2b33d' : '#c3cad1' }}>
                {s === 'open' ? `Nog niet opgehaald${lijst ? ` · ${lijst.aantal.open}` : ''}` : s === 'opgehaald' ? `Meegegeven${lijst ? ` · ${lijst.aantal.opgehaald}` : ''}` : 'Alles'}
              </button>
            ))}
          </div>
          {!lijst ? <div style={{ color: '#8a949e', fontSize: 13 }}>{fout ? '' : 'Laden…'}</div>
            : lijst.gevonden.length === 0 ? <div style={{ color: '#8a949e', fontSize: 13 }}>{q ? `Niets gevonden voor “${q}”.` : stand === 'open' ? 'Er ligt niets dat nog opgehaald moet worden.' : 'Nog niets geregistreerd.'}</div>
            : lijst.gevonden.map(v => (
              <div key={v.id} data-voorwerp={v.nummer} style={{ display: 'flex', gap: 10, borderTop: '1px solid #232a31', paddingTop: 8 }}>
                {v.fotoIds[0]
                  ? <a href={`/api/sak/gevonden/${v.id}/fotos/${v.fotoIds[0]}`} target="_blank" rel="noreferrer"><img src={`/api/sak/gevonden/${v.id}/fotos/${v.fotoIds[0]}`} alt={`Foto van ${v.nummer}`} style={{ width: 72, height: 72, objectFit: 'cover', border: '1px solid #2c343c', display: 'block' }} /></a>
                  : <span style={{ width: 72, height: 72, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#141a20', color: '#5b646d' }}>{ms('inventory_2', 26)}</span>}
                <div style={{ flex: 1, minWidth: 0, fontSize: 13 }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
                    <span style={{ font: "600 13px 'JetBrains Mono',monospace", color: '#f2b33d' }}>{v.nummer}</span>
                    <b style={{ fontSize: 14 }}>{v.soort}</b>
                    <span style={{ color: '#8a949e' }}>{wanneer(v.tijd)}{v.vindplaats ? ` · ${v.vindplaats}` : ''}{v.door ? ` · ${v.door}` : ''}</span>
                  </div>
                  {v.omschrijving && <div style={{ color: '#c3cad1' }}>{v.omschrijving}</div>}
                  {v.opgehaald
                    ? <div style={{ color: '#4fd18b' }}>Meegegeven aan {v.opgehaald.naam}{v.opgehaald.telefoon ? ` (${v.opgehaald.telefoon})` : ''}, {wanneer(v.opgehaald.tijd)} door {v.opgehaald.door}
                        {v.opgehaald.legitimatie ? ` · legitimatie: ${v.opgehaald.legitimatie}` : ''}{v.opgehaald.bewijs ? ` · ${v.opgehaald.bewijs}` : ''}{v.opgehaald.notitie ? ` · ${v.opgehaald.notitie}` : ''}</div>
                    : mee?.id === v.id ? (
                      <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                        <input aria-label="Meegegeven aan" value={mee.naam} onChange={e => setMee({ ...mee, naam: e.target.value })} placeholder="Naam eigenaar" style={{ ...invoer, flex: 1 }} />
                        <input aria-label="Telefoon ophaler" value={mee.telefoon} onChange={e => setMee({ ...mee, telefoon: e.target.value })} placeholder="06-nummer (mag leeg)" style={{ ...invoer, flex: 1 }} />
                        <select aria-label="Legitimatie gezien" value={mee.legitimatie} onChange={e => setMee({ ...mee, legitimatie: e.target.value })} style={{ ...invoer, flex: 1 }}>
                          <option value="">Legitimatie gezien…</option>
                          {LEGITIMATIE.map(l => <option key={l} value={l}>{l}</option>)}
                        </select>
                        <input aria-label="Hoe bewezen" value={mee.bewijs} onChange={e => setMee({ ...mee, bewijs: e.target.value })} placeholder="Hoe bewezen? (ontgrendeld, wist kenmerk)" style={{ ...invoer, flex: 2 }} />
                        <input aria-label="Notitie" value={mee.notitie} onChange={e => setMee({ ...mee, notitie: e.target.value })} placeholder="Notitie" style={{ ...invoer, flex: 1 }} />
                        <button disabled={bezig || mee.naam.trim().length < 2 || !mee.legitimatie} onClick={() => doe(() => gv.opgehaald(v.id, mee), () => setMee(null))} style={knop(true, '#4fd18b')}>Meegeven</button>
                        <button onClick={() => setMee(null)} style={knop()}>Annuleren</button>
                      </div>
                    ) : <button onClick={() => setMee({ id: v.id, naam: '', notitie: '', telefoon: '', legitimatie: '', bewijs: '' })} style={{ ...knop(), marginTop: 4 }}>Opgehaald</button>}
                </div>
              </div>
            ))}
        </section>

        <section aria-label="Voorwerp registreren" style={paneel}>
          <div style={kop}>Gevonden voorwerp registreren</div>
          <select aria-label="Soort" value={nieuw.soort} onChange={e => setNieuw({ ...nieuw, soort: e.target.value })} style={invoer}>
            {(lijst?.soorten ?? ['Telefoon']).map(s => <option key={s}>{s}</option>)}
          </select>
          <input aria-label="Omschrijving" value={nieuw.omschrijving} onChange={e => setNieuw({ ...nieuw, omschrijving: e.target.value })} placeholder="Merk, kleur, hoesje, bijzonderheden" style={invoer} />
          <input aria-label="Vindplaats" value={nieuw.vindplaats} onChange={e => setNieuw({ ...nieuw, vindplaats: e.target.value })} placeholder="Waar gevonden" style={invoer} />
          <label style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'center' }}>
            {ms('add_a_photo', 17)}{nieuw.fotos.length ? `${nieuw.fotos.length} foto('s)` : 'Foto maken'}
            <input type="file" accept="image/*" capture="environment" multiple hidden
              onChange={async e => { const f = await Promise.all(Array.from(e.target.files ?? []).slice(0, 4).map(x => fotoNaarData(x, 1600, { origineel: true }))); setNieuw({ ...nieuw, fotos: [...nieuw.fotos, ...f].slice(0, 4) }); }} />
          </label>
          <button disabled={bezig || !pid || !(nieuw.omschrijving.trim() || nieuw.fotos.length)}
            onClick={() => doe(() => gv.nieuw({ id: uuid7(), project: pid!, ...nieuw }), () => setNieuw({ soort: nieuw.soort, omschrijving: '', vindplaats: '', fotos: [] }))}
            style={knop(true)}>Registreren</button>
          <div style={{ fontSize: 12, color: '#8a949e' }}>Personeel kan dit ook vanaf de telefoon. Na het verenigingsjaar gaan foto's en de naam van wie het ophaalde eraf.</div>
        </section>
      </main>
    </div>
  );
}

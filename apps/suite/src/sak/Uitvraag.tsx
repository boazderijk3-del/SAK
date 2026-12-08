// Uitvraag: de meldkamer vraagt medewerkers om een verslag van wat ze zagen,
// deden en hoe het is afgehandeld (Boaz, 08-12-2026). Een vraag zonder
// antwoord staat in goud: daar moet nog iemand iets mee (architectuur, regel 4).
import { useEffect, useState, type CSSProperties } from 'react';
import { api, ApiFout, wanneer, type Personeelslid } from './api';
import type { Uitvraag } from './incident-api';

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const sectiekop: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, borderBottom: '1px solid #232a31', paddingBottom: 6, marginBottom: 8 };
const sectietitel: CSSProperties = { font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase', flex: 1 };

export function Uitvragen({ project, uitvragen, fotoPad, vragen }: {
  project: string; uitvragen: Uitvraag[];
  /** Pad voor een foto bij een antwoord. */
  fotoPad: (u: Uitvraag, f: string) => string;
  vragen: (aan: string[], vraag: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [mensen, setMensen] = useState<Personeelslid[] | null>(null);
  const [aan, setAan] = useState<string[]>([]);
  const [vraag, setVraag] = useState('');
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);

  useEffect(() => {
    if (open && !mensen) api.personeel(project).then(setMensen).catch((e: ApiFout) => setFout(e.message));
  }, [open, mensen, project]);

  const wacht = uitvragen.filter(u => !u.antwoord).length;
  async function stuur() {
    setBezig(true);
    try { await vragen(aan, vraag.trim()); setOpen(false); setAan([]); setVraag(''); setFout(null); }
    catch (e) { setFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }

  return (
    <div>
      <div style={sectiekop}>
        <span style={sectietitel}>Verslagen</span>
        {wacht > 0 && <span style={{ font: "700 10px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase', color: '#f2b33d' }}>{wacht} wacht</span>}
        <button onClick={() => setOpen(!open)} aria-expanded={open}
          style={{ display: 'flex', alignItems: 'center', gap: 5, border: '1px solid #f2b33d', background: 'transparent', color: '#f2b33d', padding: '4px 9px', cursor: 'pointer', fontSize: 12 }}>
          {ms('rate_review', 15)}Verslag vragen
        </button>
      </div>
      {open && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 10, border: '1px solid #f2b33d', background: 'rgba(242,179,61,.05)', marginBottom: 8 }}>
          <div style={{ fontSize: 12, color: '#8a949e' }}>Wie waren erbij? Zij krijgen op hun telefoon: wat heb je gezien, wat heb je gedaan, hoe is het afgehandeld.</div>
          {!mensen ? <div style={{ fontSize: 13, color: '#8a949e' }}>{fout ?? 'Personeel laden…'}</div>
            : mensen.length === 0 ? <div style={{ fontSize: 13, color: '#8a949e' }}>Er werkt nog niemand met een rol in dit evenement.</div>
            : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {mensen.map(m => {
                  const aanuit = aan.includes(m.id);
                  return (
                    <button key={m.id} aria-pressed={aanuit} onClick={() => setAan(aanuit ? aan.filter(x => x !== m.id) : [...aan, m.id])}
                      style={{ border: `1px solid ${aanuit ? '#f2b33d' : '#2c343c'}`, background: aanuit ? 'rgba(242,179,61,.15)' : 'transparent', color: aanuit ? '#f2b33d' : '#c3cad1', padding: '4px 8px', cursor: 'pointer', fontSize: 12 }}>
                      {m.naam} <span style={{ color: '#8a949e' }}>· {m.rol}</span>
                    </button>
                  );
                })}
              </div>
            )}
          <input aria-label="Vraag (optioneel)" value={vraag} onChange={e => setVraag(e.target.value)} placeholder="Extra vraag (optioneel), bijv. Wie sloeg als eerste?"
            style={{ background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13 }} />
          {fout && mensen && <div role="alert" style={{ color: '#ff5f57', fontSize: 12 }}>{fout}</div>}
          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
            <button onClick={() => setOpen(false)} style={{ border: '1px solid #2c343c', background: 'transparent', color: '#8a949e', padding: '5px 10px', cursor: 'pointer', fontSize: 12 }}>Annuleren</button>
            <button disabled={bezig || aan.length === 0} onClick={stuur}
              style={{ border: 0, background: aan.length ? '#f2b33d' : '#5b646d', color: '#0a0c0e', padding: '5px 10px', cursor: 'pointer', fontSize: 12, fontWeight: 700 }}>
              Vraag {aan.length || ''} {aan.length === 1 ? 'persoon' : 'personen'}
            </button>
          </div>
        </div>
      )}
      {uitvragen.length === 0 ? (
        <div style={{ fontSize: 13, color: '#8a949e' }}>Nog niemand om een verslag gevraagd.</div>
      ) : uitvragen.map(u => (
        <div key={u.id} data-uitvraag={u.aan} style={{ padding: '8px 10px', borderLeft: `3px solid ${u.antwoord ? '#4fd18b' : '#f2b33d'}`, background: u.antwoord ? 'transparent' : 'rgba(242,179,61,.06)', marginBottom: 6, fontSize: 13 }}>
          <div style={{ display: 'flex', gap: 6, alignItems: 'baseline' }}>
            <b style={{ flex: 1 }}>{u.aan}</b>
            <span style={{ font: "500 11px 'JetBrains Mono',monospace", color: '#8a949e' }}>
              {u.antwoord ? `verslag ${wanneer(u.antwoord.tijd)}` : `gevraagd ${wanneer(u.tijd)} door ${u.door}`}
            </span>
          </div>
          {u.vraag && <div style={{ color: '#8a949e', fontSize: 12 }}>Vraag: {u.vraag}</div>}
          {!u.antwoord ? <div style={{ color: '#f2b33d', fontSize: 12 }}>Wacht op verslag</div> : (
            <div style={{ display: 'grid', gridTemplateColumns: '110px minmax(0,1fr)', gap: '2px 8px', marginTop: 4 }}>
              {([['Gezien', u.antwoord.gezien], ['Gedaan', u.antwoord.gedaan], ['Afgehandeld', u.antwoord.afhandeling]] as const).map(([k, v]) => (
                <div key={k} style={{ display: 'contents' }}>
                  <span style={{ color: '#8a949e', fontSize: 12 }}>{k}</span>
                  <span style={{ whiteSpace: 'pre-wrap' }}>{v || '—'}</span>
                </div>
              ))}
              {u.antwoord.fotoIds.length > 0 && (
                <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 6, marginTop: 4 }}>
                  {u.antwoord.fotoIds.map(f => (
                    <a key={f} href={fotoPad(u, f)} target="_blank" rel="noreferrer">
                      <img src={fotoPad(u, f)} alt={`Foto van ${u.aan}`} style={{ width: 64, height: 64, objectFit: 'cover', border: '1px solid #2c343c', display: 'block' }} />
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

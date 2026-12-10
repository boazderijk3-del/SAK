// "+ Melding" door de meldkamer: categorie (per opdrachtgever, uit klant.json),
// plek, optioneel tekst. "Alleen registreren" is voor wat ter plekke al is
// afgehandeld (iemand die binnen rookt): het telt mee, maar vraagt geen actie.
import { useState, type CSSProperties } from 'react';
import { api, ApiFout, type Categorie } from './api';
import { uuid7 } from './uuid7';

const ms = (n: string, s: number) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'" }}>{n}</span>;
const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '7px 8px', fontSize: 14, minWidth: 0 };

const KANALEN = [['portofoon', 'Portofoon'], ['telefoon', 'Telefoon'], ['mondeling', 'Mondeling'],
  ['eigen waarneming', 'Eigen waarneming'], ['camerabeelden', 'Camerabeelden'], ['anders', 'Anders']] as const;

export function Registreren({ project, categorieen, plekken, klaar, sluit }: {
  project: string; categorieen: Categorie[]; plekken: string[]; klaar: (id: string, open: boolean) => void; sluit: () => void;
}) {
  const [cat, setCat] = useState<string | null>(null);
  const [plek, setPlek] = useState('');
  const [tekst, setTekst] = useState('');
  // Hoe het de meldkamer bereikte (audit punt 4): portofoon, telefoon, …
  const [kanaal, setKanaal] = useState('portofoon');
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const [id] = useState(uuid7);   // één id per formulier: dubbel klikken geeft geen twee meldingen

  async function verstuur(afgehandeld: boolean) {
    if (!cat) { setFout('Kies eerst een categorie.'); return; }
    setBezig(true);
    try {
      await api.registreer({ id, project, categorie: cat, locatie: plek, tekst, afgehandeld, kanaal });
      klaar(id, !afgehandeld);
    } catch (e) { setFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }

  if (categorieen.length === 0) return (
    <div style={{ border: '1px dashed #f2b33d', padding: 10, fontSize: 13, color: '#8a949e' }}>
      Voor deze opdrachtgever zijn nog geen categorieën ingesteld (klanten/…/klant.json).{' '}
      <button onClick={sluit} style={{ border: 0, background: 'transparent', color: '#f2b33d', cursor: 'pointer', padding: 0 }}>Sluiten</button>
    </div>
  );

  return (
    <div role="group" aria-label="Nieuwe melding" style={{ border: '1px dashed #f2b33d', padding: 10, display: 'flex', flexDirection: 'column', gap: 8, background: '#0d1013' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase', flex: 1 }}>Nieuwe melding</span>
        <button onClick={sluit} aria-label="Sluiten" style={{ border: 0, background: 'transparent', color: '#8a949e', cursor: 'pointer', padding: 0 }}>{ms('close', 18)}</button>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
        {categorieen.map(c => {
          const on = cat === c.sleutel;
          return (
            <button key={c.sleutel} aria-pressed={on} onClick={() => { setCat(c.sleutel); setFout(null); }}
              style={{ display: 'flex', alignItems: 'center', gap: 5, border: `1px solid ${on ? '#f2b33d' : '#2c343c'}`, background: on ? '#f2b33d' : 'transparent', color: on ? '#0a0c0e' : '#c3cad1', padding: '5px 9px', cursor: 'pointer', fontSize: 13 }}>
              {ms(c.icoon, 16)}{c.naam}
            </button>
          );
        })}
      </div>
      <div role="group" aria-label="Binnengekomen via" style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
        <span style={{ fontSize: 12, color: '#8a949e', marginRight: 4 }}>Via:</span>
        {KANALEN.map(([k, n]) => (
          <button key={k} aria-pressed={kanaal === k} onClick={() => setKanaal(k)}
            style={{ border: `1px solid ${kanaal === k ? '#e6e9ec' : '#2c343c'}`, background: kanaal === k ? '#e6e9ec' : 'transparent', color: kanaal === k ? '#0a0c0e' : '#c3cad1', padding: '3px 8px', cursor: 'pointer', fontSize: 12 }}>
            {n}
          </button>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.4fr)', gap: 6 }}>
        <select aria-label="Plek" value={plek} onChange={e => setPlek(e.target.value)} style={invoer}>
          <option value="">Plek (mag leeg)</option>
          {plekken.map(p => <option key={p} value={p}>{p}</option>)}
        </select>
        <input aria-label="Toelichting" value={tekst} onChange={e => setTekst(e.target.value)} maxLength={2000} placeholder="Toelichting (mag leeg)" style={invoer} />
      </div>
      {fout && <div role="alert" style={{ fontSize: 13, color: '#ff5f57' }}>{fout}</div>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        <button disabled={bezig} onClick={() => verstuur(false)}
          style={{ border: 0, background: cat ? '#f2b33d' : '#5b646d', color: '#0a0c0e', padding: '8px 14px', cursor: 'pointer', font: "700 12px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase' }}>
          Melding openen
        </button>
        <button disabled={bezig} onClick={() => verstuur(true)}
          style={{ border: `1px solid ${cat ? '#4fd18b' : '#2c343c'}`, background: 'transparent', color: cat ? '#4fd18b' : '#5b646d', padding: '7px 12px', cursor: 'pointer', font: "700 12px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase' }}>
          Alleen registreren · al afgehandeld
        </button>
      </div>
    </div>
  );
}

// SAK Mobiel: verslag bij een opdracht, "niets aan de hand", en de lijst van
// gevonden voorwerpen met meegeven (Boaz, 09-12-2026). Geen ontwerp in het
// pakket: dezelfde onderdelen als MobielExtra (kaarten, knopmaten, kopjes).
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { ApiFout, datumTijd } from './api';
import { ROLNAAM, ROLLEN, type Rol } from './incident-api';
import { FotoKnop, type Verstuur } from './MobielExtra';
import type { MijnStand } from './mobiel-api';
import { uuid7 } from './uuid7';

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const kop: CSSProperties = { font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.14em', textTransform: 'uppercase', color: '#8a949e' };
const veld: CSSProperties = { width: '100%', minWidth: 0, minHeight: 48, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: 10, fontSize: 16, fontFamily: 'inherit' };
const hoofdknop = (aan: boolean, kleur = '#f2b33d'): CSSProperties => ({ flex: 1, minHeight: 52, border: 0, background: aan ? kleur : '#5b646d', color: '#0a0c0e', cursor: 'pointer', font: "700 14px 'Barlow Condensed',sans-serif", letterSpacing: '.06em', textTransform: 'uppercase' });
const losknop: CSSProperties = { minHeight: 48, padding: '0 14px', border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', cursor: 'pointer', fontSize: 14 };
const GOUD = '#f2b33d', GROEN = '#4fd18b', ROOD = '#ff5f57';
const keuze = (aan: boolean): CSSProperties => ({ minHeight: 44, padding: '0 12px', border: `2px solid ${aan ? GOUD : '#2c343c'}`, background: aan ? GOUD : 'transparent', color: aan ? '#0a0c0e' : '#e6e9ec', cursor: 'pointer', fontSize: 14 });

async function post<T>(pad: string, body: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(pad, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw new ApiFout(0, 'Geen verbinding. Foto\'s gaan alleen mee met bereik; probeer het zo opnieuw.'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiFout(r.status, d?.detail?.fout ?? 'Dat lukte niet.');
  return d as T;
}

type Persoon = { rol: Rol; naam: string; omschrijving: string };
export type Afloop = { sleutel: string; naam: string; afsluitbaar: boolean };

// De vaste keuzes voor "hoe liep het af" komen van de server (afloop.py). Op
// het toestel bewaard, zodat ze er ook zonder bereik zijn.
const AFLOOP_SLEUTEL = 'sak.afloop';
function bewaardeAfloop(): Afloop[] {
  try { return JSON.parse(localStorage.getItem(AFLOOP_SLEUTEL) ?? '[]'); } catch { return []; }
}
function useAfloop(): Afloop[] {
  const [lijst, setLijst] = useState<Afloop[]>(bewaardeAfloop);
  useEffect(() => {
    fetch('/api/mobiel/afloop', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null).then(d => {
      if (d?.afloop) { setLijst(d.afloop); localStorage.setItem(AFLOOP_SLEUTEL, JSON.stringify(d.afloop)); }
    }).catch(() => { /* geen bereik: de bewaarde lijst */ });
  }, []);
  return lijst;
}

/** Onder de statusknoppen van een eigen opdracht: één druk voor "niets aan de
 *  hand", of een verslag met personen, vervolg en foto's. */
export function OpdrachtActies({ id, titel, verstuur, klaar }: {
  id: string; titel: string; verstuur: Verstuur; klaar: (s: MijnStand | null, wacht: boolean, afgerond?: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [tekst, setTekst] = useState('');
  const [personen, setPersonen] = useState<Persoon[]>([]);
  const [vervolg, setVervolg] = useState(false);
  const [vervolgTekst, setVervolgTekst] = useState('');
  const [fotos, setFotos] = useState<string[]>([]);
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const [gemeld, setGemeld] = useState<string | null>(null);
  const [afloop, setAfloop] = useState<string | null>(null);
  const keuzes = useAfloop();
  const gekozen = keuzes.find(k => k.sleutel === afloop);

  async function niets() {
    setBezig(true);
    try {
      const u = await verstuur<MijnStand>(`/api/mobiel/opdrachten/${id}/niets`, { id: uuid7() }, `${titel}: niets aan de hand`);
      klaar(u.klaar ? u.data : null, !u.klaar, true); setFout(null);
    } catch (e) { setFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }

  async function verstuurVerslag(e: React.FormEvent) {
    e.preventDefault();
    // Welke knop: "Versturen en afronden" of alleen "Verslag versturen".
    const afronden = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('data-afronden') === 'ja';
    setBezig(true);
    const body = { id: uuid7(), tekst, personen, vervolg, vervolgTekst, fotos, afloop, afronden };
    const dicht = afronden && !!gekozen?.afsluitbaar && !vervolg;
    const zin = afronden ? (dicht ? 'Afgerond. De melding is klaar, de meldkamer hoeft niets meer te doen.' : 'Afgerond. De meldkamer kijkt er nog naar.') : 'Verslag verstuurd.';
    try {
      if (fotos.length) {
        // Foto's passen niet in de wachtrij op het toestel: alleen met bereik.
        klaar(await post<MijnStand>(`/api/mobiel/opdrachten/${id}/verslag`, body), false, afronden);
        setGemeld(zin);
      } else {
        const u = await verstuur<MijnStand>(`/api/mobiel/opdrachten/${id}/verslag`, body, `${titel}: verslag${afronden ? ' en afronden' : ''}`);
        klaar(u.klaar ? u.data : null, !u.klaar, afronden);
        setGemeld(u.klaar ? zin : 'Verslag wacht op verbinding en gaat vanzelf.');
      }
      setOpen(false); setTekst(''); setPersonen([]); setVervolg(false); setVervolgTekst(''); setFotos([]); setAfloop(null); setFout(null);
    } catch (x) { setFout((x as ApiFout).message); }
    finally { setBezig(false); }
  }

  const leeg = !tekst.trim() && !personen.length && !fotos.length && !vervolg;
  if (!open) return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {gemeld && <div role="status" style={{ fontSize: 14, color: gemeld.includes('wacht') ? GOUD : GROEN }}>{gemeld}</div>}
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 14 }}>{fout}</div>}
      <div style={{ display: 'flex', gap: 6 }}>
        <button disabled={bezig} onClick={niets} style={{ ...losknop, flex: 1, minHeight: 52, borderColor: GROEN, color: GROEN, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          {ms('done_all', 20)}Niets aan de hand, vervolg
        </button>
        <button disabled={bezig} onClick={() => { setGemeld(null); setOpen(true); }} style={{ ...losknop, flex: 1, minHeight: 52, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          {ms('edit_note', 20)}Verslag
        </button>
      </div>
    </div>
  );
  return (
    <form aria-label={`Verslag ${titel}`} onSubmit={verstuurVerslag} style={{ borderTop: '1px solid #2c343c', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={kop}>Verslag</div>
      <textarea aria-label="Wat is er gebeurd" value={tekst} onChange={e => setTekst(e.target.value)} maxLength={4000} rows={4}
        placeholder="Wat is er gebeurd? Wat heb je gedaan?" style={{ ...veld, resize: 'vertical' }} />
      <div style={kop}>Personen</div>
      {personen.map((p, i) => (
        <div key={i} role="group" aria-label={`Persoon ${i + 1}`} style={{ border: '1px solid #2c343c', padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {ROLLEN.map(r => <button type="button" key={r} aria-pressed={p.rol === r} onClick={() => setPersonen(personen.map((q, j) => j === i ? { ...q, rol: r } : q))} style={keuze(p.rol === r)}>{ROLNAAM[r]}</button>)}
          </div>
          <input aria-label={`Naam persoon ${i + 1}`} value={p.naam} maxLength={100} placeholder="Naam (als je die weet)"
            onChange={e => setPersonen(personen.map((q, j) => j === i ? { ...q, naam: e.target.value } : q))} style={veld} />
          <input aria-label={`Omschrijving persoon ${i + 1}`} value={p.omschrijving} maxLength={500} placeholder="Signalement, letsel…"
            onChange={e => setPersonen(personen.map((q, j) => j === i ? { ...q, omschrijving: e.target.value } : q))} style={veld} />
          <button type="button" onClick={() => setPersonen(personen.filter((_, j) => j !== i))} style={{ ...losknop, alignSelf: 'flex-start' }}>Weghalen</button>
        </div>
      ))}
      <button type="button" onClick={() => setPersonen([...personen, { rol: 'slachtoffer', naam: '', omschrijving: '' }])}
        style={{ ...losknop, display: 'flex', alignItems: 'center', gap: 6, alignSelf: 'flex-start' }}>{ms('person_add', 20)}Persoon toevoegen</button>
      <FotoKnop fotos={fotos} setFotos={setFotos} setFout={setFout} max={6} tekst="Foto (letsel, situatie)" />
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, minHeight: 44 }}>
        <input type="checkbox" checked={vervolg} onChange={e => setVervolg(e.target.checked)} style={{ width: 22, height: 22 }} />
        Er moet nog iets gebeuren
      </label>
      {vervolg && <input aria-label="Wat moet er nog gebeuren" value={vervolgTekst} maxLength={1000} placeholder="Wat moet er nog gebeuren?"
        onChange={e => setVervolgTekst(e.target.value)} style={{ ...veld, borderColor: GOUD }} />}
      {keuzes.length > 0 && <>
        <div style={kop}>Hoe liep het af?</div>
        <div role="group" aria-label="Hoe liep het af" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {keuzes.map(k => <button type="button" key={k.sleutel} aria-pressed={afloop === k.sleutel}
            onClick={() => setAfloop(afloop === k.sleutel ? null : k.sleutel)} style={{ ...keuze(afloop === k.sleutel), textAlign: 'left' }}>{k.naam}</button>)}
        </div>
        {gekozen && <div style={{ fontSize: 13, color: '#8a949e' }}>
          {gekozen.afsluitbaar && !vervolg ? 'Afronden sluit de melding: de meldkamer hoeft niets meer te doen.' : 'Afronden sluit jouw taak; de melding blijft open voor de meldkamer.'}
        </div>}
      </>}
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 14 }}>{fout}</div>}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button type="submit" data-afronden="ja" disabled={bezig || leeg || !afloop || (vervolg && !vervolgTekst.trim())}
          style={hoofdknop(!leeg && !!afloop, GROEN)}>Versturen en afronden</button>
        <button type="submit" disabled={bezig || leeg || (vervolg && !vervolgTekst.trim())} style={{ ...losknop, flex: 1, minHeight: 52 }}>Alleen verslag</button>
        <button type="button" onClick={() => setOpen(false)} style={losknop}>Annuleer</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- gevonden voorwerpen: lijst

type Voorwerp = {
  id: string; nummer: string; tijd: string; soort: string; omschrijving: string; vindplaats: string; fotoIds: string[];
  door: string | null; opgehaald: { tijd: string; door: string; naam: string; legitimatie?: string; bewijs?: string; notitie?: string } | null;
};

export function GevondenLijst() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [stand, setStand] = useState<'open' | 'opgehaald'>('open');
  const [lijst, setLijst] = useState<Voorwerp[] | null>(null);
  const [leg, setLeg] = useState<string[]>([]);
  const [fout, setFout] = useState<string | null>(null);
  const [mee, setMee] = useState<{ id: string; naam: string; telefoon: string; legitimatie: string; bewijs: string; notitie: string } | null>(null);
  const [bezig, setBezig] = useState(false);

  const laad = useCallback(() => {
    fetch(`/api/mobiel/gevonden?stand=${stand}&q=${encodeURIComponent(q)}`, { credentials: 'same-origin' })
      .then(async r => { if (!r.ok) throw new Error(); const d = await r.json(); setLijst(d.voorwerpen); setLeg(d.legitimatie); setFout(null); })
      .catch(() => setFout('De lijst kon niet worden opgehaald. Geen bereik?'));
  }, [stand, q]);
  useEffect(() => { if (open) { const t = setTimeout(laad, 250); return () => clearTimeout(t); } }, [open, laad]);

  if (!open) return (
    <button onClick={() => setOpen(true)} style={{ ...losknop, display: 'flex', alignItems: 'center', gap: 8, minHeight: 52 }}>
      {ms('manage_search', 22)}Gevonden voorwerpen bekijken
    </button>
  );
  return (
    <section aria-label="Gevonden voorwerpen" style={{ border: '1px solid #2c343c', padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center' }}>
        <span style={{ ...kop, flex: 1 }}>Gevonden voorwerpen</span>
        <button onClick={() => setOpen(false)} aria-label="Sluiten" style={{ ...losknop, minHeight: 36 }}>{ms('close', 18)}</button>
      </div>
      <input aria-label="Zoek gevonden voorwerp" value={q} onChange={e => setQ(e.target.value)} placeholder="Zoek: telefoon, zwart, G-0012…" style={veld} />
      <div style={{ display: 'flex', gap: 6 }}>
        <button aria-pressed={stand === 'open'} onClick={() => setStand('open')} style={keuze(stand === 'open')}>Nog hier</button>
        <button aria-pressed={stand === 'opgehaald'} onClick={() => setStand('opgehaald')} style={keuze(stand === 'opgehaald')}>Meegegeven</button>
      </div>
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 14 }}>{fout}</div>}
      {lijst === null && !fout && <div style={{ color: '#8a949e', fontSize: 14 }}>Laden…</div>}
      {lijst !== null && lijst.length === 0 && (
        <div style={{ padding: 14, border: '1px dashed #2c343c', color: '#8a949e', fontSize: 14, textAlign: 'center' }}>
          {q.trim() ? 'Niets gevonden met deze zoekterm.' : stand === 'open' ? 'Er ligt nu niets in het register.' : 'Nog niets meegegeven.'}
        </div>
      )}
      {lijst?.map(v => (
        <div key={v.id} data-voorwerp={v.nummer} style={{ borderTop: '1px solid #232a31', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            {v.fotoIds[0] && <img src={`/api/mobiel/gevonden/${v.id}/fotos/${v.fotoIds[0]}`} alt={`Foto ${v.nummer}`} style={{ width: 64, height: 64, objectFit: 'cover', border: '1px solid #2c343c' }} />}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
              <span style={{ font: "600 12px 'JetBrains Mono',monospace", color: '#8a949e' }}>{v.nummer} · {datumTijd(v.tijd)}</span>
              <span style={{ fontSize: 16, fontWeight: 700 }}>{v.soort}</span>
              <span style={{ fontSize: 14, color: '#c3cad1' }}>{v.omschrijving}{v.vindplaats ? ` · ${v.vindplaats}` : ''}</span>
            </div>
          </div>
          {v.opgehaald
            ? <div style={{ fontSize: 14, color: GROEN }}>Meegegeven aan {v.opgehaald.naam}{v.opgehaald.legitimatie ? ` (${v.opgehaald.legitimatie})` : ''}, {datumTijd(v.opgehaald.tijd)} door {v.opgehaald.door}</div>
            : mee?.id !== v.id && <button onClick={() => setMee({ id: v.id, naam: '', telefoon: '', legitimatie: '', bewijs: '', notitie: '' })} style={{ ...losknop, alignSelf: 'flex-start' }}>Meegeven</button>}
          {mee?.id === v.id && (
            <form aria-label={`Meegeven ${v.nummer}`} onSubmit={async e => {
              e.preventDefault(); setBezig(true);
              try { await post(`/api/mobiel/gevonden/${v.id}/opgehaald`, mee); setMee(null); laad(); }
              catch (x) { setFout((x as ApiFout).message); }
              finally { setBezig(false); }
            }} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <input aria-label="Meegegeven aan" value={mee.naam} maxLength={100} placeholder="Aan wie (voor- en achternaam)" onChange={e => setMee({ ...mee, naam: e.target.value })} style={veld} />
              <input aria-label="Telefoon ophaler" value={mee.telefoon} maxLength={30} inputMode="tel" placeholder="06-nummer (mag leeg)" onChange={e => setMee({ ...mee, telefoon: e.target.value })} style={veld} />
              <div style={kop}>Legitimatie gezien</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {leg.map(l => <button type="button" key={l} aria-pressed={mee.legitimatie === l} onClick={() => setMee({ ...mee, legitimatie: l })} style={keuze(mee.legitimatie === l)}>{l}</button>)}
              </div>
              <input aria-label="Hoe bewezen" value={mee.bewijs} maxLength={300} placeholder="Hoe bewezen dat het van hem/haar is? (ontgrendeld, wist kenmerk…)" onChange={e => setMee({ ...mee, bewijs: e.target.value })} style={veld} />
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="submit" disabled={bezig || mee.naam.trim().length < 2 || !mee.legitimatie} style={hoofdknop(mee.naam.trim().length >= 2 && !!mee.legitimatie, GROEN)}>Meegegeven</button>
                <button type="button" onClick={() => setMee(null)} style={losknop}>Annuleer</button>
              </div>
            </form>
          )}
        </div>
      ))}
    </section>
  );
}

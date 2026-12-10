// SAK Mobiel: verslag bij een opdracht, "niets aan de hand", en de lijst van
// gevonden voorwerpen met meegeven (Boaz, 09-12-2026). Geen ontwerp in het
// pakket: dezelfde onderdelen als MobielExtra (kaarten, knopmaten, kopjes).
import { KOP } from './stijl';
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { ApiFout, datumTijd } from './api';
import { ROLNAAM, ROLLEN, type Rol } from './incident-api';
import { FotoKnop, type Verstuur } from './MobielExtra';
import type { MijnStand } from './mobiel-api';
import { uuid7 } from './uuid7';

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const kop: CSSProperties = { ...KOP };
const veld: CSSProperties = { width: '100%', minWidth: 0, minHeight: 48, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: 10, fontSize: 16, fontFamily: 'inherit' };
const hoofdknop = (aan: boolean, kleur = '#f2b33d'): CSSProperties => ({ flex: 1, minHeight: 52, border: 0, background: aan ? kleur : '#5b646d', color: '#0a0c0e', cursor: 'pointer', font: "700 15px Barlow, sans-serif" });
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

/** Afronden van een eigen opdracht (stroomlijnen, Boaz 10-12-2026): één blad met
 *  een optioneel verslag erboven en de afloop als grote knoppen. Eén tik op de
 *  afloop verstuurt alles en rondt af. "Niets aan de hand" is één van die knoppen,
 *  niet meer een aparte knop naast Afgerond en Verslag. */
export function OpdrachtActies({ id, titel, verstuur, klaar, open, sluit }: {
  id: string; titel: string; verstuur: Verstuur; klaar: (s: MijnStand | null, wacht: boolean, afgerond?: boolean) => void;
  open: boolean; sluit: () => void;
}) {
  const [tekst, setTekst] = useState('');
  const [personen, setPersonen] = useState<Persoon[]>([]);
  const [vervolg, setVervolg] = useState(false);
  const [vervolgTekst, setVervolgTekst] = useState('');
  const [fotos, setFotos] = useState<string[]>([]);
  const [meer, setMeer] = useState(false);
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const [gemeld, setGemeld] = useState<string | null>(null);
  const keuzes = useAfloop();

  const leeg = !tekst.trim() && !personen.length && !fotos.length && !vervolg;
  const wis = () => { setTekst(''); setPersonen([]); setVervolg(false); setVervolgTekst(''); setFotos([]); setMeer(false); setFout(null); };

  async function niets() {
    setBezig(true);
    try {
      const u = await verstuur<MijnStand>(`/api/mobiel/opdrachten/${id}/niets`, { id: uuid7() }, `${titel}: niets aan de hand`);
      klaar(u.klaar ? u.data : null, !u.klaar, true); wis(); sluit();
    } catch (e) { setFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }

  /** afloop null: alleen een verslag, de opdracht loopt door. */
  async function stuur(afloop: Afloop | null) {
    if (afloop?.sleutel === 'niets' && leeg) return niets();
    if (vervolg && !vervolgTekst.trim()) { setFout('Schrijf op wat er nog moet gebeuren.'); return; }
    if (!afloop && leeg) { setFout('Schrijf eerst op wat er gebeurde.'); return; }
    const afronden = afloop !== null;
    setBezig(true);
    const body = { id: uuid7(), tekst, personen, vervolg, vervolgTekst, fotos, afloop: afloop?.sleutel ?? null, afronden };
    const dicht = afronden && !!afloop?.afsluitbaar && !vervolg;
    const zin = afronden ? (dicht ? 'Afgerond. De melding is klaar, de meldkamer hoeft niets meer te doen.' : 'Afgerond. De meldkamer kijkt er nog naar.') : 'Verslag verstuurd.';
    try {
      if (fotos.length) {
        // Foto's passen niet in de wachtrij op het toestel: alleen met bereik.
        klaar(await post<MijnStand>(`/api/mobiel/opdrachten/${id}/verslag`, body), false, afronden);
        setGemeld(zin);
      } else {
        const u = await verstuur<MijnStand>(`/api/mobiel/opdrachten/${id}/verslag`, body, `${titel}: ${afronden ? 'afgerond' : 'verslag'}`);
        klaar(u.klaar ? u.data : null, !u.klaar, afronden);
        setGemeld(u.klaar ? zin : 'Wacht op verbinding en gaat vanzelf.');
      }
      wis(); sluit();
    } catch (x) { setFout((x as ApiFout).message); }
    finally { setBezig(false); }
  }

  if (!open) return (gemeld || fout) ? (
    <div role={fout ? 'alert' : 'status'} style={{ fontSize: 14, color: fout ? ROOD : gemeld?.includes('Wacht') ? GOUD : GROEN }}>{fout ?? gemeld}</div>
  ) : null;
  return (
    <section aria-label={`Afronden ${titel}`} style={{ background: '#181d22', padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }} className="sak-kaart">
      <textarea aria-label="Wat is er gebeurd" value={tekst} onChange={e => setTekst(e.target.value)} maxLength={4000} rows={2}
        placeholder="Wat is er gebeurd? Mag leeg." style={{ ...veld, resize: 'vertical' }} />
      {!meer ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px' }}>
          {[['person_add', 'Persoon'], ['add_a_photo', 'Foto'], ['flag', 'Er moet nog iets gebeuren']].map(([i, t]) => (
            <button key={t} type="button" onClick={() => { setMeer(true); if (t === 'Persoon') setPersonen([{ rol: 'slachtoffer', naam: '', omschrijving: '' }]); if (t.startsWith('Er moet')) setVervolg(true); }}
              style={{ minHeight: 40, border: 0, background: 'transparent', color: GOUD, padding: 0, cursor: 'pointer', fontSize: 15, display: 'flex', alignItems: 'center', gap: 4 }}>
              {ms(i, 18)}{t}
            </button>
          ))}
        </div>
      ) : <>
        {personen.map((p, i) => (
          <div key={i} role="group" aria-label={`Persoon ${i + 1}`} className="sak-kaart" style={{ border: '1px solid #2c343c', padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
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
      </>}
      <div style={{ fontSize: 14, fontWeight: 600, color: '#c3cad1', marginTop: 2 }}>Hoe liep het af? Eén tik rondt af.</div>
      {keuzes.length === 0 && <div style={{ fontSize: 14, color: GOUD }}>De keuzes zijn nog niet geladen. Zonder bereik: rond af via de portofoon.</div>}
      <div role="group" aria-label="Hoe liep het af" style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 6 }}>
        {keuzes.map(k => (
          <button type="button" key={k.sleutel} disabled={bezig} onClick={() => stuur(k)} data-afloop={k.sleutel}
            title={k.afsluitbaar && !vervolg ? 'Sluit ook de melding' : 'De meldkamer kijkt er nog naar'}
            style={{ minHeight: 56, border: `1px solid ${k.afsluitbaar && !vervolg ? GROEN : '#2c343c'}`, background: '#12161a', color: '#e6e9ec', cursor: 'pointer', fontSize: 15, textAlign: 'left', padding: '8px 12px', lineHeight: 1.25 }}>
            {k.naam}
          </button>
        ))}
      </div>
      <div style={{ fontSize: 13, color: '#8a949e' }}>Groen omrand sluit ook de melding. De rest gaat terug naar de meldkamer.</div>
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 14 }}>{fout}</div>}
      <div style={{ display: 'flex', gap: 6 }}>
        <button type="button" disabled={bezig || leeg} onClick={() => stuur(null)} style={{ ...losknop, flex: 1 }}>Alleen verslag, nog niet klaar</button>
        <button type="button" onClick={() => { setFout(null); sluit(); }} style={losknop}>Annuleer</button>
      </div>
    </section>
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

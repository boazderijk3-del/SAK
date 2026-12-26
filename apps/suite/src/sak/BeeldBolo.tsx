// BOLO op live beeld (Boaz 26-12-2026; beeld_bolo.py): een signalement uitzetten, waarna AI op de live
// camera's meekijkt. Geen gezichtsherkenning: de AI kijkt naar kleding en kenmerken. Een treffer is goud
// (regel 4) tot een mens "Klopt" of "Klopt niet" zegt; daarna wordt hij gevolgd over de camera's, zodat
// collega's het kunnen nagaan. Kan de AI niet meekijken, dan staat de reden er in rood (regel 2).
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { ApiFout } from './api';
import { beeld, type Bolo, type BoloReden, type BoloSchatting, type BoloStand, type BoloTreffer, type BoloVraag, type Bron } from './beeld-api';
import { KOP } from './stijl';

const GOUD = '#f2b33d', ROOD = '#ff5f57', GROEN = '#4fd18b', GRIJS = '#8a949e';
const paneel: CSSProperties = { border: '1px solid #232a31', background: '#0d1013', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };
const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, minWidth: 0, width: '100%', fontFamily: 'inherit', boxSizing: 'border-box' };
const knop = (sterk = false, kleur = GOUD): CSSProperties => ({
  background: sterk ? kleur : 'transparent', color: sterk ? '#0a0c0e' : '#e6e9ec', border: `1px solid ${sterk ? kleur : '#2c343c'}`,
  padding: '5px 10px', fontSize: 13, cursor: 'pointer', fontFamily: 'inherit', fontWeight: sterk ? 700 : 400,
});
const ms = (n: string, size = 16, extra: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: size, lineHeight: 1, fontFeatureSettings: "'liga'", ...extra }}>{n}</span>;
const tijd = (iso: string) => new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const uur = (iso: string) => tijd(iso).slice(0, 5);
const dollar = (x: number) => `$${x.toFixed(x < 1 ? 3 : 2).replace('.', ',')}`;
export const REDENNAAM: Record<BoloReden, string> = { agressor: 'Agressor opsporen', vermissing: 'Vermissing', incident: 'Incident' };
const DUUR = [[30, '30 minuten'], [60, '1 uur'], [120, '2 uur'], [240, '4 uur'], [480, '8 uur']] as const;

/** Waar hij gezien is, oudste eerst, zonder wat een mens afwees. */
export const spoor = (b: Bolo) => b.treffers.filter(t => t.oordeel !== 'klopt niet').slice().reverse();

/** Per camera de laatste keer dat iemand van een lopende BOLO mogelijk gezien is (laatste 5 minuten). */
export function laatstGezien(lijst: Bolo[] | null): Map<string, { tijd: string; vraag: string }> {
  const m = new Map<string, { tijd: string; vraag: string }>();
  const grens = Date.now() - 5 * 60_000;
  for (const b of lijst ?? []) {
    if (b.stand !== 'loopt') continue;
    for (const t of spoor(b)) {
      const laatst = t.gezienTot ?? t.tijd;
      if (new Date(laatst).getTime() < grens) continue;
      const nu = m.get(t.bronId);
      if (!nu || nu.tijd < laatst) m.set(t.bronId, { tijd: laatst, vraag: b.vraag });
    }
  }
  return m;
}

function useBolo(pid: string, snel: boolean) {
  const [stand, setStand] = useState<BoloStand | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const laad = useCallback(() => beeld.bolo(pid).then(x => { setStand(x); setFout(null); })
    .catch((e: ApiFout) => setFout(e.message)), [pid]);
  const loopt = !!stand?.bolo.some(b => b.stand === 'loopt');
  useEffect(() => {
    laad();
    const t = setInterval(() => { if (document.visibilityState === 'visible') laad(); }, loopt || snel ? 3000 : 10000);
    return () => clearInterval(t);
  }, [laad, loopt, snel]);
  return { stand, fout, laad };
}

// ------------------------------------------------------------------ op de pagina Beeld

/** `volg`: zet de camera groot in beeld. `opStand`: Beeld markeert de tegels waar iemand gezien is. */
export function BoloPaneel({ pid, bronnen, bediening, volg, opStand }: {
  pid: string; bronnen: Bron[]; bediening: string; volg: (bronId: string) => void; opStand?: (b: Bolo[] | null) => void;
}) {
  const { stand, fout, laad } = useBolo(pid, false);
  const [nieuw, setNieuw] = useState(false);
  useEffect(() => { opStand?.(stand?.bolo ?? null); }, [stand, opStand]);
  // Volg vanzelf: bij een nieuwe mogelijke treffer gaat die camera groot (uit te zetten).
  const [vanzelf, setVanzelf] = useState(true);
  const gezien = useRef<string | null>(null);
  useEffect(() => {
    const laatste = stand?.bolo.filter(b => b.stand === 'loopt').flatMap(spoor).sort((a, b) => b.tijd.localeCompare(a.tijd))[0];
    if (!laatste) return;
    if (gezien.current !== null && gezien.current !== laatste.id && vanzelf) volg(laatste.bronId);
    gezien.current = laatste.id;
  }, [stand, vanzelf, volg]);

  const ai = stand?.ai;
  const loopt = stand?.bolo.filter(b => b.stand === 'loopt') ?? [];
  const klaar = stand?.bolo.filter(b => b.stand !== 'loopt') ?? [];
  return (
    <section aria-label="BOLO op live beeld" data-bolo-paneel style={paneel}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{ ...KOP, flex: 1 }}>BOLO op live beeld</div>
        {ai?.aan && ai.ingesteld && ai.opslag && !nieuw && <button data-bolo-nieuw onClick={() => setNieuw(true)} style={knop(true)}>BOLO uitzetten</button>}
      </div>
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 12 }}>BOLO's niet op te halen: {fout}</div>}
      {!stand && !fout && <div style={{ color: GRIJS, fontSize: 12 }}>Laden…</div>}
      {ai && !ai.aan && <div data-bolo-uit style={{ color: GRIJS, fontSize: 13 }}>AI in beeld staat uit voor dit evenement. De beheerder zet het aan in <Link to={bediening} style={{ color: GOUD }}>Bediening</Link>.</div>}
      {ai?.aan && !ai.ingesteld && <div role="alert" style={{ color: GOUD, fontSize: 12 }}>Het taalmodel is niet ingesteld op Systeem: {ai.waarom}</div>}
      {ai?.aan && !ai.opslag && <div role="alert" style={{ color: GOUD, fontSize: 12 }}>Er is geen objectopslag gekoppeld: de live beelden kunnen nergens heen.</div>}
      {nieuw && stand && <Nieuw pid={pid} stand={stand} bronnen={bronnen.filter(b => b.ai)} klaar={() => { setNieuw(false); laad(); }} annuleer={() => setNieuw(false)} />}
      {stand && !loopt.length && !nieuw && ai?.aan && (
        <div data-bolo-leeg style={{ color: GRIJS, fontSize: 13 }}>Er loopt geen BOLO. Met een BOLO kijkt de AI op de live camera's mee naar een signalement: kleding en kenmerken, geen gezichten.</div>
      )}
      {loopt.length > 0 && (
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12, color: GRIJS }}>
          <input type="checkbox" checked={vanzelf} onChange={e => setVanzelf(e.target.checked)} />
          Volg vanzelf: bij een nieuwe mogelijke treffer gaat die camera groot in beeld
        </label>
      )}
      {loopt.map(b => <BoloKaart key={b.id} b={b} pid={pid} volg={volg} klaar={laad} />)}
      {klaar.length > 0 && (
        <details style={{ fontSize: 13 }}>
          <summary style={{ cursor: 'pointer', color: GRIJS }}>Afgelopen · {klaar.length}</summary>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 6 }}>
            {klaar.map(b => <BoloKaart key={b.id} b={b} pid={pid} volg={volg} klaar={laad} />)}
          </div>
        </details>
      )}
    </section>
  );
}

function Nieuw({ pid, stand, bronnen, klaar, annuleer }: { pid: string; stand: BoloStand; bronnen: Bron[]; klaar: () => void; annuleer: () => void }) {
  const [vraag, setVraag] = useState(''), [reden, setReden] = useState<BoloReden>('agressor'), [minuten, setMinuten] = useState(120);
  const [alle, setAlle] = useState(true), [gekozen, setGekozen] = useState<Set<string>>(new Set());
  const [bij, setBij] = useState<string>(stand.meldingen[0] ? `m:${stand.meldingen[0].id}` : stand.soorten[0] ? `s:${stand.soorten[0].sleutel}` : '');
  const [schatting, setSchatting] = useState<BoloSchatting | null>(null);
  const [fout, setFout] = useState<string | null>(null), [bezig, setBezig] = useState(false);
  const body = useMemo<BoloVraag>(() => ({
    vraag: vraag.trim(), reden, minuten, bronIds: alle ? null : [...gekozen],
    meldingId: bij.startsWith('m:') ? bij.slice(2) : null, soort: bij.startsWith('s:') ? bij.slice(2) : null,
  }), [vraag, reden, minuten, alle, gekozen, bij]);
  const klopt = body.vraag.length >= 3 && (alle || gekozen.size > 0) && !!bij;
  useEffect(() => {
    if (!klopt) { setSchatting(null); return; }
    const t = setTimeout(() => beeld.boloSchatting(pid, body).then(x => { setSchatting(x); setFout(null); })
      .catch((e: ApiFout) => { setSchatting(null); setFout(e.message); }), 400);
    return () => clearTimeout(t);
  }, [pid, body, klopt]);
  return (
    <div data-bolo-formulier style={{ display: 'flex', flexDirection: 'column', gap: 8, border: `1px solid ${GOUD}`, padding: 10 }}>
      <textarea aria-label="Signalement" value={vraag} onChange={e => setVraag(e.target.value)} rows={3} maxLength={600}
        placeholder="Signalement: kleding, kleur, tas, haar, postuur. Bijv. man, zwarte pet, groen trainingsjack, witte sneakers" style={invoer} />
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 6 }}>
        <select aria-label="Reden" value={reden} onChange={e => setReden(e.target.value as BoloReden)} style={invoer}>
          {(Object.keys(REDENNAAM) as BoloReden[]).map(r => <option key={r} value={r}>{REDENNAAM[r]}</option>)}
        </select>
        <select aria-label="Looptijd" value={minuten} onChange={e => setMinuten(Number(e.target.value))} style={invoer}>
          {DUUR.map(([m, n]) => <option key={m} value={m}>{n}</option>)}
        </select>
      </div>
      <select aria-label="Treffers horen bij" value={bij} onChange={e => setBij(e.target.value)} style={invoer}>
        {stand.meldingen.length > 0 && <optgroup label="Bij een open melding">
          {stand.meldingen.map(m => <option key={m.id} value={`m:${m.id}`}>#{m.nummer} {m.tekst}</option>)}
        </optgroup>}
        <optgroup label="Of: een nieuwe melding bij de eerste Klopt">
          {stand.soorten.map(s => <option key={s.sleutel} value={`s:${s.sleutel}`}>Nieuwe melding: {s.naam}</option>)}
        </optgroup>
      </select>
      <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
        <input type="checkbox" checked={alle} onChange={e => setAlle(e.target.checked)} />
        Alle camera's die meedoen met AI ({bronnen.length})
      </label>
      {!alle && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 4, maxHeight: 160, overflowY: 'auto' }}>
          {bronnen.map(b => (
            <label key={b.id} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12, minWidth: 0 }}>
              <input type="checkbox" checked={gekozen.has(b.id)} onChange={e => setGekozen(s => { const n = new Set(s); if (e.target.checked) n.add(b.id); else n.delete(b.id); return n; })} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.naam}{b.live ? '' : ' (geen beeld)'}</span>
            </label>
          ))}
        </div>
      )}
      <div style={{ fontSize: 12, color: GRIJS }}>
        De AI kijkt elke {stand.interval} s naar één beeld per camera met beeld, na een mogelijke treffer elke 2 s. Geen gezichtsherkenning, geen huidskleur. Op zwart-wit beeld (infrarood) ziet de AI geen kleuren: noem ook soort kleding, pet, tas en postuur. Een mens beoordeelt elke treffer.
      </div>
      {schatting && (
        <div data-bolo-schatting style={{ fontSize: 12, color: schatting.minutenTotPlafond !== null ? GOUD : GRIJS }}>
          Hooguit ongeveer {dollar(schatting.schatting)} ({schatting.camera_s} {schatting.camera_s === 1 ? 'camera' : "camera's"}, {schatting.model}); deze maand nog {dollar(schatting.maandOver)} over.
          {schatting.minutenTotPlafond !== null && ` Bij het plafond stopt de BOLO vanzelf, na ongeveer ${schatting.minutenTotPlafond} minuten.`}
        </div>
      )}
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 12 }}>{fout}</div>}
      <div style={{ display: 'flex', gap: 6 }}>
        <button disabled={!klopt || bezig} style={knop(true)} onClick={() => {
          setBezig(true);
          beeld.boloStart(pid, body).then(klaar).catch((e: ApiFout) => setFout(e.message)).finally(() => setBezig(false));
        }}>BOLO starten</button>
        <button onClick={annuleer} style={knop()}>Annuleren</button>
      </div>
    </div>
  );
}

function BoloKaart({ b, pid, volg, klaar }: { b: Bolo; pid: string; volg: (bronId: string) => void; klaar: () => void }) {
  const [fout, setFout] = useState<string | null>(null);
  const [extra, setExtra] = useState(''), [aanvul, setAanvul] = useState(false);
  const loopt = b.stand === 'loopt';
  const open = b.treffers.filter(t => t.oordeel === null);
  const pad = spoor(b);
  return (
    <div data-bolo={b.vraag} data-bolo-stand={b.stand} style={{ border: `1px solid ${b.waarom ? ROOD : loopt ? '#2c343c' : '#1a2026'}`, padding: 10, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        {ms('person_search', 18, { color: loopt ? GOUD : GRIJS })}
        <div style={{ flex: 1, minWidth: 0 }}>
          <b style={{ wordBreak: 'break-word' }}>{b.vraag}</b>
          <div style={{ color: GRIJS, fontSize: 12 }}>
            {REDENNAAM[b.reden]} · {b.door ?? ''} · {uur(b.gemaakt)}{loopt ? ` tot ${uur(b.tot)}` : ''}
            {b.meldingNummer ? <> · <Link to={`/sak/meldkamer?project=${pid}&m=${b.meldingId}`} style={{ color: GOUD }}>melding #{b.meldingNummer}</Link></> : ''}
          </div>
        </div>
        {loopt && <button onClick={() => beeld.boloStop(b.id).then(klaar).catch((e: ApiFout) => setFout(e.message))} style={knop()}>Stoppen</button>}
      </div>
      {b.aanvullingen.length > 0 && (
        <ul data-bolo-aanvullingen style={{ margin: 0, paddingLeft: 18, fontSize: 12 }}>
          {b.aanvullingen.map((a, i) => <li key={i} style={{ wordBreak: 'break-word' }}><span style={{ color: GRIJS }}>{uur(a.tijd)} {a.naam ?? ''}:</span> {a.tekst}</li>)}
        </ul>
      )}
      {loopt && (aanvul
        ? <div style={{ display: 'flex', gap: 6 }}>
            <input aria-label="Aanvulling op het signalement" value={extra} onChange={e => setExtra(e.target.value)} maxLength={300} autoFocus
              placeholder="Bijv. heeft nu een grijze rugzak, loopt richting uitgang" style={invoer}
              onKeyDown={e => { if (e.key === 'Enter' && extra.trim().length >= 2) (e.currentTarget.nextSibling as HTMLButtonElement | null)?.click(); }} />
            <button disabled={extra.trim().length < 2} style={knop(true)} onClick={() => beeld.boloAanvullen(b.id, extra.trim())
              .then(() => { setExtra(''); setAanvul(false); klaar(); }).catch((e: ApiFout) => setFout(e.message))}>Toevoegen</button>
            <button onClick={() => setAanvul(false)} style={knop()}>Annuleren</button>
          </div>
        : <button data-bolo-aanvullen onClick={() => setAanvul(true)} style={{ ...knop(), alignSelf: 'flex-start', fontSize: 12 }}>{ms('add', 14, { verticalAlign: -2 })} Aanvullen</button>)}
      {loopt && (b.waarom
        ? <div role="alert" data-bolo-waarom style={{ color: ROOD, fontSize: 12 }}>{ms('visibility_off', 14, { verticalAlign: -2, marginRight: 4 })}De AI kijkt nu niet mee: {b.waarom}</div>
        : <div data-bolo-kijkt style={{ color: b.volgt ? GOUD : GROEN, fontSize: 12 }}>
            {b.volgt ? `Volgt: kijkt elke 2 s op ${b.kijkt} ${b.kijkt === 1 ? 'camera' : "camera's"}` : `Kijkt mee op ${b.kijkt} van ${b.camera_s} ${b.camera_s === 1 ? 'camera' : "camera's"}`}
            {b.laatstBekeken ? `, laatste beeld ${tijd(b.laatstBekeken)}` : ''} · {b.bekeken} beelden bekeken · {dollar(b.kosten)}
          </div>)}
      {!loopt && <div style={{ color: GRIJS, fontSize: 12 }}>
        {b.stand === 'gestopt' ? 'Gestopt' : b.stand === 'verlopen' ? 'Afgelopen' : 'Gestopt bij het plafond'}{b.klaarOp ? ` om ${uur(b.klaarOp)}` : ''} · {b.bekeken} beelden bekeken · {dollar(b.kosten)}{b.stand === 'limiet' && b.waarom ? `. ${b.waarom}` : ''}
      </div>}
      {pad.length > 0 && (
        <div data-bolo-spoor style={{ fontSize: 12, display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
          <span style={{ color: GRIJS }}>Spoor:</span>
          {pad.map((t, i) => (
            <span key={t.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              {i > 0 && <span aria-hidden="true" style={{ color: GRIJS }}>→</span>}
              <button onClick={() => volg(t.bronId)} title="Zet deze camera groot in beeld"
                style={{ ...knop(), padding: '1px 6px', fontSize: 12, borderColor: t.oordeel === 'klopt' ? GROEN : GOUD }}>
                {t.bron} {tijd(t.tijd)}{t.gezienTot ? `–${tijd(t.gezienTot)}` : ''}
              </button>
            </span>
          ))}
        </div>
      )}
      {open.length === 0 && b.treffers.length === 0 && loopt && !b.waarom && <div style={{ color: GRIJS, fontSize: 12 }}>Nog niemand gezien die past.</div>}
      {open.map(t => <TrefferKaart key={t.id} t={t} pid={pid} volg={volg} klaar={klaar} />)}
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 12 }}>{fout}</div>}
    </div>
  );
}

function TrefferKaart({ t, pid, volg, klaar, kies, compact }: {
  t: BoloTreffer; pid: string; volg?: (bronId: string) => void; klaar: () => void; kies?: (meldingId: string) => void; compact?: boolean;
}) {
  const [fout, setFout] = useState<string | null>(null), [bezig, setBezig] = useState(false);
  const oordeel = (o: 'klopt' | 'klopt niet') => {
    setBezig(true);
    beeld.boloOordeel(t.id, o).then(r => { klaar(); if (o === 'klopt' && r.meldingId) kies?.(r.meldingId); })
      .catch((e: ApiFout) => setFout(e.message)).finally(() => setBezig(false));
  };
  return (
    <div data-bolo-treffer={t.bron} style={{ border: `1px solid ${GOUD}`, background: 'rgba(242,179,61,.08)', padding: 8, display: 'grid',
      gridTemplateColumns: compact ? '72px minmax(0,1fr)' : '120px minmax(0,1fr)', gap: 8, fontSize: 13 }}>
      <img src={beeld.boloBeeld(t.id)} alt={`Mogelijke treffer op ${t.bron} om ${tijd(t.tijd)}`} style={{ width: '100%', aspectRatio: '16/9', objectFit: 'cover', background: '#000' }} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
        <div><b style={{ color: GOUD }}>{t.mate === 'sterk' ? 'Waarschijnlijk' : 'Mogelijk'} gezien</b> · {t.bron} · {tijd(t.tijd)}{t.gezienTot ? `, nog gezien om ${tijd(t.gezienTot)}` : ''}</div>
        {t.waarom && <div style={{ color: '#c9ced3', fontSize: 12, wordBreak: 'break-word' }}>{t.waarom}</div>}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button disabled={bezig} onClick={() => oordeel('klopt')} style={knop(true)}>Klopt</button>
          <button disabled={bezig} onClick={() => oordeel('klopt niet')} style={knop()}>Klopt niet</button>
          {volg
            ? <button onClick={() => volg(t.bronId)} style={knop()}>Live</button>
            : <Link to={`/sak/beeld?project=${pid}&bron=${t.bronId}`} style={{ ...knop(), textDecoration: 'none' }}>Live</Link>}
        </div>
        {fout && <div role="alert" style={{ color: ROOD, fontSize: 12 }}>{fout}</div>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ in de meldkamer (kolom Binnen) en op de beeldmuur

/** Een lopende BOLO zonder treffer is één rustige regel; een nieuwe treffer is goud (hooguit twee, de rest
 * via "+ N meer" naar Beeld); kan de AI niet meekijken, dan rood met de reden. Niets loopt: niets. */
export function BoloStrook({ project, kies, muur = false }: { project: string; kies?: (meldingId: string) => void; muur?: boolean }) {
  const { stand, fout, laad } = useBolo(project, true);
  if (fout && !stand) return (
    <div role="alert" data-bolo-strook="stuk" style={{ padding: '6px 10px', background: 'rgba(255,95,87,.12)', borderBottom: `1px solid ${ROOD}`, fontSize: 13 }}>
      {ms('person_search', 16, { verticalAlign: -3, marginRight: 6 })}BOLO's niet op te halen: {fout}
    </div>
  );
  if (!stand) return null;
  const loopt = stand.bolo.filter(b => b.stand === 'loopt');
  // Alleen van lopende BOLO's: is hij gestopt, dan staan de laatste treffers nog op Beeld (Afgelopen).
  const open = loopt.flatMap(b => b.treffers.filter(t => t.oordeel === null).map(t => ({ t, b })))
    .sort((x, y) => y.t.tijd.localeCompare(x.t.tijd));
  if (!loopt.length && !open.length) return null;
  const naar = `/sak/beeld?project=${project}`;
  return (
    <div aria-label="BOLO" data-bolo-strook={open.length ? 'treffer' : 'loopt'} style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: muur ? 0 : '4px 0' }}>
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 12, padding: '0 10px' }}>Verbinding kwijt, de BOLO's hieronder kunnen verouderd zijn: {fout}</div>}
      {loopt.map(b => b.waarom
        ? <Link key={b.id} to={naar} data-bolo-strook-waarom role="alert"
            style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '6px 10px', background: 'rgba(255,95,87,.12)', border: `1px solid ${ROOD}`, color: '#e6e9ec', textDecoration: 'none', fontSize: 13 }}>
            {ms('visibility_off', 16, { color: ROOD })}<span style={{ minWidth: 0, wordBreak: 'break-word' }}><b>BOLO, AI kijkt niet mee:</b> {b.waarom} <span style={{ color: GRIJS }}>({b.vraag})</span></span>
          </Link>
        : <Link key={b.id} to={naar} data-bolo-strook-loopt
            style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '6px 10px', border: `1px solid ${b.volgt ? GOUD : '#232a31'}`, color: '#e6e9ec', textDecoration: 'none', fontSize: 13 }}>
            {ms('person_search', 16, { color: b.volgt ? GOUD : GRIJS })}
            <span style={{ minWidth: 0, wordBreak: 'break-word' }}>
              <b>BOLO</b> · {b.vraag} <span style={{ color: GRIJS }}>· {b.volgt ? `volgt, laatst gezien ${spoor(b).at(-1)?.bron ?? ''}` : `${b.kijkt} camera's`} · tot {uur(b.tot)}</span>
            </span>
          </Link>)}
      {open.slice(0, 2).map(({ t }) => <TrefferKaart key={t.id} t={t} pid={project} klaar={laad} kies={kies} compact />)}
      {open.length > 2 && <Link to={naar} style={{ color: GOUD, fontSize: 12, padding: '0 10px' }}>+ {open.length - 2} meer mogelijke treffers op Beeld</Link>}
    </div>
  );
}

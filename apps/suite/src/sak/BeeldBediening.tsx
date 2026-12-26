// Bediening, deel Beeld: alle schakelaars van camerabeeld voor één evenement (Boaz 25-12-2026).
// Evenement: beeld aan/uit, de mediadienst, AI in beeld, opslaan en bewaartermijn.
// Per camera één compacte rij: aan/uit, geluid toegestaan, doet mee met AI. Zoeken, filteren,
// groeperen per plek, en meerdere tegelijk zetten: ook met twintig camera's of meer overzichtelijk.
// Rechten en bevestigingen blijven zoals ze waren: AI alleen de beheerder, intrekken en geluid
// voor meerdere tegelijk met een bevestiging, elke camera een eigen regel in het logboek.
// Drie standen (regel 2): laden, leeg ("geen camera's", "niets past bij dit filter") en stuk.
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiFout, type Personeelslid } from './api';
import { beeld, SOORTICOON, SOORTNAAM, type Beeld as Stand, type Bron } from './beeld-api';
import { OpslagPaneel } from './Beeld';
import { AiSchakelaar } from './BeeldAi';
import { KOP } from './stijl';
import { KastjesBediening } from './CameraKastje';
import { useSessie } from '../sessie/sessie';

const GOUD = '#f2b33d', ROOD = '#ff5f57', GROEN = '#4fd18b', GRIJS = '#8a949e';
const paneel: CSSProperties = { border: '1px solid #232a31', background: '#0d1013', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };
const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, minWidth: 0, width: '100%', fontFamily: 'inherit' };
const knop = (sterk = false, kleur = GOUD): CSSProperties => ({
  border: sterk ? 0 : '1px solid #2c343c', background: sterk ? kleur : 'transparent', color: sterk ? '#0a0c0e' : '#c3cad1',
  padding: '5px 9px', cursor: 'pointer', fontSize: 13, fontWeight: sterk ? 700 : 400, whiteSpace: 'nowrap', fontFamily: 'inherit',
});
const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const tijd = (iso: string) => new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });

type Filter = 'alle' | 'live' | 'geen' | 'uit' | 'stokt' | 'geluid' | 'zonder-ai';
const FILTERS: [Filter, string][] = [['alle', 'Alle camera\'s'], ['live', 'Live'], ['geen', 'Geen beeld'], ['uit', 'Uitgezet'],
  ['stokt', 'Opslaan stokt'], ['geluid', 'Met geluid'], ['zonder-ai', 'Niet in AI']];
const past = (b: Bron, f: Filter) => f === 'alle' || (f === 'live' && b.live && b.aan) || (f === 'geen' && b.aan && !b.live)
  || (f === 'uit' && !b.aan) || (f === 'stokt' && b.opslag === 'stokt') || (f === 'geluid' && b.geluid) || (f === 'zonder-ai' && !b.ai);
type Groep = 'plek' | 'soort' | 'geen';

export function BeeldBediening({ project: pid }: { project: string }) {
  const beheerder = useSessie().gebruiker?.rollen.sak === 'beheerder';
  const [stand, setStand] = useState<Stand | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [melding, setMelding] = useState<{ ok: boolean; tekst: string } | null>(null);
  const [bezig, setBezig] = useState(false);
  const [personeel, setPersoneel] = useState<Personeelslid[]>([]);
  const laad = useCallback(() => beeld.overzicht(pid).then(x => { setStand(x); setFout(null); }).catch((e: ApiFout) => setFout(e.message)), [pid]);
  useEffect(() => {
    laad();
    const t = setInterval(() => { if (document.visibilityState === 'visible') laad(); }, 5000);
    return () => clearInterval(t);
  }, [laad]);
  useEffect(() => { api.personeel(pid).then(setPersoneel).catch(() => setPersoneel([])); }, [pid]);

  async function doe(f: () => Promise<Stand>, klaar?: string) {
    setBezig(true); setMelding(null);
    try { setStand(await f()); if (klaar) setMelding({ ok: true, tekst: klaar }); }
    catch (e) { setMelding({ ok: false, tekst: (e as ApiFout).message }); laad(); }
    finally { setBezig(false); }
  }
  // Meteen zichtbaar omzetten (anders springt een schakelaar terug tot de server antwoordt; CLAUDE.md).
  function zet(ids: string[], x: { aan?: boolean; geluid?: boolean; ai?: boolean }, klaar?: string) {
    setStand(s => s && { ...s, bronnen: s.bronnen.map(b => ids.includes(b.id) ? { ...b, ...x } : b) });
    return doe(() => beeld.zet(pid, ids, x), klaar);
  }

  if (!stand) return fout
    ? <div role="alert" style={{ color: ROOD, fontSize: 13 }}>Camerabeeld niet op te halen: {fout}</div>
    : <div style={{ color: GRIJS, fontSize: 13 }}>Laden…</div>;
  const dienst = stand.mediadienst;
  const bronnen = stand.bronnen.filter(b => b.actief);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {fout && <div role="alert" style={{ padding: '8px 12px', border: `1px solid ${ROOD}`, background: 'rgba(255,95,87,.12)', fontSize: 13 }}>{fout} Wat je ziet kan verouderd zijn.</div>}
      {melding && <div role={melding.ok ? 'status' : 'alert'} data-bediening-melding={melding.ok ? 'ok' : 'fout'}
        style={{ padding: '8px 12px', border: `1px solid ${melding.ok ? GROEN : ROOD}`, fontSize: 13, color: melding.ok ? GROEN : '#e6e9ec' }}>{melding.tekst}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 16, alignItems: 'start' }}>
        <section aria-label="Camerabeeld aan of uit" style={paneel}>
          <div style={KOP}>Camerabeeld voor dit evenement</div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, cursor: 'pointer' }}>
            <input type="checkbox" checked={stand.aan} disabled={bezig} onChange={e => {
              const aan = e.target.checked;
              setStand({ ...stand, aan });
              doe(() => beeld.aan(pid, aan));
            }} />
            {stand.aan ? 'Aan: camera\'s mogen zenden, de meldkamer mag kijken' : 'Uit: de mediadienst weigert alles'}
          </label>
          <div data-dienst-stand={dienst.stand} style={{ fontSize: 12, color: dienst.stand === 'ok' ? GROEN : dienst.stand === 'kwijt' ? ROOD : GRIJS }}>
            Mediadienst: {dienst.stand === 'ok' ? `verbonden (${new URL(dienst.adres).host})` : dienst.stand === 'kwijt' ? 'antwoordt niet' : 'niet ingesteld'}
            {dienst.stand === 'ok' && dienst.schijfVrijMb !== undefined && ` · schijf ${(dienst.schijfVrijMb / 1000).toFixed(1)} GB vrij`}
          </div>
          {dienst.stand === 'kwijt' && <div role="alert" style={{ fontSize: 12, color: ROOD }}>{dienst.uitleg}</div>}
          {dienst.stand === 'ok' && dienst.schijf === 'krap' && <div data-schijf="krap" role="alert" style={{ fontSize: 12, color: ROOD }}>
            De schijf van de beeldserver is bijna vol. Meestal lukt het uploaden naar de opslag niet; nog niet opgeslagen beeld blijft staan, terugspoelen wordt korter.
          </div>}
          {!stand.project.actief && <div style={{ fontSize: 12, color: GOUD }}>Dit evenement staat niet op Actief: tot dan zendt en kijkt niemand, ook als dit aan staat.</div>}
          <div style={{ fontSize: 12, color: GRIJS }}>Toestemming: hang borden of een QR-code bij de ingang, draag een bodycam zichtbaar en zeg bij het starten dat er gefilmd wordt. Geluid alleen per camera, met instemming van wie zendt.</div>
        </section>

        <section aria-label="AI in beeld" style={paneel}>
          <div style={KOP}>AI in beeld</div>
          <AiSchakelaar pid={pid} />
          <div style={{ fontSize: 12, color: GRIJS }}>Welke camera's meedoen, zet je per camera hieronder (kolom AI). Zoeken doe je op de pagina Beeld.</div>
        </section>

        <OpslagPaneel key={pid} o={stand.opslag} pid={pid} bezig={bezig} zet={x => doe(() => beeld.zetOpslag(pid, x), 'Opslaan en bewaartermijn bijgewerkt.')} />
      </div>

      <Cameras bronnen={bronnen} beheerder={beheerder} bezig={bezig} personeel={personeel} pid={pid}
        zet={zet} doe={doe} />

      <section aria-label="Camerakastjes" style={paneel}>
        <KastjesBediening pid={pid} bronnen={bronnen} />
      </section>
    </div>
  );
}

function Cameras({ bronnen, beheerder, bezig, personeel, pid, zet, doe }: {
  bronnen: Bron[]; beheerder: boolean; bezig: boolean; personeel: Personeelslid[]; pid: string;
  zet: (ids: string[], x: { aan?: boolean; geluid?: boolean; ai?: boolean }, klaar?: string) => Promise<void>;
  doe: (f: () => Promise<Stand>, klaar?: string) => Promise<void>;
}) {
  const [zoek, setZoek] = useState('');
  const [filter, setFilter] = useState<Filter>('alle');
  const [groep, setGroep] = useState<Groep>('plek');
  const [gekozen, setGekozen] = useState<Set<string>>(new Set());
  const [vraag, setVraag] = useState<'geluid' | 'intrekken' | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const zichtbaar = useMemo(() => {
    const z = zoek.trim().toLowerCase();
    return bronnen.filter(b => past(b, filter) && (!z || `${b.naam} ${b.positie} ${b.drager ?? ''} ${b.roepnaam ?? ''} ${SOORTNAAM[b.soort]}`.toLowerCase().includes(z)));
  }, [bronnen, zoek, filter]);
  const groepen = useMemo(() => {
    const m = new Map<string, Bron[]>();
    for (const b of zichtbaar) {
      const k = groep === 'plek' ? (b.positie.trim() || 'Zonder plek') : groep === 'soort' ? SOORTNAAM[b.soort] : '';
      m.set(k, [...(m.get(k) ?? []), b]);
    }
    return [...m.entries()].sort(([a], [b]) => (a === 'Zonder plek' ? 1 : b === 'Zonder plek' ? -1 : a.localeCompare(b, 'nl')));
  }, [zichtbaar, groep]);
  // Gekozen camera's die er niet meer zijn (ingetrokken), vallen er vanzelf uit.
  const ids = [...gekozen].filter(id => bronnen.some(b => b.id === id));
  const alles = zichtbaar.length > 0 && zichtbaar.every(b => gekozen.has(b.id));
  const kies = (lijst: Bron[], aan: boolean) => setGekozen(g => {
    const n = new Set(g); for (const b of lijst) { if (aan) n.add(b.id); else n.delete(b.id); } return n;
  });
  const telLive = bronnen.filter(b => b.live && b.aan).length, telUit = bronnen.filter(b => !b.aan).length;
  const n = ids.length, wat = n === 1 ? '1 camera' : `${n} camera's`;

  return (
    <section aria-label="Camera's" style={paneel}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ ...KOP, flex: 1 }}>Camera's · {bronnen.length} · {telLive} live{telUit ? ` · ${telUit} uit` : ''}</div>
        <Link to={`/sak/beeld?project=${pid}`} style={{ ...knop(), textDecoration: 'none' }}>Camera toevoegen op Beeld</Link>
      </div>
      {bronnen.length === 0
        ? <div data-cameras="leeg" style={{ fontSize: 13, color: GRIJS }}>Nog geen camera's bij dit evenement. Voeg ze toe op de pagina Beeld met "Camera toevoegen".</div>
        : <>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(180px, 2fr) repeat(auto-fit, minmax(140px, 1fr))', gap: 6 }}>
            <input aria-label="Zoek camera" value={zoek} onChange={e => setZoek(e.target.value)} placeholder="Zoek op naam, plek of drager" style={invoer} />
            <select aria-label="Filter" value={filter} onChange={e => setFilter(e.target.value as Filter)} style={invoer}>
              {FILTERS.map(([f, t]) => <option key={f} value={f}>{t} ({bronnen.filter(b => past(b, f)).length})</option>)}
            </select>
            <select aria-label="Groeperen" value={groep} onChange={e => setGroep(e.target.value as Groep)} style={invoer}>
              <option value="plek">Per plek</option><option value="soort">Per soort</option><option value="geen">Geen groepen</option>
            </select>
          </div>

          {/* Meerdere tegelijk: verschijnt zodra er iets gekozen is. */}
          <div data-kiesbalk={n} style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', padding: '6px 8px', background: n ? 'rgba(242,179,61,.08)' : 'transparent', border: `1px solid ${n ? GOUD : '#232a31'}`, fontSize: 13 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input type="checkbox" aria-label="Alles kiezen" checked={alles} onChange={e => kies(zichtbaar, e.target.checked)} />
              {n ? `${wat} gekozen` : 'Kies camera\'s om ze samen te zetten'}
            </label>
            {n > 0 && vraag === null && <>
              <span style={{ flex: 1 }} />
              <button disabled={bezig} onClick={() => zet(ids, { aan: true }, `${wat} aan.`)} style={knop()}>Aan</button>
              <button disabled={bezig} onClick={() => zet(ids, { aan: false }, `${wat} uit: zenden en live kijken weigert.`)} style={knop()}>Uit</button>
              <button disabled={bezig} onClick={() => setVraag('geluid')} style={knop()}>Geluid toestaan…</button>
              <button disabled={bezig} onClick={() => zet(ids, { geluid: false }, `${wat}: alleen beeld.`)} style={knop()}>Geen geluid</button>
              {beheerder && <button disabled={bezig} onClick={() => zet(ids, { ai: true }, `${wat} doen mee met AI.`)} style={knop()}>AI mee</button>}
              {beheerder && <button disabled={bezig} onClick={() => zet(ids, { ai: false }, `${wat} doen niet mee met AI.`)} style={knop()}>Niet in AI</button>}
              <button disabled={bezig} onClick={() => setVraag('intrekken')} style={knop()}>Intrekken…</button>
              <button onClick={() => setGekozen(new Set())} style={knop()}>Niets kiezen</button>
            </>}
            {n > 0 && vraag === 'geluid' && <div role="alertdialog" aria-label="Geluid toestaan" style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', width: '100%' }}>
              <span style={{ flex: 1 }}>Geluid toestaan voor {wat}? Alleen als wie zendt dat weet en ermee instemt; geluid wordt dan ook opgeslagen.</span>
              <button disabled={bezig} onClick={() => { setVraag(null); zet(ids, { geluid: true }, `${wat}: geluid toegestaan.`); }} style={knop(true, GROEN)}>Ja, geluid toestaan</button>
              <button onClick={() => setVraag(null)} style={knop()}>Nee</button>
            </div>}
            {n > 0 && vraag === 'intrekken' && <div role="alertdialog" aria-label="Intrekken" style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', width: '100%' }}>
              <span style={{ flex: 1 }}>{wat} intrekken? De zendsleutel werkt dan nooit meer en een lopende uitzending stopt. Opgeslagen beeld blijft tot het einde van de termijn.</span>
              <button disabled={bezig} onClick={async () => {
                setVraag(null);
                for (const id of ids) await doe(() => beeld.intrekken(id));
                setGekozen(new Set());
              }} style={knop(true, ROOD)}>Intrekken</button>
              <button onClick={() => setVraag(null)} style={knop()}>Nee</button>
            </div>}
          </div>

          {zichtbaar.length === 0
            ? <div data-cameras="niets past" style={{ fontSize: 13, color: GRIJS }}>Geen camera die past bij dit filter{zoek.trim() ? ` en "${zoek.trim()}"` : ''}.</div>
            : groepen.map(([naam, lijst]) => (
              <div key={naam || 'alle'} role="group" aria-label={naam || "Alle camera's"} style={{ display: 'flex', flexDirection: 'column' }}>
                {naam && <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: GRIJS, padding: '8px 0 4px', borderBottom: '1px solid #232a31', cursor: 'pointer', textTransform: 'uppercase', letterSpacing: '.08em' }}>
                  <input type="checkbox" aria-label={`Kies alle in ${naam}`} checked={lijst.every(b => gekozen.has(b.id))} onChange={e => kies(lijst, e.target.checked)} />
                  {naam} · {lijst.length}
                </label>}
                {lijst.map(b => <Rij key={b.id} b={b} gekozen={gekozen.has(b.id)} kies={x => kies([b], x)} beheerder={beheerder} bezig={bezig}
                  zet={x => zet([b.id], x)} open={open === b.id} zetOpen={x => setOpen(x ? b.id : null)} personeel={personeel} doe={doe} />)}
              </div>))}
          <div style={{ fontSize: 12, color: GRIJS }}>
            Uit: de camera kan niet zenden en niemand kijkt live; opgeslagen beeld blijft te bekijken. Geluid: alleen met instemming van wie zendt.
            AI: alleen als AI in beeld voor dit evenement aan staat; {beheerder ? 'jij als beheerder kiest' : 'alleen de beheerder kiest'} welke camera's meedoen. Elke wijziging staat per camera in het logboek.
          </div>
        </>}
    </section>
  );
}

function Schakel({ aan, label, zet, uit, kan = true, waarom }: { aan: boolean; label: string; zet: (x: boolean) => void; uit?: string; kan?: boolean; waarom?: string }) {
  return (
    <button role="switch" aria-checked={aan} aria-label={label} disabled={!kan} title={waarom} onClick={() => zet(!aan)}
      style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, padding: '3px 8px', width: 88, justifyContent: 'flex-start',
        color: aan ? '#e6e9ec' : GRIJS, borderColor: aan ? '#3a4a40' : '#2c343c', opacity: kan ? 1 : .55, cursor: kan ? 'pointer' : 'not-allowed' }}>
      <span aria-hidden="true" style={{ width: 22, height: 12, borderRadius: 6, background: aan ? GROEN : '#2c343c', position: 'relative', flex: 'none' }}>
        <span style={{ position: 'absolute', top: 1, left: aan ? 11 : 1, width: 10, height: 10, borderRadius: 5, background: '#0a0c0e' }} />
      </span>
      {aan ? label.split(': ').pop() : (uit ?? label.split(': ').pop())}
    </button>
  );
}

function Rij({ b, gekozen, kies, beheerder, bezig, zet, open, zetOpen, personeel, doe }: {
  b: Bron; gekozen: boolean; kies: (x: boolean) => void; beheerder: boolean; bezig: boolean;
  zet: (x: { aan?: boolean; geluid?: boolean; ai?: boolean }) => void; open: boolean; zetOpen: (x: boolean) => void;
  personeel: Personeelslid[]; doe: (f: () => Promise<Stand>, klaar?: string) => Promise<void>;
}) {
  const stand = !b.aan ? { t: 'Uit', k: GRIJS } : b.opslag === 'stokt' ? { t: 'Opslaan stokt', k: ROOD } : b.live ? { t: 'Live', k: ROOD } : { t: 'Geen beeld', k: GRIJS };
  const wie = [b.roepnaam, b.drager].filter(Boolean).join(' · ');
  const link = b.geldigTot && !b.viaQr ? (new Date(b.geldigTot) > new Date() ? `link tot ${tijd(b.geldigTot)}` : 'link verlopen') : null;
  return (
    <div data-bediening-bron={b.naam} style={{ borderBottom: '1px solid #1a2026', background: gekozen ? 'rgba(242,179,61,.05)' : undefined }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px 10px', flexWrap: 'wrap', padding: '6px 2px', fontSize: 13 }}>
        <input type="checkbox" aria-label={`Kies ${b.naam}`} checked={gekozen} onChange={e => kies(e.target.checked)} />
        {ms(SOORTICOON[b.soort], 18, { color: b.live && b.aan ? ROOD : GRIJS })}
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0 }}>
            <b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{b.naam}</b>
            <span data-bron-stand={stand.t} style={{ font: "700 11px 'JetBrains Mono',monospace", color: stand.k, whiteSpace: 'nowrap' }}>
              {stand.t.toUpperCase()}{b.live && b.aan && b.liveSinds ? ` ${tijd(b.liveSinds)}` : ''}
            </span>
          </div>
          <span style={{ fontSize: 12, color: GRIJS }}>
            {[SOORTNAAM[b.soort], wie].filter(Boolean).join(' · ')}
            {b.viaQr && <span data-via-qr style={{ color: GOUD }}> · via QR-code, naam niet gecontroleerd</span>}
            {link && <span data-link-geldig={link.includes('verlopen') ? 'verlopen' : 'ja'} style={{ color: link.includes('verlopen') ? GRIJS : GOUD }}> · {link}</span>}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
          <Schakel aan={b.aan} label={`${b.naam}: Aan`} uit="Uit" kan={!bezig} zet={x => zet({ aan: x })} />
          <Schakel aan={b.geluid} label={`${b.naam}: Geluid`} kan={!bezig} zet={x => zet({ geluid: x })} />
          <Schakel aan={b.ai} label={`${b.naam}: AI`} kan={!bezig && beheerder} waarom={beheerder ? undefined : 'Alleen de beheerder kiest welke camera\'s meedoen met AI'} zet={x => zet({ ai: x })} />
          <button aria-expanded={open} aria-label={`${b.naam} wijzigen`} onClick={() => zetOpen(!open)} style={knop()}>{ms(open ? 'expand_less' : 'edit', 15)}</button>
        </div>
      </div>
      {open && <Wijzig b={b} personeel={personeel} bezig={bezig} doe={doe} klaar={() => zetOpen(false)} />}
    </div>
  );
}

function Wijzig({ b, personeel, bezig, doe, klaar }: {
  b: Bron; personeel: Personeelslid[]; bezig: boolean; doe: (f: () => Promise<Stand>, klaar?: string) => Promise<void>; klaar: () => void;
}) {
  const [naam, setNaam] = useState(b.naam), [positie, setPositie] = useState(b.positie), [drager, setDrager] = useState(b.dragerId ?? '');
  const [zeker, setZeker] = useState(false);
  return (
    <div data-wijzig={b.naam} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 6, padding: '4px 2px 10px 28px' }}>
      <input aria-label="Naam" value={naam} onChange={e => setNaam(e.target.value)} style={invoer} />
      <input aria-label="Plek" value={positie} onChange={e => setPositie(e.target.value)} placeholder="Plek (bijv. Podium A)" style={invoer} />
      {b.soort !== 'vast' && (
        <select aria-label="Drager" value={drager} onChange={e => setDrager(e.target.value)} style={invoer}>
          <option value="">Geen vaste drager</option>
          {personeel.map(p => <option key={p.id} value={p.id}>{p.roepnaam ? `${p.roepnaam} · ` : ''}{p.naam}</option>)}
        </select>
      )}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', gridColumn: '1 / -1' }}>
        <button disabled={bezig || !naam.trim()} onClick={() => { doe(() => beeld.wijzig(b.id, { naam, positie, dragerId: drager || null, geluid: b.geluid }), `${naam} opgeslagen.`); klaar(); }} style={knop(true, GROEN)}>Opslaan</button>
        <button onClick={klaar} style={knop()}>Annuleren</button>
        <span style={{ flex: 1 }} />
        {zeker
          ? <><button disabled={bezig} onClick={() => doe(() => beeld.intrekken(b.id), `${b.naam} ingetrokken.`)} style={knop(true, ROOD)}>Intrekken</button><button onClick={() => setZeker(false)} style={knop()}>Nee</button></>
          : <button onClick={() => setZeker(true)} style={knop()}>Intrekken…</button>}
      </div>
    </div>
  );
}

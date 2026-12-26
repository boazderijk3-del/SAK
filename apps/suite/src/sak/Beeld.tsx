// Beeld: vaste camera's, bodycams, drone en telefoon in de meldkamer (beeld.py, fase 1, 24-12-2026).
// Het beeld komt rechtstreeks van de mediadienst (WebRTC/WHEP), nooit via SAK.
//
// Drie standen per tegel (regel 2): live, geen beeld (zendt niet, in woorden),
// en stuk (mediadienst kwijt of het beeld staat langer dan 5 s stil). Een zwarte
// tegel die eruitziet als "niemand zendt" mag hier nooit staan.
// Een bodycam die live gaat is goud tot een mens keek (regel 4).
import { KOP } from './stijl';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiFout, geleden, gesprekApi, type Opdrachtgever, type Personeelslid, type WhatsappContact } from './api';
import { beeld, SOORTICOON, SOORTNAAM, type Beeld as Stand, type BeeldQr, type Bron, type Gewist, type Knipsel, type NieuweBron, type Opname, type Opslag, type Soort } from './beeld-api';
import { kijk } from './whep';
import { useSessie } from '../sessie/sessie';
import { BeeldAi } from './BeeldAi';
import { BoloPaneel, BoloStrook, laatstGezien } from './BeeldBolo';
import { KastjeCamera } from './CameraKastje';
import type { Bolo } from './beeld-api';

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const paneel: CSSProperties = { border: '1px solid #232a31', background: '#0d1013', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };
const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, minWidth: 0, width: '100%', fontFamily: 'inherit' };
const knop = (sterk = false, kleur = '#f2b33d'): CSSProperties => ({
  border: sterk ? 0 : '1px solid #2c343c', background: sterk ? kleur : 'transparent', color: sterk ? '#0a0c0e' : '#c3cad1',
  padding: '5px 9px', cursor: 'pointer', fontSize: 13, fontWeight: sterk ? 700 : 400, whiteSpace: 'nowrap',
});
const GOUD = '#f2b33d', ROOD = '#ff5f57', GROEN = '#4fd18b', GRIJS = '#8a949e';
const ELKE = 3000;      // ms tussen twee keer ophalen
const STIL_MS = 5000;   // zo lang geen nieuw beeldje: stuk

const tijd = (iso: string) => new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const wie = (b: Bron) => [b.roepnaam, b.drager].filter(Boolean).join(' · ');
/** Een vaste camera via het kastje die niet zendt door een storing: waarom, in woorden. Anders null. */
const kastjeNaam = (n: string | null) => (/^kastje/i.test(n ?? '') ? n! : `Kastje ${n ?? ''}`);
const kastjeStoring = (b: Bron): string | null => !b.kastje || b.live ? null
  : !b.kastje.online ? `${kastjeNaam(b.kastje.naam)} ${b.kastje.gezien ? `stil sinds ${tijd(b.kastje.gezien).slice(0, 5)}` : 'nog nooit verbonden'}`
  : b.kastjeStand?.stand === 'fout' ? `Kastje krijgt geen beeld: ${b.kastjeStand.fout}` : null;

export function Beeld() {
  const [zoek, setZoek] = useSearchParams();
  const [ogs, setOgs] = useState<Opdrachtgever[] | null>(null);
  const [stand, setStand] = useState<Stand | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [groot, setGroot] = useState<string | null>(zoek.get('bron'));
  // Muur: alleen het beeld, voor een eigen scherm in een meldkamer met meerdere schermen (Boaz, 24-12-2026).
  const muur = zoek.get('muur') === '1';
  const vanMobiel = zoek.get('van') === 'mobiel';
  const [open, setOpen] = useState<Set<string>>(() => new Set(zoek.get('bron') ? [zoek.get('bron')!] : []));
  const [toevoegen, setToevoegen] = useState(false);
  const [personeel, setPersoneel] = useState<Personeelslid[]>([]);

  const projecten = useMemo(() => ogs?.flatMap(o => o.projecten.map(p => ({ ...p, og: o.naam }))) ?? [], [ogs]);
  const pid = zoek.get('project') ?? projecten[0]?.id ?? null;
  useEffect(() => { api.projecten().then(setOgs).catch((e: ApiFout) => setFout(e.message)); document.title = 'SAK · Beeld'; }, []);
  useEffect(() => { if (pid) api.personeel(pid).then(setPersoneel).catch(() => setPersoneel([])); }, [pid]);
  const laad = useCallback(() => {
    if (pid) beeld.overzicht(pid).then(x => { setStand(x); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  }, [pid]);
  useEffect(() => {
    setStand(null); laad();
    const t = setInterval(() => { if (document.visibilityState === 'visible') laad(); }, ELKE);
    return () => clearInterval(t);
  }, [laad]);

  const bronnen = stand?.bronnen.filter(b => b.actief) ?? [];
  const nieuwLive = bronnen.filter(b => b.live && b.aan && !b.gezien && b.soort !== 'vast');
  const uitgezet = bronnen.filter(b => !b.aan).length;
  const dienst = stand?.mediadienst;
  const kanKijken = !!stand?.aan && stand.project.actief && dienst?.stand === 'ok';
  const bekijk = useCallback((id: string) => { setOpen(s => new Set(s).add(id)); setGroot(id); }, []);
  // BOLO: de tegel van een camera waar iemand net mogelijk gezien is, staat in goud (volgen).
  const [bolo, setBolo] = useState<Bolo[] | null>(null);
  const gezien = useMemo(() => laatstGezien(bolo), [bolo]);
  // Alle schakelaars staan in Bediening (Boaz 25-12-2026: "door dit zo op de pagina te doen wordt alles onoverzichtelijk").
  const bediening = pid ? `/sak/bediening?project=${pid}&deel=beeld${vanMobiel ? '&van=mobiel' : ''}` : '/sak/bediening?deel=beeld';
  const naarBediening = <Link to={bediening} style={{ color: GOUD }}>Bediening</Link>;

  return (
    <div style={{ minHeight: '100vh', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif', display: 'flex', flexDirection: 'column' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', minHeight: 52, padding: '8px 14px', borderBottom: '1px solid #232a31', background: '#0d1013' }}>
        <a href="/" title="Wissel van programma" style={{ display: 'flex', alignItems: 'baseline', gap: 8, color: 'inherit', textDecoration: 'none' }}>
          <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: GOUD, letterSpacing: '.06em' }}>SAK</span>
          <span style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: GRIJS }}>Beeld</span>
        </a>
        <select aria-label="Evenement" value={pid ?? ''} onChange={e => setZoek({ project: e.target.value }, { replace: true })} style={{ ...invoer, width: 'auto', maxWidth: 300 }}>
          {projecten.map(p => <option key={p.id} value={p.id}>{p.og} · {p.naam}</option>)}
        </select>
        <span data-live={!fout} style={{ fontSize: 12, color: fout ? ROOD : GROEN }}>{fout ? '● Verbinding kwijt' : '● Live'}</span>
        <div style={{ flex: 1 }} />
        {!muur && pid && (
          <button data-camera-toevoegen onClick={() => setToevoegen(true)} style={{ ...knop(true), display: 'flex', alignItems: 'center', gap: 6 }}>
            {ms('add', 17)}Camera toevoegen
          </button>
        )}
        {!muur && (
          <Link to={bediening} data-naar-bediening style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>{ms('tune', 17)}Bediening</Link>
        )}
        {!muur && !vanMobiel && pid && (
          <button data-muur-openen onClick={() => window.open(`/sak/beeld?project=${pid}&muur=1`, `sak-beeld-${pid}`, 'popup,width=1280,height=800')}
            title="Alleen het beeld, in een eigen venster: sleep het naar een ander scherm en zet het op volledig scherm (F11)"
            style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6 }}>{ms('open_in_new', 17)}Op eigen scherm</button>
        )}
        {muur
          ? <button onClick={() => document.documentElement.requestFullscreen?.().catch(() => {})} style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6 }}>{ms('fullscreen', 17)}Volledig scherm</button>
          : <Link to={vanMobiel ? `/sak/meldkamer/mobiel${pid ? `?project=${pid}` : ''}` : pid ? `/sak/meldkamer?project=${pid}` : '/sak/meldkamer'} style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>{ms('notifications', 17)}Meldkamer</Link>}
      </header>
      {fout && <div role="alert" style={{ padding: '8px 14px', background: 'rgba(255,95,87,.12)', borderBottom: `1px solid ${ROOD}`, fontSize: 13 }}>{fout} Wat je ziet kan verouderd zijn.</div>}
      {stand?.aan && dienst?.stand === 'kwijt' && (
        <div role="alert" data-mediadienst="kwijt" style={{ padding: '8px 14px', background: 'rgba(255,95,87,.12)', borderBottom: `1px solid ${ROOD}`, fontSize: 13 }}>
          {ms('videocam_off', 16, { verticalAlign: -3, marginRight: 6 })}
          <b>Beeld kwijt.</b> {dienst.uitleg}{dienst.sinds ? ` Laatst gezien om ${tijd(dienst.sinds)} (${geleden(dienst.sinds)}).` : ''} Gebruik de portofoon.
        </div>
      )}
      {stand?.aan && dienst?.stand === 'ok' && dienst.schijf === 'krap' && (
        <div data-schijf="krap" role="alert" style={{ padding: '8px 14px', background: 'rgba(255,95,87,.12)', borderBottom: `1px solid ${ROOD}`, fontSize: 13 }}>
          De schijf van de beeldserver is bijna vol: nieuw beeld wordt mogelijk niet opgeslagen en terugspoelen wordt korter.
        </div>
      )}
      {nieuwLive.map(b => (
        <div key={b.id} role="alert" data-beeld-nieuw={b.naam} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', background: 'rgba(242,179,61,.12)', borderBottom: `1px solid ${GOUD}`, fontSize: 14 }}>
          {ms(SOORTICOON[b.soort], 18, { color: GOUD })}
          <span style={{ flex: 1 }}><b>{b.naam} live</b>{wie(b) ? `, ${wie(b)}` : ''}{b.positie ? ` (${b.positie})` : ''} · sinds {b.liveSinds ? tijd(b.liveSinds) : '…'}</span>
          <button disabled={!kanKijken} onClick={() => bekijk(b.id)} style={knop(true)}>Bekijk</button>
        </div>
      ))}

      {muur && pid && <div style={{ padding: '6px 10px 0' }}><BoloStrook project={pid} muur /></div>}
      {/* Op een telefoon (mobiele meldkamer) schuiven opnames en zoeken onder het beeld. */}
      <main data-muur={muur} style={{ padding: muur ? 10 : 'clamp(8px, 2vw, 16px)', display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        <section aria-label="Beeld" style={{ ...paneel, flex: '3 1 560px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ ...KOP, flex: 1 }}>Beeld{bronnen.length ? ` · ${bronnen.filter(b => b.live && b.aan).length} van ${bronnen.length} live` : ''}</div>
            {!muur && uitgezet > 0 && <span data-uitgezet={uitgezet} style={{ fontSize: 12, color: GRIJS }}>{uitgezet} {uitgezet === 1 ? 'camera staat' : "camera's staan"} uit in {naarBediening}</span>}
          </div>
          {!stand ? <div style={{ color: GRIJS, fontSize: 13 }}>{fout ? '' : 'Laden…'}</div>
            : !stand.aan ? <div data-beeld-uit style={{ color: GRIJS, fontSize: 13 }}>Camerabeeld staat uit voor dit evenement. Zet het aan in {naarBediening}; tot dan weigert de mediadienst zenden en kijken.</div>
            : !stand.project.actief ? <div style={{ color: GRIJS, fontSize: 13 }}>Dit evenement staat niet op Actief. Beeld kan alleen tijdens een lopend evenement.</div>
            : dienst?.stand === 'niet ingesteld' ? <div data-mediadienst="niet ingesteld" style={{ color: GOUD, fontSize: 13 }}>{dienst.uitleg} Tot dan is hier geen beeld; de rest van SAK werkt gewoon.</div>
            : bronnen.length === 0 ? (
              <div data-beeld-leeg style={{ color: GRIJS, fontSize: 13, display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
                Nog geen camera's of bodycams voor dit evenement.
                {!muur && <button onClick={() => setToevoegen(true)} style={knop(true)}>Camera toevoegen</button>}
              </div>)
            : (
              <>
                {groot && bronnen.some(b => b.id === groot) && (
                  <Tegel b={bronnen.find(b => b.id === groot)!} groot kanKijken={kanKijken} kwijt={dienst?.stand === 'kwijt'} kijken={open.has(groot)} gezien={gezien.get(groot)?.tijd}
                    zetKijken={k => setOpen(s => { const n = new Set(s); if (k) n.add(groot); else n.delete(groot); return n; })}
                    klein={() => setGroot(null)} />
                )}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 10 }}>
                  {bronnen.filter(b => b.id !== groot && b.live && b.aan).map(b => (
                    <Tegel key={b.id} b={b} kanKijken={kanKijken} kwijt={dienst?.stand === 'kwijt'} kijken={open.has(b.id)} gezien={gezien.get(b.id)?.tijd} groter={() => setGroot(b.id)}
                      zetKijken={k => setOpen(s => { const n = new Set(s); if (k) n.add(b.id); else n.delete(b.id); return n; })} />
                  ))}
                </div>
                {/* Zonder beeld: één regel per camera, in woorden (regel 1), zodat twintig camera's of meer overzichtelijk blijven. */}
                {(() => {
                  const kwijt = dienst?.stand === 'kwijt';
                  const stil = bronnen.filter(b => b.id !== groot && !(b.live && b.aan));
                  if (!stil.length) return null;
                  return (
                    <details data-zonder-beeld={stil.length} open={muur || kwijt || stil.length <= 12} style={{ fontSize: 13 }}>
                      <summary style={{ cursor: 'pointer', color: GRIJS, padding: '4px 0' }}>
                        {kwijt ? 'Overige camera\'s, stand onbekend' : 'Zonder beeld'} · {stil.length} {stil.length === 1 ? 'camera' : "camera's"}{kwijt || bronnen.some(b => b.live && b.aan) ? '' : ': nu zendt niemand'}
                        {/* Ook dichtgeklapt: een camera die niet zendt door een storing is geen rust (regel 2). */}
                        {!kwijt && stil.some(b => kastjeStoring(b)) && <span data-stil-storing style={{ color: ROOD }}> · {stil.filter(b => kastjeStoring(b)).length} met een storing bij het kastje</span>}
                      </summary>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '4px 12px', paddingTop: 4 }}>
                        {stil.map(b => (
                          <div key={b.id} data-tegel={b.naam} data-live={b.live} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 8px', border: '1px solid #1a2026', minWidth: 0 }}>
                            {ms(SOORTICOON[b.soort], 16, { color: GRIJS })}
                            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              <b>{b.naam}</b>{b.positie ? <span style={{ color: GRIJS }}> · {b.positie}</span> : null}
                            </span>
                            {kwijt
                              ? <span data-tegel-stand="stuk" style={{ color: ROOD, fontSize: 12, whiteSpace: 'nowrap' }}>Onbekend: de mediadienst antwoordt niet</span>
                              : !b.aan
                              ? <span data-tegel-stand="uit" title="Uit: deze camera is uitgezet in Bediening. Zenden en live kijken kan niet; opnames blijven te bekijken." style={{ color: GRIJS, fontSize: 12, whiteSpace: 'nowrap' }}>Uit (uitgezet in Bediening)</span>
                              : kastjeStoring(b)
                              ? <span data-tegel-kastje={b.kastje!.online ? 'fout' : 'stil'} title={kastjeStoring(b)!} style={{ color: ROOD, fontSize: 12, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{kastjeStoring(b)}</span>
                              : <span data-tegel-stand="geen beeld" style={{ color: GRIJS, fontSize: 12, whiteSpace: 'nowrap' }}>
                                  {b.soort === 'bodycam' ? 'de bodycam neemt nu niet op' : 'zendt nu niet'}{b.gestopt ? `, sinds ${tijd(b.gestopt).slice(0, 5)}` : ''}
                                </span>}
                          </div>))}
                      </div>
                    </details>
                  );
                })()}
              </>
            )}
          {!muur && <div style={{ fontSize: 12, color: GRIJS }}>
            Geluid alleen van bronnen met "geluid toegestaan", als de zender zelf de microfoon deelt; meeluisteren is een eigen klik. {opslagZin(stand?.opslag)} Elke keer kijken en downloaden staat in het logboek. Alleen beheerder en centralist zien dit.
          </div>}
        </section>

        {!muur && <aside style={{ display: 'flex', flexDirection: 'column', gap: 16, flex: '1 1 320px', minWidth: 0 }}>
          {/* BOLO bovenaan: een treffer vraagt meteen een mens. */}
          {stand && pid && <BoloPaneel key={`bolo-${pid}`} pid={pid} bronnen={bronnen} bediening={bediening} volg={bekijk} opStand={setBolo} />}
          {stand && <OpnamesPaneel bronnen={bronnen} opslag={stand.opslag} bediening={naarBediening} />}
          {stand && pid && <BeeldAi key={`ai-${pid}`} pid={pid} bronnen={bronnen.filter(b => b.ai)} bediening={bediening} />}
        </aside>}
      </main>
      {toevoegen && pid && stand && <CameraToevoegen pid={pid} kan={kanKijken} stand={stand} personeel={personeel}
        sluit={() => setToevoegen(false)} klaar={laad} />}
    </div>
  );
}

// Opnames terugkijken: per camera, compact (de schakelaars staan in Bediening).
function OpnamesPaneel({ bronnen, opslag, bediening }: { bronnen: Bron[]; opslag: Opslag; bediening: JSX.Element }) {
  const [zoek, setZoek] = useState('');
  // Met veel camera's: eerst zoeken (of de live camera's), anders wordt dit een lange lijst.
  const z = zoek.trim().toLowerCase();
  const veel = bronnen.length > 8;
  const lijst = bronnen.filter(b => z ? `${b.naam} ${b.positie} ${b.drager ?? ''} ${b.roepnaam ?? ''}`.toLowerCase().includes(z) : !veel || (b.live && b.aan));
  return (
    <section aria-label="Opnames" style={paneel}>
      <div style={KOP}>Opnames terugkijken</div>
      {!opslag.ingesteld ? <div data-opslag="niet ingesteld" style={{ fontSize: 13, color: GOUD }}>Er is geen objectopslag gekoppeld: SAK bewaart nu geen beeld.</div>
        : !opslag.opslaan ? <div style={{ fontSize: 13, color: GRIJS }}>Opslaan staat uit voor dit evenement (zet het aan in {bediening}). Wat eerder is opgeslagen, staat hieronder.</div>
        : null}
      {opslag.ingesteld && bronnen.length > 0 && <input aria-label="Zoek een camera" value={zoek} onChange={e => setZoek(e.target.value)} placeholder="Zoek camera, plek of drager" style={invoer} />}
      {opslag.ingesteld && (bronnen.length === 0
        ? <div style={{ fontSize: 13, color: GRIJS }}>Nog geen camera's, dus nog geen opnames.</div>
        : lijst.length === 0 ? <div data-opnames-hint style={{ fontSize: 13, color: GRIJS }}>{z ? `Geen camera die past bij "${zoek}".` : `${bronnen.length} camera's, nu geen live: zoek hierboven op naam, plek of drager.`}</div>
        : <>
          {lijst.slice(0, 30).map(b => <OpnameRij key={b.id} b={b} />)}
          {lijst.length > 30 && <div style={{ fontSize: 12, color: GRIJS }}>En nog {lijst.length - 30}: zoek preciezer.</div>}
          {veel && !z && <div style={{ fontSize: 12, color: GRIJS }}>Hier staan de camera's die nu live zijn; zoek voor de andere {bronnen.length - lijst.length}.</div>}
        </>)}
    </section>
  );
}

function OpnameRij({ b }: { b: Bron }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-bron={b.naam} style={{ borderTop: '1px solid #232a31', paddingTop: 6, fontSize: 13, display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ color: b.live && b.aan ? ROOD : GRIJS }}>●</span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <b>{b.naam}</b>
          <span style={{ color: GRIJS }}> · {[SOORTNAAM[b.soort], b.positie].filter(Boolean).join(' · ')}</span>
        </span>
        <button aria-expanded={open} onClick={() => setOpen(x => !x)} style={knop()}>Opnames</button>
      </div>
      {open && <Opnames b={b} />}
    </div>
  );
}

// Camera toevoegen in zo min mogelijk stappen: eerst kiezen hoe, dan één formulier.
type Manier = 'whatsapp' | 'qr' | 'link' | 'kastje' | 'vast';
const MANIEREN: { id: Manier; icoon: string; naam: string; uitleg: string }[] = [
  { id: 'whatsapp', icoon: 'chat', naam: 'Telefoon via WhatsApp', uitleg: 'Stuur iemand een link; die filmt met één tik.' },
  { id: 'qr', icoon: 'qr_code_2', naam: 'QR-code', uitleg: 'Eén code voor meerdere mensen, zonder account.' },
  { id: 'link', icoon: 'smartphone', naam: 'Telefoon met een link', uitleg: 'Een link om te kopiëren of te delen.' },
  { id: 'kastje', icoon: 'router', naam: 'Vaste camera via het kastje', uitleg: 'Reolink, Hikvision, Dahua: vul adres en wachtwoord in, het kastje doet de rest.' },
  { id: 'vast', icoon: 'videocam', naam: 'Camera, bodycam of drone die zelf zendt', uitleg: 'Zendgegevens om in de camera te zetten.' },
];

function CameraToevoegen({ pid, kan, stand, personeel, sluit, klaar }: {
  pid: string; kan: boolean; stand: Stand; personeel: Personeelslid[]; sluit: () => void; klaar: () => void;
}) {
  const [manier, setManier] = useState<Manier | null>(null);
  const [nieuw, setNieuw] = useState<NieuweBron | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') sluit(); };
    addEventListener('keydown', esc); return () => removeEventListener('keydown', esc);
  }, [sluit]);
  async function maak(x: Parameters<typeof beeld.nieuw>[1]) {
    setBezig(true); setFout(null);
    try { setNieuw(await beeld.nieuw(pid, x)); klaar(); } catch (e) { setFout((e as ApiFout).message); } finally { setBezig(false); }
  }
  const waarom = !stand.aan ? 'Camerabeeld staat uit voor dit evenement (zet het aan in Bediening).'
    : !stand.project.actief ? 'Dit evenement staat niet op Actief.'
    : stand.mediadienst.stand !== 'ok' ? 'De mediadienst is niet verbonden.' : null;
  return (
    <div onClick={e => { if (e.target === e.currentTarget) sluit(); }}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.6)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 'clamp(0px, 4vh, 48px) 8px', zIndex: 50, overflowY: 'auto' }}>
      <div role="dialog" aria-modal="true" aria-label="Camera toevoegen" data-toevoegen
        style={{ ...paneel, width: 'min(560px, 100%)', boxShadow: '0 10px 40px rgba(0,0,0,.5)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {manier && !nieuw && <button aria-label="Terug" onClick={() => { setManier(null); setFout(null); }} style={knop()}>{ms('arrow_back', 16)}</button>}
          <div style={{ ...KOP, flex: 1 }}>{manier ? MANIEREN.find(m => m.id === manier)!.naam : 'Camera toevoegen'}</div>
          <button aria-label="Sluiten" onClick={sluit} style={knop()}>{ms('close', 16)}</button>
        </div>
        {waarom && <div data-toevoegen-kan="niet" style={{ fontSize: 13, color: GOUD }}>{waarom} Je kunt een camera wel alvast toevoegen; zenden lukt pas als dit in orde is.</div>}
        {!manier ? (
          <div role="list" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 8 }}>
            {MANIEREN.map(m => (
              <button role="listitem" key={m.id} data-manier={m.id} onClick={() => setManier(m.id)}
                style={{ ...knop(), whiteSpace: 'normal', textAlign: 'left', padding: 12, display: 'flex', gap: 10, alignItems: 'flex-start', color: '#e6e9ec' }}>
                {ms(m.icoon, 22, { color: GOUD })}
                <span><b style={{ display: 'block' }}>{m.naam}</b><span style={{ fontSize: 12, color: GRIJS }}>{m.uitleg}</span></span>
              </button>))}
          </div>
        ) : manier === 'whatsapp' ? <CameraVragen pid={pid} kan={kan} klaar={klaar} los />
          : manier === 'qr' ? <CameraQrPaneel pid={pid} kan={kan} klaar={klaar} los />
          : manier === 'kastje' ? <KastjeCamera pid={pid} klaar={klaar} sluit={sluit} />
          : nieuw ? <Zendgegevens n={nieuw} sluit={sluit} />
          : <NieuweBronForm key={manier} personeel={personeel} bezig={bezig} maak={maak} alleen={manier === 'link' ? 'telefoon' : undefined} />}
        {fout && <div role="alert" style={{ fontSize: 13, color: ROOD }}>{fout}</div>}
        <div style={{ fontSize: 12, color: GRIJS }}>Aan of uit, geluid en AI per camera zet je daarna in Bediening. Hang borden of een QR-code bij de ingang, draag een bodycam zichtbaar en zeg bij het starten dat er gefilmd wordt.</div>
      </div>
    </div>
  );
}

function Tegel({ b, groot, kanKijken, kwijt, kijken, zetKijken, groter, klein, gezien }: {
  b: Bron; groot?: boolean; kanKijken: boolean; kwijt: boolean; kijken: boolean; zetKijken: (k: boolean) => void; groter?: () => void; klein?: () => void;
  gezien?: string;   // BOLO: hier is iemand mogelijk gezien, om deze tijd
}) {
  const goud = (b.live && !b.gezien && b.soort !== 'vast') || !!gezien;
  return (
    <div data-tegel={b.naam} data-live={b.live} style={{ border: `1px solid ${goud ? GOUD : '#232a31'}`, background: '#0a0c0e', display: 'flex', flexDirection: 'column', minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 8px', fontSize: 13 }}>
        {ms(SOORTICOON[b.soort], 16, { color: b.live ? ROOD : GRIJS })}
        <b style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.naam}</b>
        {b.live && b.aan && !kwijt && <span style={{ color: ROOD, font: "700 11px 'JetBrains Mono',monospace" }}>LIVE</span>}
        {b.opslag === 'ok' && <span data-opslag="ok" title="Wordt opgeslagen" style={{ color: GROEN, font: "700 11px 'JetBrains Mono',monospace" }}>REC</span>}
        {groter && <button aria-label={`${b.naam} groot`} onClick={groter} style={knop()}>{ms('open_in_full', 14)}</button>}
        {klein && <button aria-label={`${b.naam} klein`} onClick={klein} style={knop()}>{ms('close_fullscreen', 14)}</button>}
      </div>
      {gezien && <div data-tegel-bolo style={{ padding: '2px 8px 6px', fontSize: 12, color: GOUD }}>{ms('person_search', 14, { verticalAlign: -2, marginRight: 4 })}BOLO: mogelijk gezien om {tijd(gezien)}</div>}
      <div style={{ aspectRatio: '16 / 9', background: '#000', position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', maxHeight: groot ? '60vh' : undefined }}>
        {kwijt ? (
          // Zonder mediadienst weet SAK niet of deze bron zendt: dat zeggen, niet "geen beeld".
          <span data-tegel-stand="stuk" style={{ color: ROOD, fontSize: 13, padding: 10, textAlign: 'center' }}>
            Onbekend: de mediadienst antwoordt niet, dus SAK weet niet of deze bron zendt.
          </span>
        ) : !b.aan ? (
          <span data-tegel-stand="uit" style={{ color: GRIJS, fontSize: 13, padding: 10, textAlign: 'center' }}>
            Uit: deze camera is uitgezet in Bediening. Zenden en live kijken kan niet; opnames blijven te bekijken.
          </span>
        ) : !b.live ? (
          <span data-tegel-stand="geen beeld" style={{ color: GRIJS, fontSize: 13, padding: 10, textAlign: 'center' }}>
            Geen beeld: {b.soort === 'bodycam' ? 'de bodycam neemt nu niet op' : 'deze bron zendt nu niet'}{b.gestopt ? ` (gestopt om ${tijd(b.gestopt)})` : ''}.
            {/* Via het kastje: zeg waarom, een storing mag er niet uitzien als rust (regel 2). */}
            {b.kastje && !b.kastje.online && <span data-tegel-kastje="stil" style={{ display: 'block', color: ROOD, marginTop: 4 }}>{kastjeNaam(b.kastje.naam)} {b.kastje.gezien ? `is stil sinds ${tijd(b.kastje.gezien)}` : 'is nog nooit verbonden'}.</span>}
            {b.kastje?.online && b.kastjeStand?.stand === 'fout' && <span data-tegel-kastje="fout" style={{ display: 'block', color: ROOD, marginTop: 4 }}>Het kastje krijgt geen beeld van de camera: {b.kastjeStand.fout}</span>}
          </span>
        ) : !kanKijken ? <span style={{ color: GRIJS, fontSize: 13 }}>Kijken kan nu niet.</span>
          : kijken ? <Speler b={b} />
          : <button onClick={() => zetKijken(true)} style={knop(true)}>{ms('play_arrow', 16, { verticalAlign: -3 })} Kijken</button>}
      </div>
      {b.opslag === 'stokt' && !kwijt && (
        <div data-opslag="stokt" role="alert" style={{ padding: '4px 8px', fontSize: 12, background: 'rgba(255,95,87,.15)', color: ROOD, borderTop: `1px solid ${ROOD}` }}>
          Opslaan stokt: al een paar minuten geen nieuw stuk bewaard. Live kijken werkt, maar dit beeld wordt nu mogelijk niet opgeslagen.
        </div>
      )}
      <div style={{ padding: '4px 8px', fontSize: 12, color: GRIJS, display: 'flex', gap: 6 }}>
        <span style={{ flex: 1 }}>{[SOORTNAAM[b.soort], wie(b), b.positie].filter(Boolean).join(' · ')}</span>
        {b.live && kijken && <button onClick={() => zetKijken(false)} style={{ ...knop(), padding: '0 6px', fontSize: 12 }}>Stop kijken</button>}
      </div>
    </div>
  );
}

/** Eén verbinding met de mediadienst. Staat het beeld 5 s stil, dan zegt de tegel dat. */
// Terugspoelen tijdens live (Boaz 24-12-2026: "tijdens de live opname terug te spoelen en dan weer
// vooruit te spoelen naar het live moment"). Het live beeld stopt even in deze tegel; de bron zendt door
// en het opnemen loopt gewoon door. De beeldserver houdt het laatste uur op zijn schijf (playback).
function Speler({ b }: { b: Bron }) {
  const [terug, setTerug] = useState<number | null>(null);     // seconden terug vanaf "nu", of live
  const [keuze, setKeuze] = useState(false);
  const knoppen = (
    <div style={{ position: 'absolute', right: 6, bottom: 6, display: 'flex', gap: 4, fontSize: 12 }}>
      {keuze && [30, 120, 600, 1800].map(sec => (
        <button key={sec} onClick={() => { setTerug(sec); setKeuze(false); }} style={{ ...knop(), background: 'rgba(10,12,14,.85)' }}>
          {sec < 60 ? `${sec} s` : `${sec / 60} min`}
        </button>))}
      <button aria-expanded={keuze} onClick={() => setKeuze(k => !k)} style={{ ...knop(), background: 'rgba(10,12,14,.85)', display: 'flex', alignItems: 'center', gap: 4 }}>
        {ms('replay', 15)}Terugspoelen
      </button>
    </div>
  );
  if (terug !== null) return <TerugSpeler key={terug} b={b} sec={terug} kies={sec => setTerug(sec)} live={() => setTerug(null)} />;
  return <><LiveSpeler b={b} />{knoppen}</>;
}

function TerugSpeler({ b, sec, kies, live }: { b: Bron; sec: number; kies: (sec: number) => void; live: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [begin] = useState(() => new Date(Date.now() - sec * 1000));
  const [pos, setPos] = useState(0), [speelt, setSpeelt] = useState(true);
  const [fout, setFout] = useState<string | null>(null);
  const [hoorbaar, setHoorbaar] = useState(false);
  useEffect(() => {
    beeld.kijken(b.id).then(k => {
      const q = new URLSearchParams({ path: k.pad, start: begin.toISOString(), duration: String(sec + 5), format: 'mp4', sleutel: k.sleutel });
      setSrc(`${k.terug}/get?${q}`);
    }).catch((e: ApiFout) => setFout(e.message));
  }, [b.id, begin, sec]);
  useEffect(() => { if (video.current) video.current.muted = !hoorbaar; }, [hoorbaar]);
  const v = video.current;
  const duur = v && Number.isFinite(v.duration) ? v.duration : sec;
  const spring = (d: number) => { if (v) v.currentTime = Math.max(0, Math.min(duur - 0.5, v.currentTime + d)); };
  const tijdstip = new Date(begin.getTime() + pos * 1000);
  return (
    <>
      {src && <video ref={video} src={src} autoPlay muted playsInline data-terug-video
        onTimeUpdate={e => setPos(e.currentTarget.currentTime)} onPlay={() => setSpeelt(true)} onPause={() => setSpeelt(false)}
        onEnded={live}
        onError={() => setFout('dit stuk staat niet (meer) op de beeldserver; ouder beeld vind je bij Opnames')}
        style={{ width: '100%', height: '100%', objectFit: 'contain' }} aria-label={`Teruggespoeld beeld van ${b.naam}`} />}
      <div data-terug style={{ position: 'absolute', left: 6, top: 6, background: 'rgba(10,12,14,.85)', color: GOUD, padding: '3px 6px', fontSize: 12, fontFamily: "'JetBrains Mono',monospace" }}>
        Teruggespoeld · {tijd(tijdstip.toISOString())}
      </div>
      <div style={{ position: 'absolute', left: 6, right: 6, bottom: 6, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
        <input aria-label="Positie" type="range" min={0} max={Math.max(1, duur)} step={0.5} value={pos}
          onChange={e => { if (v) v.currentTime = Number(e.target.value); }} style={{ width: '100%' }} />
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
          <button onClick={() => spring(-10)} style={{ ...knop(), background: 'rgba(10,12,14,.85)' }}>−10 s</button>
          <button onClick={() => (speelt ? v?.pause() : v?.play())} style={{ ...knop(), background: 'rgba(10,12,14,.85)' }}>{speelt ? 'Pauze' : 'Afspelen'}</button>
          <button onClick={() => spring(10)} style={{ ...knop(), background: 'rgba(10,12,14,.85)' }}>+10 s</button>
          {sec < 1800 && <button onClick={() => kies(Math.min(1800, sec * 4))} style={{ ...knop(), background: 'rgba(10,12,14,.85)' }}>Verder terug</button>}
          {b.geluid && <button aria-pressed={hoorbaar} onClick={() => (hoorbaar ? setHoorbaar(false) : beeld.luisteren(b.id).then(() => setHoorbaar(true)).catch((e: ApiFout) => setFout(e.message)))}
            style={{ ...knop(hoorbaar, GROEN), background: hoorbaar ? GROEN : 'rgba(10,12,14,.85)' }}>{hoorbaar ? 'Geluid uit' : 'Luister mee'}</button>}
          <span style={{ flex: 1 }} />
          <button data-naar-live onClick={live} style={{ ...knop(true, ROOD), display: 'flex', alignItems: 'center', gap: 4 }}>{ms('fiber_manual_record', 13)}Naar live</button>
        </div>
      </div>
      {fout && <div role="alert" data-terug-fout style={{ position: 'absolute', inset: 0, background: 'rgba(10,12,14,.85)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 10, textAlign: 'center', fontSize: 13 }}>
        <b style={{ color: ROOD }}>Terugspoelen lukt niet</b><span style={{ color: '#c3cad1' }}>{fout}.</span>
        <button onClick={live} style={knop(true)}>Naar live</button>
      </div>}
    </>
  );
}

function LiveSpeler({ b }: { b: Bron }) {
  const video = useRef<HTMLVideoElement>(null);
  const [stuk, setStuk] = useState<{ sinds: string; waarom: string } | null>(null);
  const [poging, setPoging] = useState(0);
  // Geluid: standaard stil. Aanzetten is een eigen klik, en staat in het logboek.
  const [hoorbaar, setHoorbaar] = useState(false);
  const [metGeluid, setMetGeluid] = useState<boolean | null>(null);   // null: nog niet bekend
  const [geluidFout, setGeluidFout] = useState<string | null>(null);
  useEffect(() => {
    let pc: RTCPeerConnection | null = null, weg = false, laatst = Date.now(), vorige = -1;
    const kapot = (waarom: string) => { if (!weg) setStuk(s => s ?? { sinds: new Date(laatst).toISOString(), waarom }); };
    (async () => {
      try {
        const k = await beeld.kijken(b.id);
        if (weg || !video.current) return;
        pc = await kijk(k.whep, k.sleutel, video.current, k.geluid);
        pc.onconnectionstatechange = () => { if (pc && ['failed', 'disconnected', 'closed'].includes(pc.connectionState)) kapot('de verbinding met de mediadienst viel weg'); };
      } catch (e) { kapot((e as Error).message); }
    })();
    const t = setInterval(() => {
      const v = video.current;
      if (v && v.currentTime !== vorige) {
        vorige = v.currentTime; laatst = Date.now();
        if (v.currentTime > 0) { setStuk(null); setMetGeluid(((v.srcObject as MediaStream | null)?.getAudioTracks().length ?? 0) > 0); }
      }
      else if (Date.now() - laatst > STIL_MS) kapot('er komt geen nieuw beeld binnen');
    }, 1000);
    return () => { weg = true; clearInterval(t); pc?.close(); };
  }, [b.id, poging]);
  useEffect(() => { if (video.current) video.current.muted = !hoorbaar; }, [hoorbaar]);
  async function zetGeluid(aan: boolean) {
    setGeluidFout(null);
    if (!aan) { setHoorbaar(false); return; }
    try { await beeld.luisteren(b.id); setHoorbaar(true); } catch (e) { setGeluidFout((e as ApiFout).message); }
  }
  return (
    <>
      <video ref={video} autoPlay muted playsInline style={{ width: '100%', height: '100%', objectFit: 'contain' }} aria-label={`Beeld van ${b.naam}`} />
      {b.geluid && metGeluid !== null && !stuk && (
        <div data-geluid={metGeluid ? (hoorbaar ? 'aan' : 'stil') : 'geen'} style={{ position: 'absolute', left: 6, bottom: 6, display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
          {metGeluid
            ? <button aria-pressed={hoorbaar} onClick={() => zetGeluid(!hoorbaar)} style={{ ...knop(hoorbaar, GROEN), background: hoorbaar ? GROEN : 'rgba(10,12,14,.8)', display: 'flex', alignItems: 'center', gap: 4 }}>
                {ms(hoorbaar ? 'volume_up' : 'volume_off', 15)}{hoorbaar ? 'Geluid uit' : 'Luister mee'}
              </button>
            : <span style={{ background: 'rgba(10,12,14,.8)', color: GRIJS, padding: '3px 6px' }}>{ms('mic_off', 13, { verticalAlign: -2, marginRight: 4 })}De zender deelt geen microfoon</span>}
          {geluidFout && <span role="alert" style={{ color: ROOD, background: 'rgba(10,12,14,.8)', padding: '3px 6px' }}>{geluidFout}</span>}
        </div>
      )}
      {stuk && (
        <div data-tegel-stand="stuk" role="alert" style={{ position: 'absolute', inset: 0, background: 'rgba(10,12,14,.85)', border: `2px solid ${ROOD}`, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 10, textAlign: 'center', fontSize: 13 }}>
          <b style={{ color: ROOD }}>Beeld kwijt sinds {tijd(stuk.sinds)}</b>
          <span style={{ color: '#c3cad1' }}>{stuk.waarom}.</span>
          <button onClick={() => { setStuk(null); setPoging(p => p + 1); }} style={knop()}>Opnieuw verbinden</button>
        </div>
      )}
    </>
  );
}

function NieuweBronForm({ personeel, bezig, maak, alleen }: {
  personeel: Personeelslid[]; bezig: boolean; maak: (x: { naam: string; soort: Soort; positie: string; dragerId: string | null; geluid: boolean }) => void;
  alleen?: 'telefoon';
}) {
  const [naam, setNaam] = useState(''), [soort, setSoort] = useState<Soort>(alleen ?? 'bodycam'), [positie, setPositie] = useState(''), [drager, setDrager] = useState('');
  const [geluid, setGeluid] = useState(alleen === 'telefoon');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', gap: 6 }}>
        {!alleen && <select aria-label="Soort bron" value={soort} onChange={e => { setSoort(e.target.value as Soort); setGeluid(false); }} style={{ ...invoer, width: 'auto' }}>
          {(['vast', 'bodycam', 'drone'] as Soort[]).map(s => <option key={s} value={s}>{SOORTNAAM[s]}</option>)}
        </select>}
        <input aria-label="Naam nieuwe bron" value={naam} onChange={e => setNaam(e.target.value)} placeholder={soort === 'bodycam' ? 'Bijv. Bodycam B-07' : soort === 'telefoon' ? 'Naam (staat op de tegel), bijv. Telefoon Mo' : 'Bijv. Ingang Breestraat'} style={invoer} />
      </div>
      <input aria-label="Positie" value={positie} onChange={e => setPositie(e.target.value)} placeholder="Positie (bijv. Podium A, linkerkant)" style={invoer} />
      {soort !== 'vast' && (
        <select aria-label="Drager" value={drager} onChange={e => setDrager(e.target.value)} style={invoer}>
          <option value="">Geen vaste drager</option>
          {personeel.map(p => <option key={p.id} value={p.id}>{p.roepnaam ? `${p.roepnaam} · ` : ''}{p.naam}</option>)}
        </select>
      )}
      <GeluidKeuze aan={geluid} zet={setGeluid} soort={soort} />
      <button disabled={bezig || !naam.trim()} style={knop(true)}
        onClick={() => { maak({ naam, soort, positie, dragerId: drager || null, geluid }); setNaam(''); setPositie(''); setDrager(''); }}>Bron toevoegen</button>
    </div>
  );
}

function Zendgegevens({ n, sluit }: { n: NieuweBron; sluit: () => void }) {
  // De sleutel staat achter # in de link: die gaat nooit mee naar een server of in een log.
  const telefoon = n.zenden.whip ? `${location.origin}/sak/beeld/zenden#${new URLSearchParams({ naam: n.naam, whip: n.zenden.whip, sleutel: n.sleutel })}` : null;
  const regel = (label: string, x?: string) => x && (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <span style={{ color: GRIJS }}>{label}</span>
      <code style={{ font: "12px 'JetBrains Mono',monospace", wordBreak: 'break-all', background: '#0a0c0e', padding: 6 }}>{x}</code>
    </div>
  );
  const [gekopieerd, setGekopieerd] = useState(false);
  // Een telefoon heeft alleen de link nodig (Boaz zag bij de test vijf adressen en had er één nodig).
  if (n.soort === 'telefoon' && telefoon) return (
    <div data-zendgegevens style={{ border: `1px solid ${GOUD}`, padding: 10, fontSize: 13, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <b>Link voor {n.naam}</b>
      <span style={{ color: GRIJS }}>Stuur deze link naar de telefoon die gaat filmen. Hij werkt zonder inloggen; je ziet hem maar één keer.</span>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button onClick={() => navigator.clipboard?.writeText(telefoon).then(() => setGekopieerd(true)).catch(() => {})} style={knop(true)}>{gekopieerd ? 'Gekopieerd' : 'Kopieer link'}</button>
        {'share' in navigator && <button onClick={() => navigator.share({ title: `SAK · ${n.naam}`, url: telefoon }).catch(() => {})} style={knop()}>Delen…</button>}
        <a href={telefoon} target="_blank" rel="noreferrer" style={{ ...knop(), textDecoration: 'none' }}>Telefoon als camera: open hier</a>
      </div>
      <span style={{ color: GRIJS }}>Heeft iemand een personeelsaccount, dan is geen link nodig: in de app staat de knop "Live met geluid" of "Live zonder geluid".</span>
      <details style={{ color: GRIJS }}>
        <summary style={{ cursor: 'pointer' }}>Sleutel en andere adressen</summary>
        {regel('Sleutel', n.sleutel)}
        {regel('WHIP (WebRTC, versleuteld)', n.zenden.whip)}
      </details>
      <button onClick={sluit} style={knop()}>Klaar</button>
    </div>
  );
  return (
    <div data-zendgegevens style={{ border: `1px solid ${GOUD}`, padding: 10, fontSize: 13, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <b>Zendgegevens voor {n.naam}</b>
      <span style={{ color: GRIJS }}>Je ziet de sleutel maar één keer. Zet hem in de camera of op het kastje en sluit dit dan.</span>
      {regel('Sleutel', n.sleutel)}
      {!n.zenden.whip && <span style={{ color: GOUD }}>Er is nog geen mediadienst gekoppeld, dus nog geen adres om naar te zenden. De sleutel blijft geldig.</span>}
      {regel('RTSP (camera of kastje, onversleuteld: alleen op een eigen netwerk)', n.zenden.rtsp)}
      {regel('SRT (onversleuteld)', n.zenden.srt)}
      {regel('RTMP (onversleuteld)', n.zenden.rtmp)}
      {regel('WHIP (WebRTC, versleuteld)', n.zenden.whip)}
      {telefoon && <a href={telefoon} target="_blank" rel="noreferrer" style={{ color: GOUD }}>Telefoon als camera: open deze link op de telefoon</a>}
      <button onClick={sluit} style={knop(true)}>Ik heb hem opgeslagen</button>
    </div>
  );
}

function opslagZin(o?: Opslag) {
  if (!o) return '';
  if (!o.ingesteld) return 'Er is geen opslag gekoppeld: SAK bewaart nu geen beeld.';
  if (!o.opslaan) return 'Opslaan staat uit voor dit evenement: beeld is alleen live te zien.';
  return `Beeld wordt opgeslagen: ${o.bewaarDagen} dagen, bij een melding ${o.meldingDagen} dagen, daarna automatisch verwijderd.`;
}

const datum = (iso: string) => new Date(iso).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' });
const mb = (b: number) => b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : `${Math.max(1, Math.round(b / 1e3))} kB`;

// Termijn per evenement (cijferfilter: DOM meteen gelijktrekken, zie CLAUDE.md). Geldt voor nieuwe opnames; wat er staat houdt zijn termijn.
export function OpslagPaneel({ o, pid, bezig, zet }: { o: Opslag; pid: string; bezig: boolean; zet: (x: Omit<Opslag, 'ingesteld'>) => void }) {
  const beheerder = useSessie().gebruiker?.rollen.sak === 'beheerder';
  const [opslaan, setOpslaan] = useState(o.opslaan);
  const [dagen, setDagen] = useState(String(o.bewaarDagen)), [mdagen, setMdagen] = useState(String(o.meldingDagen));
  const d = Number(dagen), md = Number(mdagen);
  const geldig = Number.isInteger(d) && Number.isInteger(md) && d >= 1 && d <= 365 && md >= d && md <= 365;
  const gewijzigd = opslaan !== o.opslaan || d !== o.bewaarDagen || md !== o.meldingDagen;
  return (
    <section aria-label="Beeld opslaan" style={paneel}>
      <div style={KOP}>Beeld opslaan</div>
      {!o.ingesteld
        ? <div data-opslag="niet ingesteld" style={{ fontSize: 13, color: GOUD }}>Er is geen objectopslag gekoppeld (BEELD_S3_… op de server). Tot dan bewaart SAK geen beeld; live kijken werkt wel.</div>
        : <>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, cursor: 'pointer' }}>
            <input type="checkbox" checked={opslaan} onChange={e => setOpslaan(e.target.checked)} />
            Beeld van dit evenement opslaan
          </label>
          <label style={{ display: 'grid', gridTemplateColumns: '1fr 70px', alignItems: 'center', gap: 8, fontSize: 13 }}>
            Gewoon beeld bewaren (dagen)
            <input aria-label="Bewaartermijn in dagen" inputMode="numeric" value={dagen} onChange={e => { e.target.value = e.target.value.replace(/\D/g, ''); setDagen(e.target.value); }} style={invoer} />
          </label>
          <label style={{ display: 'grid', gridTemplateColumns: '1fr 70px', alignItems: 'center', gap: 8, fontSize: 13 }}>
            Beeld bij een melding (dagen)
            <input aria-label="Bewaartermijn bij een melding in dagen" inputMode="numeric" value={mdagen} onChange={e => { e.target.value = e.target.value.replace(/\D/g, ''); setMdagen(e.target.value); }} style={invoer} />
          </label>
          {!geldig && <div style={{ fontSize: 12, color: ROOD }}>Tussen 1 en 365 dagen, en beeld bij een melding minstens zo lang als gewoon beeld.</div>}
          {gewijzigd && <button disabled={bezig || !geldig} onClick={() => zet({ opslaan, bewaarDagen: d, meldingDagen: md })} style={knop(true, GROEN)}>Termijn opslaan</button>}
          <div style={{ fontSize: 12, color: GRIJS }}>Standaard 90 dagen. De AP houdt vier weken aan tenzij er iets gebeurd is; leg een langere termijn vast in de DPIA. Na de termijn verwijdert SAK het beeld, ook uit de opslag. Een nieuwe termijn geldt voor nieuwe opnames.</div>
          {beheerder && <WisAlles wat="al het beeld van dit evenement" doe={() => beeld.wisEvenement(pid)} klaar={() => undefined} />}
        </>}
    </section>
  );
}

// Opnames van een bron: per minuut, nieuwste boven. Drie standen (regel 2): laden, leeg, stuk.
function Opnames({ b }: { b: Bron }) {
  const beheerder = useSessie().gebruiker?.rollen.sak === 'beheerder';
  const [wis, setWis] = useState<{ id: string; melding: boolean } | null>(null);
  const [lijst, setLijst] = useState<Opname[] | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState<string | null>(null);
  const [kijk, setKijk] = useState<string | null>(null);
  const laad = useCallback(() => beeld.opnames(b.id).then(x => { setLijst(x.opnames); setFout(null); }).catch((e: ApiFout) => setFout(e.message)), [b.id]);
  useEffect(() => { laad(); const t = setInterval(laad, 15000); return () => clearInterval(t); }, [laad]);
  if (fout) return <div role="alert" data-opnames="stuk" style={{ color: ROOD, fontSize: 12 }}>Opnames niet op te halen: {fout}</div>;
  if (!lijst) return <div style={{ color: GRIJS, fontSize: 12 }}>Opnames laden…</div>;
  const wisAlles = beheerder && <WisAlles key="wis-alles" wat={`al het beeld van ${b.naam}`} doe={() => beeld.wisBron(b.id)} klaar={laad} />;
  if (lijst.length === 0) return (<>
    <div data-opnames="leeg" style={{ color: GRIJS, fontSize: 12 }}>Geen opnames van {b.naam}. Beeld wordt per minuut bewaard zodra deze bron zendt en opslaan aan staat.</div>
    {wisAlles}
  </>);
  const gekozen = lijst.find(o => o.id === kijk && o.stand === 'klaar');
  return (<>
    {gekozen && <Afspelen key={gekozen.id} src={beeld.bekijk(gekozen.id)} opname={gekozen.id} bron={b.id} begin={gekozen.begin} naam={`${b.naam}, ${datum(gekozen.begin)} ${tijd(gekozen.begin)}`} />}
    <div data-opnames={b.naam} style={{ display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 260, overflowY: 'auto', fontSize: 12 }}>
      {lijst.map(o => (
        <div key={o.id} data-opname={o.stand} data-id={o.id} style={{ display: 'grid', gridTemplateColumns: beheerder ? 'auto 1fr auto auto auto auto' : 'auto 1fr auto auto auto', rowGap: 4, gap: 8, alignItems: 'center', padding: '3px 0', borderTop: '1px solid #1a2026' }}>
          <span style={{ fontFamily: "'JetBrains Mono',monospace" }}>{datum(o.begin)} {tijd(o.begin)}</span>
          <span style={{ color: o.stand === 'mislukt' ? ROOD : GRIJS }}>
            {o.stand === 'klaar' ? `${Math.round(o.duurMs / 1000)} s · ${mb(o.bytes)}` : o.stand === 'upload' ? 'wordt opgeslagen…' : 'opslaan mislukt'}
            {' · '}tot {datum(o.bewarenTot)}{o.meldingNummer ? ` · melding ${o.meldingNummer}` : ''}
          </span>
          {o.stand === 'klaar'
            ? <button data-bekijk-opname aria-pressed={kijk === o.id} onClick={() => setKijk(k => k === o.id ? null : o.id)} style={knop(kijk !== o.id)}>{kijk === o.id ? 'Sluit' : 'Bekijk'}</button>
            : <span />}
          {o.stand === 'klaar' ? <a href={beeld.download(o.id)} download style={{ ...knop(), textDecoration: 'none' }}>Download</a> : <span />}
          <button disabled={bezig === o.id || o.stand === 'mislukt'} title="Bewaren met de termijn voor beeld bij een melding"
            onClick={() => { setBezig(o.id); beeld.bewaren(o.id).then(n => setLijst(l => l?.map(x => x.id === n.id ? n : x) ?? l)).catch((e: ApiFout) => setFout(e.message)).finally(() => setBezig(null)); }}
            style={knop()}>Langer bewaren</button>
          {beheerder && (o.stand === 'klaar'
            ? <button data-wis-opname onClick={() => setWis({ id: o.id, melding: !!o.meldingId })} style={knop()}>Wis…</button>
            : <span />)}
          {wis?.id === o.id && (
            <div data-wis-vraag role="alertdialog" aria-label="Opname wissen" style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: 6, border: `1px solid ${ROOD}`, borderRadius: 6 }}>
              <span style={{ flex: 1, color: '#e6e9ec' }}>
                {wis.melding
                  ? <><b style={{ color: ROOD }}>Deze opname hangt aan melding {o.meldingNummer}.</b> Weet je zeker dat hij toch weg moet? Dat is niet terug te draaien.</>
                  : <>Deze minuut beeld van {datum(o.begin)} {tijd(o.begin)} wissen? Dat is niet terug te draaien. Het logboek legt vast dat jij het deed.</>}
              </span>
              <button disabled={bezig === o.id} style={knop(true, ROOD)} onClick={() => {
                setBezig(o.id);
                beeld.wisOpname(o.id, wis.melding).then(() => { setWis(null); setLijst(l => l?.filter(x => x.id !== o.id) ?? l); })
                  .catch((e: ApiFout) => setFout(e.message)).finally(() => setBezig(null));
              }}>{wis.melding ? 'Toch wissen' : 'Ja, wissen'}</button>
              <button onClick={() => setWis(null)} style={knop()}>Nee</button>
            </div>
          )}
        </div>
      ))}
    </div>
    <Knippen b={b} lijst={lijst} />
    {wisAlles}
  </>);
}

/** Grote wisactie (camera of evenement): alleen de beheerder, met een bevestiging. Beeld bij een melding blijft. */
function WisAlles({ wat, doe, klaar }: { wat: string; doe: () => Promise<Gewist>; klaar: () => void }) {
  const [vraag, setVraag] = useState(false);
  const [bezig, setBezig] = useState(false);
  const [uit, setUit] = useState<string | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  return (
    <div data-wis-alles={wat} style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
      {!vraag
        ? <button onClick={() => { setVraag(true); setUit(null); }} style={{ ...knop(), alignSelf: 'flex-start' }}>Wis {wat}…</button>
        : <div role="alertdialog" aria-label={`Wis ${wat}`} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: 6, border: `1px solid ${ROOD}`, borderRadius: 6 }}>
          <span style={{ flex: 1 }}>Wis {wat}, ook knipsels en foto's? Beeld dat aan een melding hangt blijft staan, net als de minuut die nu nog wordt opgeslagen. Dat is niet terug te draaien; het logboek legt vast dat jij het deed.</span>
          <button disabled={bezig} style={knop(true, ROOD)} onClick={() => {
            setBezig(true); setFout(null);
            doe().then(x => {
              setVraag(false);
              setUit(`${x.gewist} ${x.gewist === 1 ? 'minuut' : 'minuten'} beeld gewist${x.knipsels ? ` en ${x.knipsels} knipsel${x.knipsels === 1 ? '' : 's'}` : ''}.`
                + (x.overgeslagenMelding ? ` ${x.overgeslagenMelding} bij een melding ${x.overgeslagenMelding === 1 ? 'is' : 'zijn'} blijven staan.` : ''));
              klaar();
            }).catch((e: ApiFout) => setFout(e.message)).finally(() => setBezig(false));
          }}>Ja, wissen</button>
          <button onClick={() => setVraag(false)} style={knop()}>Nee</button>
        </div>}
      {uit && <div data-gewist style={{ color: GRIJS }}>{uit} Uit de opslag gaat het binnen een paar minuten; terugspoelen kan op de beeldserver nog tot een uur.</div>}
      {fout && <div role="alert" style={{ color: ROOD }}>Wissen mislukt: {fout}</div>}
    </div>
  );
}

// Hele opname, een zelfgekozen stuk of een foto (Boaz 24-12-2026: "de hele video kunnen downloaden.
// een stukje film kunnen selecteren ... en ik moet er foto's uit kunnen halen"). De beeldserver maakt
// het; hier de keuze en de stand. Tijden in Nederlandse tijd, zoals de klok in de meldkamer.
const lokaal = (iso: string) => {
  const d = new Date(iso), t = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${t(d.getMonth() + 1)}-${t(d.getDate())}T${t(d.getHours())}:${t(d.getMinutes())}:${t(d.getSeconds())}`;
};
const einde = (o: Opname) => new Date(new Date(o.begin).getTime() + o.duurMs).toISOString();

/** De aaneengesloten opname (stukken met minder dan 10 s ertussen) rond het nieuwste stuk. */
function heleOpname(lijst: Opname[]): { van: string; tot: string } | null {
  const klaar = lijst.filter(o => o.stand === 'klaar').sort((a, b) => a.begin.localeCompare(b.begin));
  if (!klaar.length) return null;
  let i = klaar.length - 1;
  while (i > 0 && new Date(klaar[i].begin).getTime() - new Date(einde(klaar[i - 1])).getTime() < 10_000) i--;
  return { van: klaar[i].begin, tot: einde(klaar[klaar.length - 1]) };
}

function Knippen({ b, lijst }: { b: Bron; lijst: Opname[] }) {
  const hele = heleOpname(lijst);
  const [van, setVan] = useState(hele ? lokaal(hele.van) : ''), [tot, setTot] = useState(hele ? lokaal(hele.tot) : '');
  const [knipsels, setKnipsels] = useState<Knipsel[] | null>(null);
  const [fout, setFout] = useState<string | null>(null), [lijstFout, setLijstFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const [kijk, setKijk] = useState<string | null>(null);
  const laad = useCallback(() => beeld.knipsels(b.id).then(x => { setKnipsels(x.knipsels); setLijstFout(null); })
    .catch((e: ApiFout) => setLijstFout(e.message)), [b.id]);
  const loopt = knipsels?.some(k => k.stand === 'wacht' || k.stand === 'bezig');
  useEffect(() => { laad(); const t = setInterval(laad, loopt ? 3000 : 20000); return () => clearInterval(t); }, [laad, loopt]);
  async function vraag(soort: 'video' | 'foto' | 'rustig') {
    setBezig(true); setFout(null);
    try {
      await beeld.knippen(b.id, { soort, van: new Date(van).toISOString(), ...(soort !== 'foto' ? { tot: new Date(tot).toISOString() } : {}) });
      laad();
    } catch (e) { setFout((e as ApiFout).message); } finally { setBezig(false); }
  }
  const veld = { ...invoer, width: 'auto', fontFamily: "'JetBrains Mono',monospace", fontSize: 12 } as const;
  const teLang = !!van && !!tot && new Date(tot).getTime() - new Date(van).getTime() > 5 * 60_000;
  return (
    <div data-knippen={b.naam} style={{ display: 'flex', flexDirection: 'column', gap: 6, borderTop: '1px solid #232a31', paddingTop: 6, fontSize: 12 }}>
      <div style={{ color: GRIJS }}>Downloaden als één bestand: de hele opname of een stuk dat je kiest, of een foto op het begintijdstip. Schokkerig beeld? Maak een rustige kopie van hooguit 5 minuten; het origineel blijft. Datum en tijd zitten in het bestand; elke download staat in het logboek.</div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <label style={{ display: 'flex', gap: 4, alignItems: 'center' }}>Van <input aria-label="Van" type="datetime-local" step={1} value={van} onChange={e => setVan(e.target.value)} style={veld} /></label>
        <label style={{ display: 'flex', gap: 4, alignItems: 'center' }}>Tot <input aria-label="Tot" type="datetime-local" step={1} value={tot} onChange={e => setTot(e.target.value)} style={veld} /></label>
        {hele && <button onClick={() => { setVan(lokaal(hele.van)); setTot(lokaal(hele.tot)); }} style={knop()}>Hele opname</button>}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button disabled={bezig || !van || !tot} onClick={() => vraag('video')} style={knop(true)}>Maak video van dit stuk</button>
        <button disabled={bezig || !van} onClick={() => vraag('foto')} style={knop()}>Foto op het begintijdstip</button>
        <button data-rustig disabled={bezig || !van || !tot || teLang} onClick={() => vraag('rustig')} style={knop()}
          title="Een gestabiliseerde kopie van dit stuk (hooguit 5 minuten); het origineel blijft ongewijzigd">Maak rustige kopie</button>
      </div>
      {fout && <div role="alert" style={{ color: ROOD }}>{fout}</div>}
      {lijstFout ? <div role="alert" style={{ color: ROOD }}>Knipsels niet op te halen: {lijstFout}</div>
        : knipsels && knipsels.map(k => (
          <div key={k.id} data-knipsel={k.stand} data-soort={k.soort} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <span style={{ fontFamily: "'JetBrains Mono',monospace" }}>{k.soort === 'foto' ? 'Foto' : k.soort === 'rustig' ? 'Rustige kopie' : 'Video'} {datum(k.van)} {tijd(k.van)}{k.soort !== 'foto' ? `–${tijd(k.tot)}` : ''}</span>
            <span style={{ flex: 1, color: k.stand === 'mislukt' ? ROOD : GRIJS }}>
              {k.stand === 'klaar' ? mb(k.bytes) : k.stand === 'mislukt' ? `mislukt: ${k.fout}` : k.soort === 'rustig' ? 'wordt gestabiliseerd op de beeldserver (ongeveer een minuut per minuut beeld)…' : 'wordt gemaakt op de beeldserver…'}{k.door ? ` · ${k.door}` : ''}
            </span>
            {k.stand === 'klaar' && <button data-bekijk-knipsel onClick={() => setKijk(x => x === k.id ? null : k.id)} style={knop()}>{kijk === k.id ? 'Sluit' : 'Bekijk'}</button>}
            {k.stand === 'klaar' && <a href={beeld.knipselDownload(k.id)} download style={{ ...knop(), textDecoration: 'none' }}>Download</a>}
            {kijk === k.id && (k.soort === 'foto'
              ? <img data-knipsel-foto src={beeld.knipselBekijk(k.id)} alt={`Foto van ${b.naam}, ${datum(k.van)} ${tijd(k.van)}`} style={{ flexBasis: '100%', maxWidth: '100%', background: '#000' }} />
              : <Afspelen src={beeld.knipselBekijk(k.id)} bron={b.id} begin={k.van} naam={`${b.naam}, ${datum(k.van)} ${tijd(k.van)}–${tijd(k.tot)}`} />)}
          </div>))}
    </div>
  );
}

// Een opname of knipsel bekijken in de app, ook op de telefoon (playsInline: anders opent een
// iPhone hem op volledig scherm buiten de app). Spoelen met de gewone knoppen; zoomen tot 4x op
// de plek waar je tikt; "Foto van dit moment" laat de beeldserver een foto maken op de tijd waar
// je staat (knippen.sh), met datum en tijd erop. Drie standen: laden, speelt, stuk (regel 2).
export function Afspelen({ src, naam, bron, begin, opname }: { src: string; naam: string; bron: string; begin: string; opname?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [stuk, setStuk] = useState(false);
  // Rustig beeld (Boaz 25-12-2026): bij een opname vraagt de speler meteen een gestabiliseerde kopie
  // (beeldserver, laagste voorrang). Intussen speelt het origineel; is de kopie klaar, dan schakelt
  // de speler over op dezelfde plek, tenzij je zelf Origineel koos. Het origineel blijft te kiezen.
  const [rustig, setRustig] = useState<{ stand: 'vraagt' | 'wacht' | 'klaar' | 'mislukt'; id?: string; fout?: string } | null>(opname ? { stand: 'vraagt' } : null);
  const [keuze, setKeuze] = useState<'rustig' | 'origineel' | null>(null);
  const plek = useRef<{ t: number; speelt: boolean; src: string }>({ t: 0, speelt: true, src: '' });
  useEffect(() => {
    if (!opname) return;
    let weg = false, t: ReturnType<typeof setTimeout> | undefined;
    const kijk = (k: Knipsel) => {
      if (weg) return;
      if (k.stand === 'klaar') setRustig({ stand: 'klaar', id: k.id });
      else if (k.stand === 'mislukt') setRustig({ stand: 'mislukt', fout: k.fout ?? '' });
      else { setRustig({ stand: 'wacht', id: k.id }); t = setTimeout(() => beeld.knipsel(k.id).then(kijk).catch(() => { t = setTimeout(() => kijk(k), 5000); }), 3000); }
    };
    beeld.rustig(opname).then(kijk).catch((e: ApiFout) => !weg && setRustig({ stand: 'mislukt', fout: e.message }));
    return () => { weg = true; clearTimeout(t); };
  }, [opname]);
  const toonRustig = rustig?.stand === 'klaar' && keuze !== 'origineel';
  const bron_src = toonRustig ? beeld.knipselBekijk(rustig!.id!) : src;
  const wissel = (k: 'rustig' | 'origineel') => setKeuze(k);
  // Bij wisselen (zelf of automatisch) dezelfde plek in het beeld: de laatst bekende tijd onthouden,
  // en na het laden van de andere bron daarheen. De rustige kopie heeft dezelfde tijdlijn.
  const [zoom, setZoom] = useState(1);
  const [punt, setPunt] = useState({ x: 50, y: 50 });
  const [speelt, setSpeelt] = useState(false);
  const [foto, setFoto] = useState<{ stand: 'bezig' | 'ok' | 'fout'; tekst: string } | null>(null);
  const richt = (e: React.PointerEvent<HTMLDivElement>) => {
    if (zoom === 1) return;
    const r = e.currentTarget.getBoundingClientRect();
    setPunt({ x: Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100)), y: Math.min(100, Math.max(0, ((e.clientY - r.top) / r.height) * 100)) });
  };
  async function maakFoto() {
    const v = video.current;
    if (!v) return;
    // Aan het eind van een stuk staat currentTime op de duur: daar is geen beeld meer (ffmpeg -ss
    // erachter geeft niets). Dan het laatste halve seconde ervoor.
    const t = Number.isFinite(v.duration) ? Math.min(v.currentTime, Math.max(0, v.duration - 0.5)) : v.currentTime;
    const moment = new Date(Date.parse(begin) + t * 1000);
    setFoto({ stand: 'bezig', tekst: `Foto van ${tijd(moment.toISOString())} wordt gemaakt…` });
    try {
      await beeld.knippen(bron, { soort: 'foto', van: moment.toISOString() });
      setFoto({ stand: 'ok', tekst: `Foto van ${tijd(moment.toISOString())} gevraagd: hij staat zo onder Knipsels, met datum en tijd erop.` });
    } catch (e) { setFoto({ stand: 'fout', tekst: `Foto maken lukt niet: ${(e as ApiFout).message}` }); }
  }
  if (stuk) return <div role="alert" data-afspelen="stuk" style={{ gridColumn: '1 / -1', flexBasis: '100%', color: ROOD, fontSize: 12 }}>Dit beeld speelt niet af: de opslag gaf het niet (meer), of deze browser kan het niet. Probeer Download.</div>;
  return (
    <div data-speler style={{ gridColumn: '1 / -1', flexBasis: '100%', display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div data-zoom={zoom} onPointerDown={richt} style={{ overflow: 'hidden', background: '#000', touchAction: zoom > 1 ? 'none' : 'auto', cursor: zoom > 1 ? 'crosshair' : 'default' }}>
        <video ref={video} data-afspelen data-beeld={toonRustig ? 'rustig' : 'origineel'} src={bron_src} controls={zoom === 1} playsInline autoPlay muted preload="metadata"
          onError={() => { if (toonRustig) { setKeuze('origineel'); setRustig({ stand: 'mislukt', fout: 'de rustige kopie speelt niet af' }); } else setStuk(true); }}
          onLoadedMetadata={e => {
            const p = plek.current, v = e.currentTarget;
            if (p.src && p.src !== bron_src) { v.currentTime = p.t; if (!p.speelt) v.pause(); }
            p.src = bron_src;
          }}
          onTimeUpdate={e => { if (plek.current.src === bron_src) plek.current.t = e.currentTarget.currentTime; }}
          onPlay={() => { setSpeelt(true); plek.current.speelt = true; }} onPause={() => { setSpeelt(false); if (plek.current.src === bron_src) plek.current.speelt = false; }}
          aria-label={`Opname van ${naam}`}
          style={{ width: '100%', maxHeight: 360, display: 'block', transform: `scale(${zoom})`, transformOrigin: `${punt.x}% ${punt.y}%`, transition: 'transform .15s' }} />
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {zoom > 1 && <button onClick={() => (speelt ? video.current?.pause() : video.current?.play())} style={knop()}>{speelt ? 'Pauze' : 'Afspelen'}</button>}
        <button aria-label="Inzoomen" disabled={zoom >= 4} onClick={() => setZoom(z => Math.min(4, z * 2))} style={knop()}>{ms('zoom_in', 16)}</button>
        <button aria-label="Uitzoomen" disabled={zoom <= 1} onClick={() => { setZoom(z => Math.max(1, z / 2)); if (zoom <= 2) setPunt({ x: 50, y: 50 }); }} style={knop()}>{ms('zoom_out', 16)}</button>
        <span style={{ color: GRIJS, fontSize: 12 }}>{zoom > 1 ? `${zoom}x · tik in het beeld om te kiezen waar` : 'Zoom tot 4x'}</span>
        <div style={{ flex: 1 }} />
        {rustig && (
          <div role="group" aria-label="Rustig of origineel" style={{ display: 'flex', gap: 4 }}>
            <button aria-pressed={toonRustig} disabled={rustig.stand !== 'klaar'} onClick={() => wissel('rustig')} style={knop(toonRustig)}>Rustig</button>
            <button aria-pressed={!toonRustig} onClick={() => wissel('origineel')} style={knop(!toonRustig)}>Origineel</button>
          </div>
        )}
        <button data-foto-moment onClick={maakFoto} disabled={foto?.stand === 'bezig'} style={knop(true)}>Foto van dit moment</button>
      </div>
      {rustig && (
        <div data-rustig-stand={rustig.stand} style={{ fontSize: 12, color: rustig.stand === 'mislukt' ? ROOD : GRIJS }}>
          {rustig.stand === 'klaar' ? (toonRustig ? 'Rustig beeld: een gestabiliseerde kopie. Het origineel staat ongewijzigd in de opnames.' : 'Je kijkt het origineel. Rustig beeld staat klaar.')
            : rustig.stand === 'mislukt' ? `Rustig beeld lukte niet${rustig.fout ? ` (${rustig.fout})` : ''}; je kijkt het origineel.`
            : 'Rustig beeld wordt gemaakt op de beeldserver (ongeveer een minuut); je kijkt intussen het origineel.'}
        </div>
      )}
      {foto && <div role="status" data-foto-stand={foto.stand} style={{ fontSize: 12, color: foto.stand === 'fout' ? ROOD : GRIJS }}>{foto.tekst}</div>}
    </div>
  );
}

export function GeluidKeuze({ aan, zet, soort }: { aan: boolean; zet: (x: boolean) => void; soort: Soort }) {
  return (
    <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13, cursor: 'pointer' }}>
      <input type="checkbox" checked={aan} onChange={e => zet(e.target.checked)} style={{ marginTop: 3 }} />
      <span>Geluid toestaan
        <span style={{ display: 'block', color: GRIJS, fontSize: 12 }}>
          {soort === 'telefoon' ? 'Wie zendt, kiest op de telefoon zelf of de microfoon meegaat.' : 'Alleen als wie de camera draagt dat weet en ermee instemt.'} Geluid wordt dan ook opgeslagen.
        </span>
      </span>
    </label>
  );
}

// Cameralink via WhatsApp (Boaz 24-12-2026: "de camera link direct uit de meldkamer kan
// verzenden naar degene die ik nodig heb"). Per persoon een eigen link die na de gekozen
// tijd dood is; Intrekken bij de bron maakt hem meteen dood, ook als hij al zendt.
const DUREN = [[30, '30 minuten'], [60, '1 uur'], [120, '2 uur'], [240, '4 uur'], [480, '8 uur']] as const;

function CameraVragen({ pid, kan, klaar, los }: { pid: string; kan: boolean; klaar: () => void; los?: boolean }) {
  const [dicht, setOpen] = useState(false);
  const open = los || dicht;
  const [contacten, setContacten] = useState<WhatsappContact[] | null>(null);
  const [lijstFout, setLijstFout] = useState<string | null>(null);
  const [wie, setWie] = useState('');                 // contact-id, of 'nummer'
  const [tel, setTel] = useState(''), [naam, setNaam] = useState('');
  const [minuten, setMinuten] = useState(120), [geluid, setGeluid] = useState(true);
  const [bezig, setBezig] = useState(false);
  const [uit, setUit] = useState<{ ok: boolean; tekst: string } | null>(null);
  const id = useRef(crypto.randomUUID());
  useEffect(() => {
    if (!open || contacten) return;
    gesprekApi.contacten(pid).then(x => setContacten(x.contacten.filter(c => !c.afgemeld && c.telefoon)))
      .catch((e: ApiFout) => setLijstFout(e.message));
  }, [open, pid, contacten]);
  async function stuur() {
    setBezig(true); setUit(null);
    try {
      const x = await beeld.uitnodigen(pid, { id: id.current, minuten, geluid,
        ...(wie === 'nummer' ? { telefoon: tel, naam } : { contact: wie }) });
      id.current = crypto.randomUUID();
      setUit({ ok: true, tekst: `Cameralink gestuurd naar ${x.bron.naam.replace(/^Telefoon /, '')}. Hij werkt tot ${x.bron.geldigTot ? tijd(x.bron.geldigTot) : '…'}; de tegel verschijnt zodra die persoon start. Of WhatsApp hem afleverde, zie je onder Melders in de meldkamer.` });
      klaar();
    } catch (e) { setUit({ ok: false, tekst: (e as ApiFout).message }); } finally { setBezig(false); }
  }
  const compleet = wie === 'nummer' ? tel.replace(/\D/g, '').length >= 9 && naam.trim() !== '' : wie !== '';
  return (
    <section aria-label="Camera vragen via WhatsApp" style={los ? { display: 'flex', flexDirection: 'column', gap: 10 } : paneel}>
      {!los && <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{ ...KOP, flex: 1 }}>Camera vragen via WhatsApp</div>
        <button aria-expanded={open} onClick={() => setOpen(x => !x)} style={knop(!open)}>{open ? 'Sluiten' : 'Link sturen…'}</button>
      </div>}
      {open && (!kan
        ? <div data-camera-vragen="kan niet" style={{ fontSize: 13, color: GOUD }}>Kan nu niet: zet camerabeeld aan, zet het evenement op Actief en controleer of de mediadienst verbonden is.</div>
        : <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: 12, color: GRIJS }}>Die persoon krijgt een eigen link die alleen tot de gekozen tijd werkt. Doorgestuurd zendt hij nog steeds als deze ene bron; trek hem in als het niet klopt.</div>
          {lijstFout && <div role="alert" style={{ fontSize: 12, color: ROOD }}>Contacten laden mislukt: {lijstFout}. Typ het nummer zelf.</div>}
          <select aria-label="Naar wie" value={wie} onChange={e => setWie(e.target.value)} style={invoer}>
            <option value="">{contacten === null && !lijstFout ? 'Contacten laden…' : 'Kies een contact'}</option>
            {contacten?.map(c => <option key={c.id} value={c.id}>{c.naam} · {c.groepNaam}</option>)}
            <option value="nummer">Ander nummer…</option>
          </select>
          {contacten?.length === 0 && <div style={{ fontSize: 12, color: GRIJS }}>Nog geen WhatsApp-contacten bij dit evenement: kies Ander nummer.</div>}
          {wie === 'nummer' && <>
            <input aria-label="Naam ontvanger" value={naam} onChange={e => setNaam(e.target.value)} placeholder="Naam (staat op de tegel)" style={invoer} />
            <input aria-label="WhatsApp-nummer" inputMode="tel" value={tel} onChange={e => setTel(e.target.value)} placeholder="06 12345678" style={invoer} />
          </>}
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <select aria-label="Werkt" value={minuten} onChange={e => setMinuten(Number(e.target.value))} style={{ ...invoer, width: 'auto' }}>
              {DUREN.map(([m, t]) => <option key={m} value={m}>Werkt {t}</option>)}
            </select>
            <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={geluid} onChange={e => setGeluid(e.target.checked)} /> Geluid toestaan (die persoon kiest het zelf bij elke start)
            </label>
          </div>
          <button disabled={bezig || !compleet} onClick={stuur} style={knop(true)}>{bezig ? 'Versturen…' : 'Stuur cameralink'}</button>
          {uit && <div role={uit.ok ? 'status' : 'alert'} data-camera-vragen={uit.ok ? 'verstuurd' : 'fout'} style={{ fontSize: 13, color: uit.ok ? GROEN : ROOD }}>{uit.tekst}</div>}
        </div>)}
    </section>
  );
}

// QR-code voor een evenement (Boaz 24-12-2026): wie scant, vult een naam in en zendt meteen.
// De code staat alleen hier in beeld (SAK bewaart de hash); kwijt = nieuwe maken en de oude intrekken.
function CameraQrPaneel({ pid, kan, klaar, los }: { pid: string; kan: boolean; klaar: () => void; los?: boolean }) {
  const [dicht, setOpen] = useState(false);
  const open = los || dicht;
  const [lijst, setLijst] = useState<BeeldQr[] | null>(null);
  const [lijstFout, setLijstFout] = useState<string | null>(null);
  const [naam, setNaam] = useState(''), [uren, setUren] = useState(8), [max, setMax] = useState(5);
  const [nieuw, setNieuw] = useState<(BeeldQr & { link: string; svg: string }) | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const laadLijst = useCallback(() => beeld.qrLijst(pid).then(x => { setLijst(x.qr); setLijstFout(null); })
    .catch((e: ApiFout) => setLijstFout(e.message)), [pid]);
  useEffect(() => { if (open) laadLijst(); }, [open, laadLijst]);
  async function doe(f: () => Promise<unknown>) {
    setBezig(true); setFout(null);
    try { await f(); } catch (e) { setFout((e as ApiFout).message); } finally { setBezig(false); laadLijst(); klaar(); }
  }
  const plaatje = nieuw ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(nieuw.svg)}` : '';
  const geldig = lijst?.filter(q => q.geldig) ?? [];
  return (
    <section aria-label="QR-code voor dit evenement" style={los ? { display: 'flex', flexDirection: 'column', gap: 10 } : paneel}>
      {!los && <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{ ...KOP, flex: 1 }}>QR-code: scannen en zenden</div>
        <button aria-expanded={open} onClick={() => setOpen(x => !x)} style={knop(!open)}>{open ? 'Sluiten' : 'QR-code…'}</button>
      </div>}
      {open && <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ fontSize: 12, color: GRIJS }}>Eén code voor meerdere mensen, zonder account. Wie scant, typt een naam en zendt meteen; die naam controleert niemand. De code verloopt, je kunt hem intrekken, en er zenden er nooit meer tegelijk dan je kiest.</div>
        {nieuw ? (
          <div data-qr-nieuw style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
            <img src={plaatje} alt={`QR-code ${nieuw.naam}`} width={220} height={220} style={{ background: '#fff', padding: 6 }} />
            <div style={{ fontSize: 13 }}>QR-code <b>{nieuw.naam}</b> · werkt tot {tijd(nieuw.tot)} · hooguit {nieuw.maxZenders} tegelijk</div>
            <div style={{ fontSize: 12, color: GOUD }}>Je ziet deze code maar één keer. Download hem of laat hem nu scannen.</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <a href={plaatje} download={`SAK-camera-${nieuw.naam}.svg`} style={{ ...knop(true), textDecoration: 'none' }}>Download</a>
              <button onClick={() => navigator.clipboard?.writeText(nieuw.link).catch(() => {})} style={knop()}>Kopieer link</button>
              {'share' in navigator && <button onClick={() => navigator.share({ title: `SAK · camera ${nieuw.naam}`, url: nieuw.link }).catch(() => {})} style={knop()}>Delen…</button>}
              <button onClick={() => setNieuw(null)} style={knop()}>Klaar</button>
            </div>
          </div>
        ) : !kan
          ? <div style={{ fontSize: 13, color: GOUD }}>Kan nu niet: zet camerabeeld aan, zet het evenement op Actief en controleer of de mediadienst verbonden is.</div>
          : <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <input aria-label="Naam QR-code" value={naam} onChange={e => setNaam(e.target.value)} maxLength={40} placeholder="Waar hij hangt of voor wie, bijv. Ingang of Buurtteam" style={invoer} />
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <select aria-label="Werkt (uren)" value={uren} onChange={e => setUren(Number(e.target.value))} style={{ ...invoer, width: 'auto' }}>
                {[1, 2, 4, 8, 12, 24].map(u => <option key={u} value={u}>Werkt {u} uur</option>)}
              </select>
              <select aria-label="Tegelijk" value={max} onChange={e => setMax(Number(e.target.value))} style={{ ...invoer, width: 'auto' }}>
                {[1, 2, 3, 5, 10, 20].map(n => <option key={n} value={n}>Hooguit {n} tegelijk</option>)}
              </select>
            </div>
            <button disabled={bezig || !naam.trim()} onClick={() => doe(async () => { setNieuw(await beeld.qrMaken(pid, { naam, uren, maxZenders: max })); setNaam(''); })} style={knop(true)}>Maak QR-code</button>
          </div>}
        {fout && <div role="alert" style={{ fontSize: 13, color: ROOD }}>{fout}</div>}
        {lijstFout ? <div role="alert" style={{ fontSize: 12, color: ROOD }}>QR-codes laden mislukt: {lijstFout}</div>
          : lijst && (geldig.length === 0
            ? <div data-qr-lijst="leeg" style={{ fontSize: 12, color: GRIJS }}>Geen geldige QR-code: niemand kan nu via een QR-code zenden.</div>
            : geldig.map(q => (
              <div key={q.id} data-qr={q.naam} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, borderTop: '1px solid #232a31', paddingTop: 6 }}>
                <span style={{ flex: 1 }}><b>{q.naam}</b> · tot {tijd(q.tot)} · {q.live} live · {q.zenders} ooit gestart · max {q.maxZenders}</span>
                <button disabled={bezig} onClick={() => doe(() => beeld.qrIntrekken(q.id))} style={knop(true, ROOD)}>Intrekken</button>
              </div>)))}
      </div>}
    </section>
  );
}

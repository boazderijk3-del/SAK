/**
 * AI-voorstellen in de meldkamer (Boaz, 18-12-2026): "zodat ik kan laten zien dat er
 * voorstelmeldingen worden gedaan vanuit whatsapp", en ook bij meldingen van de meldpagina's.
 *
 * Goud = een mens moet ernaar kijken. De AI maakt niets aan en verstuurt niets: met één klik
 * maakt de centralist er een melding van (WhatsApp) of neemt hij soort, plek en prioriteit
 * over (meldpagina). "Niet nodig" haalt hem uit de lijst. Geen zekerheidsscore; wel per veld
 * het stukje tekst waarop het voorstel steunt.
 */
import { useEffect, useState, type CSSProperties } from 'react';
import { aiApi, ApiFout, api, gesprekApi, type AiOpen, type AiVoorstel, type MeldingDetail, type Prio } from './api';

const ms = (size: number, extra: CSSProperties = {}): CSSProperties =>
  ({ fontFamily: "'Material Symbols Sharp'", fontSize: size, lineHeight: 1, fontFeatureSettings: "'liga'", ...extra });
const Icoon = ({ n, s, st }: { n: string; s: number; st?: CSSProperties }) => <span aria-hidden="true" style={ms(s, st)}>{n}</span>;
const GOUD = '#f2b33d', WA = '#25d366', ROOD = '#ff5f57';
/** Klein in de grote meldkamer; groot (duimformaat) in de mobiele meldkamer. */
function knoppen(groot = false): { knop: CSSProperties; goudKnop: CSSProperties } {
  const knop: CSSProperties = { border: '1px solid #2c343c', background: 'transparent', color: '#c3cad1', cursor: 'pointer',
    ...(groot ? { padding: '8px 12px', fontSize: 14, minHeight: 40 } : { padding: '3px 8px', fontSize: 12 }) };
  return { knop, goudKnop: { ...knop, borderColor: GOUD, color: GOUD, fontWeight: 700 } };
}

type V = NonNullable<AiVoorstel['voorstel']>;
const plek = (v: V) => v.plek !== 'onbekend' ? v.plek : v.plek_detail || 'plek onbekend';

function Wat({ v }: { v: V }) {
  if (v.indeling === 'bericht' || v.indeling === 'routine') return <>Volgens de AI <b>geen melding</b> (los bericht). Klopt dat niet: Toch melding.</>;
  return v.indeling === 'informatie'
    ? <>Hoort bij <b>{v.dubbel}</b>{v.dubbel_reden ? `: ${v.dubbel_reden}` : ''}</>
    : <><b>{v.soort_naam ?? 'geen soort (te vaag)'}</b> · {plek(v)} · <b>{v.prioriteit}</b></>;
}

function Citaten({ v }: { v: V }) {
  const regel = (wat: string, c: string) => c ? <span key={wat}>{wat}: <q style={{ color: '#c3cad1' }}>{c}</q></span> : null;
  if (!v.citaten.soort && !v.citaten.plek && !v.citaten.prioriteit) return null;
  return (
    <div style={{ fontSize: 11, color: '#8a949e', display: 'flex', flexWrap: 'wrap', gap: '2px 10px' }}>
      {regel('soort', v.citaten.soort)}{regel('plek', v.citaten.plek)}{regel('prioriteit', v.citaten.prioriteit)}
    </div>
  );
}

/** Eerder vals van dit nummer: een feit uit het logboek, in rood, zodat de centralist het ziet. */
function EerderVals({ n }: { n?: number }) {
  if (!n) return null;
  return (
    <div data-eerder-vals={n} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, color: ROOD }}>
      <Icoon n="report" s={14} />Van dit nummer wees de meldkamer eerder {n === 1 ? 'een melding' : `${n} meldingen`} af als vals (grap).
    </div>
  );
}

type Waarden = { soort: string; plek: string; prioriteit: Prio };
const beginWaarden = (v: V): Waarden => ({ soort: v.soort, plek: v.plek !== 'onbekend' ? v.plek : v.plek_detail, prioriteit: v.prioriteit });

/** Ter plekke aanpassen (Boaz 18-12-2026): wat de centralist anders kiest, staat bij het
 *  voorstel en wordt een voorbeeld voor de volgende keer. */
function Aanpassen({ v, soorten, knopTekst, bezig, bevestig, annuleer, groot }: {
  v: V; soorten: { sleutel: string; naam: string }[]; knopTekst: string; bezig: boolean;
  bevestig: (w: Waarden) => void; annuleer: () => void; groot?: boolean;
}) {
  const { knop, goudKnop } = knoppen(groot);
  const [w, setW] = useState<Waarden>(() => beginWaarden(v));
  const veld: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: groot ? '8px' : '4px 6px', fontSize: groot ? 16 : 12, minWidth: 0 };
  return (
    <div data-ai-aanpassen style={{ display: 'flex', flexDirection: 'column', gap: 5, borderTop: '1px dashed #2c343c', paddingTop: 5 }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#8a949e' }}>Soort
        <select aria-label="Soort" value={w.soort} onChange={e => setW({ ...w, soort: e.target.value })} style={{ ...veld, flex: 1 }}>
          <option value="geen">Geen soort (een mens kiest later)</option>
          {soorten.map(s => <option key={s.sleutel} value={s.sleutel}>{s.naam}</option>)}
        </select>
      </label>
      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#8a949e' }}>Plek
        <input aria-label="Plek" value={w.plek} maxLength={200} onChange={e => setW({ ...w, plek: e.target.value })} style={{ ...veld, flex: 1 }} />
      </label>
      <div role="group" aria-label="Prioriteit" style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: '#8a949e' }}>Prioriteit
        {(['P1', 'P2', 'P3'] as Prio[]).map(p => (
          <button key={p} aria-pressed={w.prioriteit === p} onClick={() => setW({ ...w, prioriteit: p })}
            style={{ ...knop, ...(w.prioriteit === p ? { borderColor: '#e6e9ec', background: '#e6e9ec', color: '#0a0c0e', fontWeight: 700 } : {}) }}>{p}</button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 4 }}>
        <button style={goudKnop} disabled={bezig} onClick={() => bevestig(w)}>{knopTekst}</button>
        <button style={knop} disabled={bezig} onClick={annuleer}>Annuleren</button>
      </div>
    </div>
  );
}

/** Bovenaan de meldingenlijst. Ververst bij elk seintje van de meldkamer, en elke 5 s. */
export function AiVoorstellenStrook({ project, ververs, kies, openGesprek, groot }: {
  project: string; ververs: number; kies: (meldingId: string) => void;
  openGesprek: (gesprekId: string) => void;
  /** In de mobiele meldkamer: knoppen op duimformaat. */
  groot?: boolean;
}) {
  const { knop, goudKnop } = knoppen(groot);
  const [d, setD] = useState<AiOpen | null>(null);
  const [aan, setAan] = useState<string | null>(null);   // welk voorstel staat open om aan te passen
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState<string | null>(null);
  const [alles, setAlles] = useState(false);
  const laad = () => aiApi.open(project).then(x => { setD(x); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  useEffect(() => { setD(null); void laad(); }, [project, ververs]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setInterval(() => { void laad(); }, 5000); return () => clearInterval(t); }, [project]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function doe(id: string, f: () => Promise<unknown>) {
    setBezig(id);
    try { await f(); setFout(null); await laad(); } catch (e) { setFout((e as ApiFout).message); } finally { setBezig(null); }
  }
  // Stuk: zeggen, niet leeg laten lijken.
  if (fout && !d) {
    return <div role="alert" data-ai-strook="stuk" style={{ padding: '6px 12px', borderBottom: '1px solid #232a31', fontSize: 12, color: '#ff5f57' }}>AI-voorstellen niet geladen: {fout}</div>;
  }
  if (!d) return null;
  if (!d.aan) {
    return (
      <div data-ai-strook="uit" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 12px', borderBottom: '1px solid #232a31', fontSize: 12, color: '#8a949e' }}>
        <Icoon n="auto_awesome" s={14} />AI-voorstellen staan uit voor dit evenement (aanzetten: Bediening › AI, door de beheerder).
      </div>
    );
  }
  const lijst = alles ? d.voorstellen : d.voorstellen.slice(0, 3);
  return (
    <section data-ai-strook="aan" aria-label="AI-voorstellen" style={{ borderBottom: `1px solid ${d.voorstellen.length ? GOUD : '#232a31'}`, padding: '6px 10px', display: 'flex', flexDirection: 'column', gap: 6, flex: 'none', maxHeight: '45%', overflowY: 'auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, letterSpacing: '.08em', textTransform: 'uppercase', color: d.voorstellen.length ? GOUD : '#8a949e' }}>
        <Icoon n="auto_awesome" s={14} />AI-voorstellen
        <span style={{ flex: 1 }} />
        <span style={{ textTransform: 'none', letterSpacing: 0, color: '#8a949e' }}>
          {d.bezig > 0 ? 'AI leest mee…' : d.voorstellen.length ? `${d.voorstellen.length} open` : 'geen open voorstellen'}
        </span>
      </div>
      {fout && <div role="alert" style={{ fontSize: 12, color: '#ff5f57' }}>{fout}</div>}
      {d.whatsapp && d.whatsapp.projectId !== project && (
        <div data-ai-whatsapp-elders style={{ fontSize: 12, color: '#c3cad1' }}>
          Het WhatsApp-nummer hangt aan <b>{d.whatsapp.naam ?? 'een ander evenement'}</b>: appjes komen daar binnen, niet hier
          (wijzigen: Beheer › WhatsApp).
        </div>
      )}
      {d.mislukt.map(x => (
        <div key={x.id} role="status" data-ai-mislukt={x.stand} style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 12, color: x.stand === 'geen' ? '#c3cad1' : ROOD }}>
          <Icoon n="error" s={14} />
          <span style={{ flex: 1, minWidth: 0 }}>
            {x.bron === 'whatsapp' ? `WhatsApp${x.wie ? ' · ' + x.wie : ''}` : x.bron === 'porto' ? 'Portolog' : `Meldpagina${x.melding ? ' · ' + x.melding : ''}`}: {
              x.stand === 'uit' ? 'geen voorstel, het taalmodel is niet ingesteld (Systeem › AI-agent).'
              : x.stand === 'limiet' ? 'geen voorstel, de maandlimiet is bereikt.'
              : 'de AI kon hier geen voorstel van maken. Deel het zelf in.'}
            {x.fout && x.stand !== 'limiet' && <span style={{ color: '#8a949e' }}> ({x.fout})</span>}
          </span>
          {(x.gesprekId || x.meldingId) && (
            <button style={knop} onClick={() => x.gesprekId ? openGesprek(x.gesprekId) : kies(x.meldingId!)}>
              {x.gesprekId ? 'Bekijk gesprek' : 'Bekijk melding'}
            </button>
          )}
        </div>
      ))}
      {lijst.map(a => {
        const v = a.voorstel!, wa = a.bron === 'whatsapp', po = a.bron === 'porto';
        const nu = bezig === a.id;
        return (
          <article key={a.id} data-ai-open={a.id} data-ai-bron={a.bron} style={{ border: `1px solid ${GOUD}`, background: 'rgba(242,179,61,.06)', padding: '6px 8px', display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#8a949e' }}>
              <Icoon n={wa ? 'chat' : po ? 'settings_voice' : 'campaign'} s={14} st={{ color: wa ? WA : po ? GOUD : '#c792ea' }} />
              <span>{wa ? `WhatsApp${a.wie ? ' · ' + a.wie : ''}` : po ? `Portofoon${a.wie ? ' · ' + a.wie : ''}` : `Meldpagina · ${a.melding ?? ''}`}</span>
              <span style={{ flex: 1 }} />
              <span>{new Date(a.gemaakt).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
            <div data-ai-wat style={{ fontSize: 13, color: '#e6e9ec' }}><Wat v={v} /></div>
            {v.samenvatting && <div style={{ fontSize: 12, color: '#c3cad1' }}>{v.samenvatting}</div>}
            {po && a.uitzendingen && a.uitzendingen.length > 0 && (
              <div data-ai-portolog style={{ fontSize: 12, color: '#c3cad1', borderLeft: '2px solid #2c343c', paddingLeft: 6, display: 'flex', flexDirection: 'column', gap: 2 }}>
                {a.uitzendingen.map(u => (
                  <div key={u.id}><span style={{ fontFamily: "'JetBrains Mono',monospace", color: '#8a949e' }}>{new Date(u.begin).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span> {u.tekst}</div>
                ))}
              </div>
            )}
            <Citaten v={v} />
            <EerderVals n={a.eerderVals} />
            {aan === a.id && (v.indeling === 'melding' || wa) ? (
              <Aanpassen v={v} soorten={d.soorten} bezig={nu} groot={groot} knopTekst={wa || po ? 'Maak melding' : 'Neem over'} annuleer={() => setAan(null)}
                bevestig={w => doe(a.id, async () => {
                  if (wa) {
                    const t = d.soorten.find(s => s.sleutel === w.soort);
                    const x = await gesprekApi.indelen(a.gesprekId!, {
                      soort: 'melding', type: t?.type ?? v.type ?? 'Overig', prioriteit: w.prioriteit, locatie: w.plek.trim(),
                      ...(w.soort !== 'geen' ? { categorie: w.soort } : {}), ai_voorstel: a.id });
                    if (x.meldingId) kies(x.meldingId);
                  } else {
                    const m = await aiApi.overnemen(a.id, { soort: w.soort === 'geen' ? false : w.soort, prioriteit: w.prioriteit, plek: w.plek.trim() || false });
                    kies(m.id);
                  }
                  setAan(null);
                })} />
            ) : (
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              {wa && v.indeling === 'melding' && (
                <button style={goudKnop} disabled={nu}
                  onClick={() => doe(a.id, async () => {
                    const x = await gesprekApi.indelen(a.gesprekId!, {
                      soort: 'melding', type: v.type ?? 'Overig', prioriteit: v.prioriteit,
                      locatie: v.plek !== 'onbekend' ? v.plek : v.plek_detail,
                      ...(v.soort !== 'geen' ? { categorie: v.soort } : {}), ai_voorstel: a.id });
                    if (x.meldingId) kies(x.meldingId);
                  })}>Maak melding</button>
              )}
              {wa && v.indeling === 'informatie' && v.dubbel_id && (
                <button style={goudKnop} disabled={nu}
                  onClick={() => doe(a.id, async () => {
                    await gesprekApi.indelen(a.gesprekId!, { soort: 'informatie', melding: v.dubbel_id!, ai_voorstel: a.id });
                    kies(v.dubbel_id!);
                  })}>Voeg toe aan {v.dubbel}</button>
              )}
              {!wa && (!po || v.indeling === 'melding') && (
                <button style={goudKnop} disabled={nu || (po && v.soort === 'geen')} title={po && v.soort === 'geen' ? 'De AI wist de soort niet: kies hem met Pas aan' : undefined}
                  onClick={() => doe(a.id, async () => { const m = await aiApi.overnemen(a.id); kies(m.id); })}>{po ? 'Maak melding' : 'Neem over'}</button>
              )}
              {v.indeling === 'melding' && <button style={knop} disabled={nu} onClick={() => setAan(a.id)}>Pas aan</button>}
              {wa && v.indeling !== 'melding' && (
                <button style={knop} disabled={nu} data-toch-melding onClick={() => setAan(a.id)}>Toch melding</button>
              )}
              {po ? <a href={`/sak/portoverkeer?project=${project}`} target="_blank" rel="noreferrer" style={{ ...knop, textDecoration: 'none' }}>Luister terug</a> : (
              <button style={knop} disabled={nu} onClick={() => wa ? openGesprek(a.gesprekId!) : kies(a.meldingId!)}>
                {wa ? 'Bekijk gesprek' : 'Bekijk melding'}
              </button>)}
              <button style={knop} disabled={nu} onClick={() => doe(a.id, () => aiApi.negeren(a.id))}>Niet nodig</button>
              {!po && <button style={{ ...knop, color: ROOD, borderColor: 'rgba(255,95,87,.5)' }} disabled={nu}
                title="Een grap of valse melding: telt als waarschuwing bij dit nummer en als voorbeeld voor de AI"
                onClick={() => doe(a.id, () => aiApi.negeren(a.id, 'vals'))}>Valse melding</button>}
            </div>
            )}
          </article>
        );
      })}
      {d.voorstellen.length > 3 && (
        <button style={{ ...knop, alignSelf: 'flex-start' }} onClick={() => setAlles(!alles)}>
          {alles ? 'Minder tonen' : `Nog ${d.voorstellen.length - 3} voorstel${d.voorstellen.length - 3 === 1 ? '' : 'len'}`}
        </button>
      )}
    </section>
  );
}

/** In het detail van een melding van een meldpagina: het voorstel, met overnemen. */
export function MeldingAiKaart({ r, bezig, doe, groot }: {
  r: MeldingDetail; bezig: boolean; doe: (f: () => Promise<MeldingDetail>) => Promise<unknown>; groot?: boolean;
}) {
  const { knop, goudKnop } = knoppen(groot);
  const ai = r.ai;
  const [aanpassen, setAanpassen] = useState(false);
  const [soorten, setSoorten] = useState<{ sleutel: string; naam: string }[] | null>(null);
  if (!ai) return null;
  if (ai.stand === 'bezig') return <div data-ai-voorstel="bezig" role="status" style={{ fontSize: 12, color: '#8a949e' }}>AI leest de melding…</div>;
  const v = ai.voorstel;
  if (ai.stand !== 'klaar' || !v) {
    return <div data-ai-voorstel="geen" role="status" style={{ fontSize: 12, color: '#8a949e' }}>Geen AI-voorstel{ai.fout ? `: ${ai.fout}` : ''}.</div>;
  }
  const klaar = ai.gebruikt || ai.genegeerd;
  return (
    <section data-ai-voorstel="klaar" aria-label="AI-voorstel" style={{ border: `1px solid ${klaar ? '#2c343c' : GOUD}`, padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 5 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, letterSpacing: '.08em', textTransform: 'uppercase', color: klaar ? '#8a949e' : GOUD }}>
        <Icoon n="auto_awesome" s={14} />AI-voorstel
        <span style={{ flex: 1 }} />
        <span style={{ textTransform: 'none', letterSpacing: 0 }}>{ai.gebruikt ? 'overgenomen' : ai.genegeerd ? (ai.genegeerdReden === 'vals' ? 'valse melding' : 'niet nodig') : ''}</span>
      </div>
      <div data-ai-wat style={{ fontSize: 13, color: '#e6e9ec' }}><Wat v={{ ...v, indeling: 'melding' }} /></div>
      {v.samenvatting && <div style={{ fontSize: 12, color: '#c3cad1' }}>{v.samenvatting}</div>}
      <Citaten v={v} />
      {v.dubbel !== 'geen' && <div style={{ fontSize: 12, color: GOUD }}>Mogelijk dezelfde als {v.dubbel}{v.dubbel_reden ? `: ${v.dubbel_reden}` : ''}</div>}
      <EerderVals n={ai.eerderVals} />
      {!klaar && (aanpassen && soorten ? (
        <Aanpassen v={v} soorten={soorten} bezig={bezig} groot={groot} knopTekst="Neem over" annuleer={() => setAanpassen(false)}
          bevestig={w => doe(() => aiApi.overnemen(ai.id, { soort: w.soort === 'geen' ? false : w.soort, prioriteit: w.prioriteit, plek: w.plek.trim() || false }))} />
      ) : (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          <button style={goudKnop} disabled={bezig} onClick={() => doe(() => aiApi.overnemen(ai.id))}>Neem over</button>
          <button style={knop} disabled={bezig} onClick={() => { setAanpassen(true); if (!soorten) api.soorten(r.id).then(setSoorten).catch(() => setSoorten([])); }}>Pas aan</button>
          <button style={knop} disabled={bezig} onClick={() => doe(async () => { await aiApi.negeren(ai.id); return api.melding(r.id); })}>Niet nodig</button>
          <button style={{ ...knop, color: ROOD, borderColor: 'rgba(255,95,87,.5)' }} disabled={bezig}
            title="Een grap of valse melding: de melding wordt afgewezen, en het telt als waarschuwing bij dit nummer"
            onClick={() => doe(async () => { await aiApi.negeren(ai.id, 'vals'); return api.melding(r.id); })}>Valse melding</button>
        </div>
      ))}
    </section>
  );
}

// Gesprekken met melders (meldpagina) en via WhatsApp (Boaz, 09-12-2026).
// Geen ontwerp in het pakket: zelfde onderdelen als Berichten.tsx (donker,
// Barlow, goud = hier moet een mens naar kijken).
//
// - GesprekBlok: in het detail van een melding. Vaste teksten met één druk,
//   eigen tekst, en per bericht of het aankwam (WhatsApp).
// - GesprekkenPaneel: rechts in de meldkamer. Wat binnenkwam en nog geen
//   melding is (WhatsApp), met indelen: melding, informatie, of los bericht.
import { Fragment, useEffect, useRef, useState, type CSSProperties } from 'react';
import { aiApi, ApiFout, gesprekApi, inGroep, tijd, type Gesprek, type Melding, type MeldingDetail, type Prio, type Snelknop, type WhatsappContact, type WhatsappSjablonen, type WhatsappStand, type WhatsappTaak, type WhatsappTaakStatus, type InformatieUit, type WhatsappTaakSoort, type AiVoorstel, type GesprekSoort, telefoonApi, type TelefoonOproep, type TelefoonStand } from './api';
import { uuid7 } from './uuid7';

const ms = (size: number, extra: CSSProperties = {}): CSSProperties =>
  ({ fontFamily: "'Material Symbols Sharp'", fontSize: size, lineHeight: 1, fontFeatureSettings: "'liga'", ...extra });
const Icoon = ({ n, s, st }: { n: string; s: number; st?: CSSProperties }) => <span aria-hidden="true" style={ms(s, st)}>{n}</span>;
const GOUD = '#f2b33d', GROEN = '#4fd18b', ROOD = '#ff5f57', WA = '#25d366';
const klein: CSSProperties = { border: '1px solid #2c343c', background: 'transparent', color: '#c3cad1', padding: '4px 8px', cursor: 'pointer', fontSize: 12 };
const STATUS: Record<string, [string, string]> = {
  wacht: ['schedule', '#8a949e'], bezig: ['schedule', '#8a949e'], verstuurd: ['check', '#8a949e'], afgeleverd: ['done_all', '#8a949e'],
  gelezen: ['done_all', '#5cc8ff'], mislukt: ['error', ROOD], ontvangen: ['', ''],
};

let snelCache: Snelknop[] = [];

export function kanaalNaam(g: Gesprek) {
  if (g.contact) return `${g.contact.naam} · ${g.contact.groepNaam}${g.telefoon ? ' ' + g.telefoon : ''}`;
  if (g.kanaal === 'telefoon') return `Telefoon · ${g.telefoon ? 'beller ' + g.telefoon : 'afgeschermd nummer'}`;
  return g.kanaal === 'whatsapp' ? `WhatsApp${g.naam ? ' · ' + g.naam : ''}${g.telefoon ? ' ' + g.telefoon : ''}` : 'Melder via de meldpagina';
}

const TEL = '#5cc8ff';
/** Icoon en kleur per kanaal, overal hetzelfde. */
export function kanaalIcoon(g: Gesprek): [string, string] {
  if (g.contact) return ['badge', '#8a949e'];
  return g.kanaal === 'whatsapp' ? ['chat', WA] : g.kanaal === 'telefoon' ? ['call', TEL] : ['language', '#8a949e'];
}

const UITKOMST: Record<TelefoonOproep['uitkomst'], [string, string]> = {
  'gaat over': ['Gaat over', GOUD], 'in gesprek': ['In gesprek', TEL], opgenomen: ['Opgenomen', GROEN],
  voicemail: ['Voicemail ingesproken', GOUD], gemist: ['Gemist, geen voicemail', GOUD], opgehangen: ['Opgehangen vóór opnemen', GOUD],
};

/** Telefoon: elke keer dat deze beller belde, met hoe het afliep. Gemist is goud: daar moet iemand naar kijken. */
function Oproepen({ oproepen }: { oproepen: TelefoonOproep[] }) {
  return (
    <div role="list" aria-label="Oproepen" style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      {oproepen.map(o => {
        const [tekst, kleur] = UITKOMST[o.uitkomst];
        const duur = o.duurS != null ? ` · ${o.duurS < 60 ? o.duurS + ' s' : Math.round(o.duurS / 60) + ' min'}` : '';
        return (
          <div role="listitem" key={o.id} data-oproep={o.uitkomst}
            style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, fontSize: 12, padding: '5px 8px', border: '1px solid #232a31', borderLeft: `3px solid ${kleur}` }}>
            <Icoon n={o.uitkomst === 'voicemail' ? 'voicemail' : o.uitkomst === 'opgenomen' || o.uitkomst === 'in gesprek' ? 'call' : 'phone_missed'} s={15} st={{ color: kleur }} />
            <span style={{ color: kleur, fontWeight: 600 }}>{tekst}</span>
            <span style={{ color: '#8a949e' }}>
              {tijd(o.begin)}{o.opgenomenDoor && o.uitkomst !== 'gaat over' ? ` · door ${o.opgenomenDoor}` : ''}{duur}
            </span>
            <span style={{ marginLeft: 'auto', fontSize: 11, color: o.stroom === 'geen' && o.einde ? GOUD : '#8a949e' }}>
              {o.stroom === 'loopt' ? <><span className="sak-puls" style={{ color: ROOD }}>●</span> live uitschrijven</>
                : o.stroom === 'geen' ? (o.einde ? 'geen geluid ontvangen: geen tekst' : '')
                : o.fragmenten ? `${o.fragmenten} stuk${o.fragmenten === 1 ? '' : 'ken'} spraak` : 'geen spraak'}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Eén gesprek: de berichten en antwoorden. */
export function GesprekVenster({ g, bijgewerkt, compact = false }: { g: Gesprek; bijgewerkt: (g: Gesprek) => void; compact?: boolean }) {
  const [snel, setSnel] = useState<Snelknop[]>(snelCache);
  const [tekst, setTekst] = useState('');
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const onder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (snelCache.length) return;
    gesprekApi.lijst(null).then(d => { snelCache = d.snel; setSnel(d.snel); }).catch(() => {});
  }, []);
  useEffect(() => { onder.current?.scrollIntoView({ block: 'nearest' }); }, [g.berichten?.length]);
  // Open op het scherm = gelezen.
  useEffect(() => { if (g.ongelezen > 0) gesprekApi.gelezen(g.id).then(bijgewerkt).catch(() => {}); }, [g.id, g.ongelezen, bijgewerkt]);
  // Ook IN het gesprek moet een nieuw bericht opvallen (Boaz 17-12-2026): gelezen
  // gaat vanzelf, dus hier onthouden wat nieuw was. Goud tot iemand antwoordt of
  // in de berichten klikt.
  const [nieuw, setNieuw] = useState<Set<string>>(() => new Set());
  const bekend = useRef<{ gid: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    const ber = g.berichten;
    if (!ber) return;
    if (bekend.current?.gid !== g.id) {
      const inkomend = ber.filter(b => b.richting === 'in');
      bekend.current = { gid: g.id, ids: new Set(ber.map(b => b.id)) };
      setNieuw(new Set(g.ongelezen > 0 ? inkomend.slice(-g.ongelezen).map(b => b.id) : []));
      return;
    }
    const erbij = ber.filter(b => b.richting === 'in' && !bekend.current!.ids.has(b.id));
    for (const b of ber) bekend.current.ids.add(b.id);
    if (erbij.length) setNieuw(n => new Set([...n, ...erbij.map(b => b.id)]));
  }, [g.id, g.berichten]); // eslint-disable-line react-hooks/exhaustive-deps

  async function stuur(body: { tekst?: string; snelknop?: string }) {
    setBezig(true);
    try { bijgewerkt(await gesprekApi.stuur(g.id, { id: uuid7(), ...body })); setTekst(''); setFout(null); setNieuw(new Set()); }
    catch (e) { setFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }
  const dicht = !!g.gesloten;
  const buiten = g.kanaal === 'whatsapp' && g.venster && !g.venster.open;
  return (
    <div data-gesprek={g.id} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {(g.taken ?? []).length > 0 && (
        <div role="list" aria-label="Taken in dit gesprek" style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          {(g.taken ?? []).slice(-3).map(t => <TaakRegel key={t.id} t={t} metWie={false} />)}
        </div>
      )}
      {g.kanaal === 'telefoon' && <Oproepen oproepen={g.oproepen ?? []} />}
      {(g.eerder ?? []).length > 0 && (
        <details data-eerder style={{ fontSize: 12, color: '#8a949e' }}>
          <summary style={{ cursor: 'pointer' }}>Eerdere gesprekken met dit nummer ({g.eerder!.length})</summary>
          {g.eerder!.map(e => (
            <div key={e.id} style={{ borderLeft: '2px solid #2c343c', padding: '4px 0 4px 8px', margin: '4px 0' }}>
              <div style={{ fontSize: 11, letterSpacing: '.06em', textTransform: 'uppercase' }}>{e.evenement} · {tijd(e.gemaakt)}{e.bewaard ? ' · bewaard' : ''}</div>
              {e.berichten.map(b => (
                <div key={b.id} style={{ color: b.richting === 'in' ? '#c3cad1' : '#8a949e', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {b.richting === 'in' ? '› ' : '‹ '}{b.tekst} <span style={{ fontSize: 10 }}>{tijd(b.tijd)}</span>
                </div>
              ))}
            </div>
          ))}
        </details>
      )}
      <div onPointerDown={() => { if (nieuw.size) setNieuw(new Set()); }}
        style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: compact ? 260 : 340, overflowY: 'auto', padding: 2 }}>
        {(g.berichten ?? []).length === 0 && (
          <div style={{ fontSize: 12, color: '#8a949e' }}>
            {g.kanaal === 'web' ? 'De melder heeft nog niets geschreven. Je kunt wel al een vraag sturen: die ziet hij op de meldpagina.'
              : g.kanaal === 'telefoon' ? 'Nog geen tekst. Wat de beller zegt, verschijnt hier een paar seconden na elke zin.' : 'Nog geen berichten.'}
          </div>
        )}
        {(g.berichten ?? []).map((b, i, alle) => {
          const uit = b.richting === 'uit';
          const [ic, kl] = STATUS[b.status] ?? ['', ''];
          const isNieuw = nieuw.has(b.id);
          const eersteNieuw = isNieuw && !alle.slice(0, i).some(x => nieuw.has(x.id));
          return (
            <Fragment key={b.id}>
            {eersteNieuw && (
              <div role="separator" aria-label="Nieuwe berichten" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10, letterSpacing: '.1em', textTransform: 'uppercase', color: GOUD, margin: '2px 0' }}>
                <span style={{ flex: 1, borderTop: `1px solid ${GOUD}` }} />Nieuw<span style={{ flex: 1, borderTop: `1px solid ${GOUD}` }} />
              </div>
            )}
            <div data-richting={b.richting} data-automatisch={b.automatisch ?? undefined} data-nieuw={isNieuw ? '' : undefined}
              className={isNieuw ? 'sak-nieuw-bericht' : undefined}
              style={{ alignSelf: uit ? 'flex-end' : 'flex-start', maxWidth: '86%', padding: '6px 9px',
              background: uit ? '#1a2128' : isNieuw ? 'rgba(242,179,61,.18)' : 'rgba(242,179,61,.10)',
              border: `1px solid ${uit ? '#2c343c' : isNieuw ? GOUD : 'rgba(242,179,61,.45)'}`, borderLeft: isNieuw ? `4px solid ${GOUD}` : undefined }}>
              {b.automatisch === 'telefoon' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10, letterSpacing: '.08em', textTransform: 'uppercase', color: GOUD, marginBottom: 2 }}>
                  <Icoon n="graphic_eq" s={13} />{b.snelknop === 'telefoon:geen-tekst' ? 'Spraak' : 'Uitgeschreven, controleer'}
                </div>
              )}
              {b.snelknop === 'info' && <div style={{ fontSize: 10, letterSpacing: '.08em', textTransform: 'uppercase', color: '#8a949e', marginBottom: 2 }}>Informatie · aan contacten</div>}
              {b.snelknop === 'taak' && <div style={{ fontSize: 10, letterSpacing: '.08em', textTransform: 'uppercase', color: GOUD, marginBottom: 2 }}>Taak · met knoppen</div>}
              <div style={{ fontSize: 13, lineHeight: 1.4, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontStyle: b.snelknop === 'telefoon:geen-tekst' ? 'italic' : undefined }}>{b.tekst}</div>
              {b.fragment && <audio data-fragment={b.fragment} controls preload="none" src={telefoonApi.audio(b.fragment)} style={{ height: 28, width: 220, maxWidth: '100%', marginTop: 4 }} />}
              <div style={{ display: 'flex', gap: 5, alignItems: 'center', justifyContent: 'flex-end', fontSize: 11, color: '#8a949e', marginTop: 2 }}>
                {isNieuw && <span style={{ marginRight: 'auto', padding: '0 5px', background: GOUD, color: '#0a0c0e', fontWeight: 700, fontSize: 10, letterSpacing: '.06em', textTransform: 'uppercase' }}>Nieuw</span>}
                {b.automatisch === 'telefoon' ? (uit ? 'Meldkamer (telefoon)' : 'Beller')
                  : uit ? (b.automatisch ? 'Automatisch' : (b.door ?? 'Meldkamer')) : g.kanaal === 'whatsapp' ? (g.contact?.naam || g.naam || 'Afzender') : 'Melder'} · {tijd(b.tijd)}
                {uit && ic && b.automatisch !== 'telefoon' && <Icoon n={ic} s={13} st={{ color: kl }} />}
              </div>
              {b.status === 'mislukt' && <div role="alert" style={{ fontSize: 11, color: ROOD }}>Niet aangekomen{b.fout ? `: ${b.fout}` : ''}</div>}
            </div>
            </Fragment>
          );
        })}
        <div ref={onder} />
      </div>
      {dicht ? <div style={{ fontSize: 12, color: '#8a949e' }}>
        {g.verwijderd ? 'Dit gesprek is uit de meldkamer verwijderd. In het rapport staat het nog.'
          : `Dit gesprek is gesloten.${g.kanaal === 'whatsapp' ? ' Schrijft deze persoon weer, dan gaat het vanzelf open.' : g.kanaal === 'telefoon' ? ' Belt dit nummer weer, dan gaat het vanzelf open.' : ''}`}
      </div> : g.kanaal === 'telefoon' ? <div style={{ fontSize: 12, color: '#8a949e', lineHeight: 1.4 }}>
        Een beller kun je niet terugschrijven. Terugbellen kan vanaf de meldkamertelefoon{g.telefoon ? '' : ' (dit nummer is afgeschermd)'}; na indelen als melding staat het nummer bij de melding.
      </div> : <>
        {buiten && (
          <div style={{ fontSize: 12, color: GOUD, lineHeight: 1.4 }}>
            {g.laatstIn ? 'Laatste bericht van deze persoon is meer dan 24 uur oud.' : 'Deze persoon heeft nog niet geantwoord.'} WhatsApp staat dan alleen een goedgekeurd sjabloon toe
            {g.venster?.sjabloon ? ': je tekst gaat in het sjabloon.' : ', en dat is er nog niet (Beheer → WhatsApp → Sjablonen). Bellen kan wel.'}
          </div>
        )}
        <div role="group" aria-label="Vaste teksten" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {snel.map(s => (
            <button key={s.sleutel} disabled={bezig} title={s.tekst + (s.antwoorden?.length ? `\nKnoppen: ${s.antwoorden.join(' / ')}` : '')}
              onClick={() => stuur({ snelknop: s.sleutel })} style={{ ...klein, color: '#e6e9ec', display: 'flex', alignItems: 'center', gap: 4 }}>
              {s.antwoorden?.length ? <Icoon n="smart_button" s={14} st={{ color: GOUD }} /> : null}
              {s.tekst.length > 34 ? s.tekst.slice(0, 32) + '…' : s.tekst}
            </button>
          ))}
        </div>
        <form onSubmit={e => { e.preventDefault(); if (tekst.trim()) void stuur({ tekst }); }} style={{ display: 'flex', gap: 6 }}>
          <input aria-label="Antwoord aan de melder" value={tekst} onChange={e => setTekst(e.target.value)} maxLength={2000}
            placeholder={g.kanaal === 'whatsapp' ? 'Bericht via WhatsApp…' : 'Antwoord aan de melder…'}
            style={{ flex: 1, minWidth: 0, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '7px 9px', fontSize: 13 }} />
          <button type="submit" disabled={bezig || !tekst.trim()}
            style={{ border: 0, background: tekst.trim() ? GOUD : '#5b646d', color: '#0a0c0e', padding: '7px 11px', cursor: 'pointer', fontSize: 13 }}>Stuur</button>
        </form>
      </>}
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 12 }}>{fout}</div>}
    </div>
  );
}

/** In het detail van een melding: elk gesprek dat erbij hoort. */
export function GesprekBlok({ gesprekken, sectiekop, sectietitel, ververs }: {
  gesprekken: Gesprek[]; sectiekop: CSSProperties; sectietitel: CSSProperties; ververs: () => void;
}) {
  if (!gesprekken.length) return null;
  return (
    <div>
      <div style={sectiekop}>
        <span style={sectietitel}>Gesprek met de melder</span>
        {gesprekken.some(g => g.ongelezen > 0) && <span style={{ fontSize: 11, padding: '1px 6px', background: GOUD, color: '#0a0c0e' }}>nieuw</span>}
      </div>
      {gesprekken.map(g => (
        <div key={g.id} style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#8a949e' }}>
            <Icoon n={kanaalIcoon(g)[0]} s={15} st={{ color: kanaalIcoon(g)[1] }} />
            {kanaalNaam(g)}{g.soort === 'informatie' ? ' · extra informatie' : ''}
          </div>
          <GesprekVenster g={g} bijgewerkt={ververs} />
        </div>
      ))}
    </div>
  );
}

const TYPES = ['Vechtpartij', 'Overlast', 'Onwel', 'Verdachte situatie', 'Onveilige situatie', 'Overig'];

type Indeel = { type: string; prioriteit: Prio; locatie: string; melding: string; categorie?: string; ai?: string };
const PRIO_VOLG: Prio[] = ['P1', 'P2', 'P3'];
const hoogste = (a: Prio, b: Prio): Prio => (PRIO_VOLG.indexOf(a) <= PRIO_VOLG.indexOf(b) ? a : b);

function aiPlek(v: NonNullable<AiVoorstel['voorstel']>) {
  return v.plek !== 'onbekend' ? v.plek : v.plek_detail || 'plek onbekend';
}
/** Moet de meldkamer dit gesprek (nog of opnieuw) indelen? Ook een eerder los bericht
 *  waar daarna nieuwe berichten in kwamen: daar staat dan een nieuw AI-voorstel (18-12-2026). */
const teDoen = (g: Gesprek) => !g.gesloten && !g.meldingId && (g.soort === null || (g.soort === 'bericht' && !!g.ai));

function aiKort(ai: AiVoorstel) {
  const v = ai.voorstel!;
  if (v.indeling === 'bericht' || v.indeling === 'routine') return 'los bericht';
  if (v.indeling === 'informatie') return `informatie bij ${v.dubbel}`;
  return `${v.soort_naam ?? 'geen soort'} · ${v.prioriteit}`;
}

/** Het AI-voorstel (17-12-2026). Goud: een mens kijkt en beslist. De AI maakt niets aan en verstuurt niets. */
function AiKaart({ ai, bezig, neemOver, losBericht, vraag, vals }: {
  ai: AiVoorstel; bezig: boolean; neemOver: (i: Indeel) => void; losBericht: (id: string) => void; vraag: (tekst: string) => void;
  vals?: (id: string) => void;
}) {
  const v = ai.voorstel;
  const [tekst, setTekst] = useState(v?.vervolgvraag ?? '');
  useEffect(() => { setTekst(v?.vervolgvraag ?? ''); }, [ai.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (ai.stand === 'bezig') return <div data-ai-voorstel="bezig" role="status" style={{ fontSize: 12, color: '#8a949e' }}>AI kijkt mee…</div>;
  if (ai.stand !== 'klaar' || !v) {
    return <div data-ai-voorstel="geen" role="status" style={{ fontSize: 12, color: '#8a949e' }}>Geen AI-voorstel{ai.fout ? `: ${ai.fout}` : ''}. Deel het zelf in.</div>;
  }
  const melding = v.indeling === 'melding' || v.indeling === 'informatie';
  const regel = (wat: string, citaat: string) => citaat ? <span>{wat}: <q style={{ color: '#c3cad1' }}>{citaat}</q></span> : null;
  return (
    <section data-ai-voorstel="klaar" aria-label="AI-voorstel" style={{ border: `1px solid ${GOUD}`, padding: '7px 8px', display: 'flex', flexDirection: 'column', gap: 5 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, letterSpacing: '.08em', textTransform: 'uppercase', color: GOUD }}>
        <Icoon n="auto_awesome" s={14} />AI-voorstel<span style={{ flex: 1 }} /><span style={{ textTransform: 'none', letterSpacing: 0, color: '#8a949e' }}>{ai.berichten} bericht{ai.berichten === 1 ? '' : 'en'} gelezen</span>
      </div>
      <div data-ai-wat style={{ fontSize: 13, color: '#e6e9ec' }}>
        {v.indeling === 'melding' ? <>Melding: <b>{v.soort_naam ?? 'geen soort (te vaag)'}</b> · {aiPlek(v)} · <b>{v.prioriteit}</b></>
          : v.indeling === 'informatie' ? <>Hoort bij <b>{v.dubbel}</b>{v.dubbel_reden ? `: ${v.dubbel_reden}` : ''}</>
          : <>Los bericht, geen voorval</>}
      </div>
      {v.samenvatting && <div style={{ fontSize: 12, color: '#c3cad1' }}>{v.samenvatting}</div>}
      {melding && (v.citaten.soort || v.citaten.plek || v.citaten.prioriteit) && (
        <div style={{ fontSize: 11, color: '#8a949e', display: 'flex', flexWrap: 'wrap', gap: '2px 10px' }}>
          {regel('soort', v.citaten.soort)}{regel('plek', v.citaten.plek)}{regel('prioriteit', v.citaten.prioriteit)}
        </div>
      )}
      {v.ontbreekt.length > 0 && <div style={{ fontSize: 11, color: '#8a949e' }}>Ontbreekt nog: {v.ontbreekt.join(', ')}</div>}
      {!!ai.eerderVals && <div data-eerder-vals={ai.eerderVals} style={{ fontSize: 12, color: ROOD }}>Van dit nummer wees de meldkamer eerder {ai.eerderVals === 1 ? 'een melding' : `${ai.eerderVals} meldingen`} af als vals (grap).</div>}
      {ai.verouderd && <div style={{ fontSize: 11, color: GOUD }}>Daarna kwam er nog een bericht; er komt zo een nieuw voorstel.</div>}
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
        {melding ? (
          <button style={{ ...klein, borderColor: GOUD, color: GOUD }} disabled={bezig}
            onClick={() => neemOver({ type: v.type ?? 'Overig', categorie: v.soort !== 'geen' ? v.soort : undefined, prioriteit: v.prioriteit,
              locatie: v.plek !== 'onbekend' ? v.plek : v.plek_detail, melding: v.indeling === 'informatie' ? v.dubbel_id ?? '' : '', ai: ai.id })}>
            Neem over
          </button>
        ) : (
          <button style={{ ...klein, borderColor: GOUD, color: GOUD }} disabled={bezig} onClick={() => losBericht(ai.id)}>Klopt: los bericht</button>
        )}
        {vals && <button style={{ ...klein, color: ROOD, borderColor: 'rgba(255,95,87,.5)' }} disabled={bezig} onClick={() => vals(ai.id)}
          title="Een grap of valse melding: telt als waarschuwing bij dit nummer en als voorbeeld voor de AI">Valse melding</button>}
      </div>
      {v.vervolgvraag && (
        <div style={{ display: 'flex', gap: 4 }}>
          <input aria-label="Vervolgvraag" value={tekst} onChange={e => setTekst(e.target.value)} maxLength={1000}
            style={{ flex: 1, minWidth: 0, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '4px 6px', fontSize: 12 }} />
          <button style={klein} disabled={bezig || !tekst.trim()} onClick={() => vraag(tekst.trim())}>Stuur vraag</button>
        </div>
      )}
    </section>
  );
}

/** Rechts in de meldkamer: binnengekomen gesprekken, met indelen. */
export function GesprekkenPaneel({ project, meldingen, ververs, kies, sluit, toon, actief = true }: {
  /** Zonder `sluit` geen eigen kop (kolom Communicatie, tab Melders). `actief` is of die tab in beeld is:
   *  een gesprek op een verborgen tab halen we niet op, anders telt het ongezien als gelezen. */
  project: string; meldingen: Melding[]; ververs: number; kies: (meldingId: string) => void; sluit?: () => void; actief?: boolean;
  /** Van buiten openen (een kaartje "Nieuw bericht"): dit gesprek, opnieuw bij elke n. */
  toon?: { id: string; n: number } | null;
}) {
  const [d, setD] = useState<{ gesprekken: Gesprek[]; whatsapp: WhatsappStand; soorten?: GesprekSoort[] } | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [open, setOpen] = useState<Gesprek | null>(null);
  const [indeel, setIndeel] = useState<Indeel | null>(null);
  const [bezig, setBezig] = useState(false);
  const [modus, setModus] = useState<'gesprekken' | 'nieuw' | 'info' | 'taken' | 'contacten'>('gesprekken');
  const [toonGesloten, setToonGesloten] = useState(false);
  const [weg, setWeg] = useState<string | null>(null);   // verwijderen: eerst bevestigen (geen browserdialoog)
  const laad = () => gesprekApi.lijst(project).then(x => { setD(x); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  useEffect(() => { void laad(); }, [project, ververs]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open && actief) gesprekApi.een(open.id).then(setOpen).catch(() => {}); }, [ververs, actief]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!toon) return;
    setModus('gesprekken'); setIndeel(null);
    gesprekApi.een(toon.id).then(x => {
      setOpen(x); if (x.gesloten) setToonGesloten(true);
      requestAnimationFrame(() => document.querySelector(`[data-gesprek-rij="${x.id}"]`)?.scrollIntoView({ block: 'nearest' }));
    }).catch((e: ApiFout) => setFout(e.message));
  }, [toon?.id, toon?.n]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function doe(f: () => Promise<unknown>) {
    setBezig(true);
    try { await f(); setFout(null); } catch (e) { setFout((e as ApiFout).message); } finally { setBezig(false); }
  }
  const openMeldingen = meldingen.filter(m => m.status === 'Nieuw' || m.status === 'In behandeling');
  return (
    <aside aria-label="Gesprekken" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, background: '#0d1013', borderLeft: '1px solid #232a31' }}>
      {sluit && <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', borderBottom: '1px solid #232a31' }}>
        <Icoon n="chat" s={18} st={{ color: GOUD }} />
        <span style={{ font: "700 15px Barlow, sans-serif", flex: 1 }}>Gesprekken</span>
        <button onClick={sluit} aria-label="Sluit gesprekken" style={klein}><Icoon n="close" s={15} /></button>
      </div>}
      <div role="tablist" aria-label="WhatsApp" style={{ display: 'flex', borderBottom: '1px solid #232a31' }}>
        {([['gesprekken', 'forum', 'Gesprekken'], ['nieuw', 'add_comment', 'Nieuw'], ['info', 'campaign', 'Info'], ['taken', 'assignment', 'Taken'], ['contacten', 'contacts', 'Contacten']] as const).map(([k, ic, n]) => (
          <button key={k} role="tab" aria-selected={modus === k} onClick={() => setModus(k)}
            style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, padding: '8px 4px', border: 0,
              borderBottom: `2px solid ${modus === k ? GOUD : 'transparent'}`, background: 'transparent', color: modus === k ? '#e6e9ec' : '#8a949e', cursor: 'pointer', fontSize: 12 }}>
            <Icoon n={ic} s={15} />{n}
          </button>
        ))}
      </div>
      {modus === 'nieuw' && <NieuwGesprek project={project} aangesloten={!!d?.whatsapp.aangesloten}
        klaar={g => { setModus('gesprekken'); setOpen(g); void laad(); }} />}
      {modus === 'info' && <InformatieFormulier project={project} />}
      {modus === 'taken' && <TakenPaneel project={project} meldingen={meldingen} ververs={ververs} kies={kies} aangesloten={!!d?.whatsapp.aangesloten} />}
      {modus === 'contacten' && <ContactenPaneel project={project} />}
      {modus === 'gesprekken' && <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        {d && (
          <div style={{ fontSize: 12, color: d.whatsapp.aangesloten ? '#8a949e' : GOUD, display: 'flex', gap: 6, alignItems: 'center' }}>
            <Icoon n="chat" s={14} st={{ color: d.whatsapp.aangesloten ? WA : '#5b646d' }} />
            {d.whatsapp.aangesloten
              ? (d.whatsapp.project ? `WhatsApp aan, berichten komen binnen bij ${d.whatsapp.project.naam}.` : 'WhatsApp aangesloten, maar aan geen evenement gekoppeld (Beheer).')
              : 'WhatsApp is nog niet aangesloten. Gesprekken via de meldpagina werken wel.'}
          </div>
        )}
        {fout && <div role="alert" style={{ color: ROOD, fontSize: 12 }}>{fout}</div>}
        {d === null && !fout && <div style={{ fontSize: 13, color: '#8a949e' }}>Laden…</div>}
        {d && d.gesprekken.filter(g => !g.gesloten).length === 0 && (
          <div style={{ fontSize: 13, color: '#8a949e', padding: '10px 0' }}>Geen open gesprekken. Als een melder of iemand via WhatsApp schrijft, staat het hier.</div>
        )}
        {d && (() => {
          const gesloten = d.gesprekken.filter(g => g.gesloten);
          const rij = (g: Gesprek) => {
          const kies_ = () => { if (g.meldingId) kies(g.meldingId); else { setOpen(g); setIndeel(null); } };
          const aan = open?.id === g.id;
          return (
            <div key={g.id} data-gesprek-rij={g.id} data-gesloten={g.gesloten ? '' : undefined} style={{ border: `1px solid ${teDoen(g) ? GOUD : aan ? '#3a434c' : '#232a31'}`, background: aan ? '#12161a' : 'transparent', opacity: g.gesloten && !aan ? 0.75 : 1 }}>
              <button onClick={kies_} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '8px 9px', border: 0, background: 'transparent', color: '#e6e9ec', cursor: 'pointer', textAlign: 'left' }}>
                <Icoon n={kanaalIcoon(g)[0]} s={17} st={{ color: kanaalIcoon(g)[1] }} />
                <span style={{ flex: 1, minWidth: 0, fontSize: 13 }}>
                  {kanaalNaam(g)}
                  <span style={{ display: 'block', fontSize: 11, color: teDoen(g) ? GOUD : '#8a949e' }}>
                    {teDoen(g) ? (g.soort === 'bericht' ? 'Nieuw bericht na een los bericht' : 'Nog niet ingedeeld') : g.soort === null ? 'Nog niet ingedeeld' : g.soort === 'bericht' ? 'Los bericht' : g.soort === 'informatie' ? 'Informatie bij een melding' : g.soort === 'personeel' ? 'Eigen team' : 'Bij een melding'}
                    {g.laatst ? ` · ${tijd(g.laatst)}` : ''}{g.gesloten ? ' · gesloten' : ''}
                    {g.ai?.stand === 'klaar' && g.ai.voorstel && <span data-ai-kort style={{ color: GOUD }}> · AI: {aiKort(g.ai)}</span>}
                  </span>
                </span>
                {g.bewaard && <span role="img" title="Bewaard: blijft staan, ook na het evenement" aria-label="Bewaard"><Icoon n="push_pin" s={15} st={{ color: '#c3cad1' }} /></span>}
                {g.ongelezen > 0 && <span style={{ minWidth: 20, padding: '1px 5px', background: GOUD, color: '#0a0c0e', font: "700 11px 'JetBrains Mono',monospace", textAlign: 'center' }}>{g.ongelezen}</span>}
              </button>
              {aan && open && (
                <div style={{ padding: '0 9px 9px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <GesprekVenster g={open} compact bijgewerkt={x => { setOpen(x); void laad(); }} />
                  {teDoen(open) && open.ai && indeel === null && (
                    <AiKaart ai={open.ai} bezig={bezig}
                      neemOver={v => setIndeel(v)}
                      losBericht={id => doe(async () => { setOpen(await gesprekApi.indelen(open.id, { soort: 'bericht', ai_voorstel: id })); await laad(); })}
                      vraag={tekst => doe(async () => { setOpen(await gesprekApi.stuur(open.id, { id: uuid7(), tekst })); })}
                      vals={id => doe(async () => { await aiApi.negeren(id, 'vals'); setOpen(await gesprekApi.een(open.id)); await laad(); })} />
                  )}
                  {teDoen(open) && (indeel === null ? (
                    <div role="group" aria-label="Indelen" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      <span style={{ width: '100%', fontSize: 11, color: '#8a949e', letterSpacing: '.08em', textTransform: 'uppercase' }}>Indelen als</span>
                      <button style={{ ...klein, borderColor: GOUD, color: GOUD }} onClick={() => setIndeel({ type: 'Overig', prioriteit: 'P2', locatie: '', melding: '' })}>Melding / informatie</button>
                      <button style={klein} disabled={bezig} onClick={() => doe(async () => { setOpen(await gesprekApi.indelen(open.id, { soort: 'bericht' })); await laad(); })}>Los bericht</button>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, borderTop: '1px solid #232a31', paddingTop: 8 }}>
                      <div style={{ fontSize: 12, color: '#8a949e' }}>Nieuwe melding:{indeel.ai && <span style={{ color: GOUD }}> ingevuld met het AI-voorstel, controleer het</span>}</div>
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {indeel.categorie !== undefined && (d?.soorten ?? []).length > 0 ? (
                          <select aria-label="Soort melding" value={indeel.categorie} onChange={e => {
                            const so = d!.soorten!.find(x => x.sleutel === e.target.value);
                            setIndeel({ ...indeel, categorie: e.target.value, type: so?.type ?? indeel.type, prioriteit: so ? hoogste(indeel.prioriteit, so.standaard_prioriteit) : indeel.prioriteit });
                          }} style={{ background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '4px 6px', fontSize: 12 }}>
                            {d!.soorten!.map(x => <option key={x.sleutel} value={x.sleutel}>{x.naam}</option>)}
                          </select>
                        ) : (
                          <select aria-label="Soort melding" value={indeel.type} onChange={e => setIndeel({ ...indeel, type: e.target.value })}
                            style={{ background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '4px 6px', fontSize: 12 }}>
                            {TYPES.map(t => <option key={t}>{t}</option>)}
                          </select>
                        )}
                        {(['P1', 'P2', 'P3'] as Prio[]).map(p => (
                          <button key={p} aria-pressed={indeel.prioriteit === p} onClick={() => setIndeel({ ...indeel, prioriteit: p })}
                            style={{ ...klein, background: indeel.prioriteit === p ? '#2c343c' : 'transparent', color: '#e6e9ec' }}>{p}</button>
                        ))}
                        <input aria-label="Locatie" value={indeel.locatie} onChange={e => setIndeel({ ...indeel, locatie: e.target.value })} placeholder="Locatie"
                          style={{ flex: 1, minWidth: 90, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '4px 6px', fontSize: 12 }} />
                      </div>
                      <button disabled={bezig} style={{ ...klein, borderColor: GOUD, color: GOUD }}
                        onClick={() => doe(async () => { const x = await gesprekApi.indelen(open.id, { soort: 'melding', type: indeel.type, prioriteit: indeel.prioriteit, locatie: indeel.locatie, ...(indeel.categorie ? { categorie: indeel.categorie } : {}), ...(indeel.ai ? { ai_voorstel: indeel.ai } : {}) }); setOpen(null); await laad(); if (x.meldingId) kies(x.meldingId); })}>
                        Maak melding
                      </button>
                      <div style={{ fontSize: 12, color: '#8a949e' }}>Of: extra informatie bij een open melding:</div>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <select aria-label="Bij melding" value={indeel.melding} onChange={e => setIndeel({ ...indeel, melding: e.target.value })}
                          style={{ flex: 1, minWidth: 0, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '4px 6px', fontSize: 12 }}>
                          <option value="">Kies een melding…</option>
                          {openMeldingen.map(m => <option key={m.id} value={m.id}>{m.nummer} · {m.type} · {m.locatie || 'onbekend'}</option>)}
                        </select>
                        <button disabled={bezig || !indeel.melding} style={klein}
                          onClick={() => doe(async () => { await gesprekApi.indelen(open.id, { soort: 'informatie', melding: indeel.melding, ...(indeel.ai ? { ai_voorstel: indeel.ai } : {}) }); setOpen(null); await laad(); kies(indeel.melding); })}>
                          Koppel
                        </button>
                      </div>
                      <button style={{ ...klein, alignSelf: 'flex-start' }} onClick={() => setIndeel(null)}>Annuleer</button>
                    </div>
                  ))}
                  <div role="group" aria-label="Gesprek bewaren of sluiten" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    <button style={{ ...klein, display: 'flex', gap: 4, alignItems: 'center' }} disabled={bezig} aria-pressed={!!open.bewaard}
                      title="Een bewaard gesprek blijft staan, ook als het gesloten is en het evenement voorbij"
                      onClick={() => doe(async () => { setOpen(await gesprekApi.bewaren(open.id, !open.bewaard)); await laad(); })}>
                      <Icoon n="push_pin" s={14} />{open.bewaard ? 'Niet meer bewaren' : 'Bewaren'}
                    </button>
                    {!open.gesloten && open.soort !== 'melding' && (
                      <button style={klein} disabled={bezig}
                        onClick={() => doe(async () => { setOpen(await gesprekApi.sluiten(open.id)); await laad(); })}>Gesprek sluiten</button>
                    )}
                    {open.gesloten && (
                      <button style={klein} disabled={bezig}
                        onClick={() => doe(async () => { setOpen(await gesprekApi.heropenen(open.id)); await laad(); })}>Weer openen</button>
                    )}
                    {!open.meldingId && (weg === open.id ? (
                      <>
                        <button style={{ ...klein, borderColor: ROOD, color: ROOD }} disabled={bezig}
                          onClick={() => doe(async () => { await gesprekApi.verwijderen(open.id); setWeg(null); setOpen(null); await laad(); })}>Ja, uit de meldkamer halen</button>
                        <button style={klein} onClick={() => setWeg(null)}>Nee</button>
                      </>
                    ) : (
                      <button style={klein} disabled={bezig} title="Weg uit de meldkamer. In het rapport blijft het staan." onClick={() => setWeg(open.id)}>Verwijderen</button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
          };
          return <>
            {d.gesprekken.filter(g => !g.gesloten).map(rij)}
            {gesloten.length > 0 && (
              <button onClick={() => setToonGesloten(!toonGesloten)} aria-expanded={toonGesloten}
                style={{ ...klein, border: 0, padding: '6px 0', display: 'flex', gap: 4, alignItems: 'center', color: '#8a949e', textAlign: 'left' }}>
                <Icoon n={toonGesloten ? 'expand_less' : 'expand_more'} s={16} />
                Gesloten ({gesloten.length}) · blijven staan zolang het evenement loopt, of als ze bewaard zijn
              </button>
            )}
            {toonGesloten && gesloten.map(rij)}
          </>;
        })()}
      </div>}
    </aside>
  );
}

/** Beheer (alleen beheerder): staat WhatsApp aan, en bij welk evenement komen nieuwe gesprekken binnen. */
export function WhatsappBeheer({ projecten, paneel, kop }: { projecten: { id: string; naam: string }[]; paneel: CSSProperties; kop: CSSProperties }) {
  const [st, setSt] = useState<WhatsappStand | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  useEffect(() => { gesprekApi.whatsapp().then(setSt).catch((e: ApiFout) => setFout(e.status === 403 ? null : e.message)); }, []);
  if (!st && !fout) return null;     // geen beheerder: niet tonen
  return (
    <section style={paneel} aria-label="WhatsApp">
      <div style={kop}>WhatsApp</div>
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 13 }}>{fout}</div>}
      {st && <>
        <div style={{ color: st.aangesloten ? GROEN : GOUD, fontSize: 13 }}>
          {st.aangesloten ? `● Aangesloten via ${st.aanbieder === 'twilio' ? 'Twilio' : 'Meta'}` : <>○ Nog niet aangesloten: vul de sleutels in onder <a href="/sak/systeem" style={{ color: GOUD }}>Systeem</a>.</>}
          {st.aangesloten && !st.sjabloon && <span style={{ color: '#8a949e' }}> · geen sjabloon: na 24 uur stilte kun je niet meer terugschrijven</span>}
        </div>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, flexWrap: 'wrap' }}>
          Nieuwe gesprekken komen binnen bij
          <select aria-label="WhatsApp-evenement" value={st.project?.id ?? ''}
            onChange={e => gesprekApi.koppel(e.target.value || null).then(setSt).catch((x: ApiFout) => setFout(x.message))}
            style={{ background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '5px 8px', fontSize: 13 }}>
            <option value="">geen (niet aannemen)</option>
            {projecten.map(p => <option key={p.id} value={p.id}>{p.naam}</option>)}
          </select>
        </label>
        <div style={{ fontSize: 12, color: '#8a949e' }}>Berichten van onbekende nummers komen in de meldkamer onder Melders; daar deel je ze in als melding, informatie of los bericht.</div>
        <AntwoordenBeheer st={st} setSt={setSt} />
        <SjablonenBeheer gewijzigd={() => { gesprekApi.whatsapp().then(setSt).catch(() => {}); }} />
      </>}
    </section>
  );
}

/** Beheer (alleen beheerder): de telefoonlijn. Het nummer, bij welk evenement, naar wie hij doorschakelt,
 *  en of er voicemail is. Uit = de beller hoort dat er nu niemand is (met 112), SAK bewaart niets. */
export function TelefoonBeheer({ projecten, paneel, kop }: { projecten: { id: string; naam: string }[]; paneel: CSSProperties; kop: CSSProperties }) {
  const [st, setSt] = useState<TelefoonStand | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [klaar, setKlaar] = useState(false);
  const [f, setF] = useState({ nummer: '', naam: '', project: '', aan: false, begroeting: '', belduur: 20, voicemail: true,
    doorschakelen: [{ naam: '', nummer: '' }] as { naam: string; nummer: string }[] });
  const [bezig, setBezig] = useState(false);
  function neem(s: TelefoonStand, nummer?: string) {
    setSt(s);
    // Na opslaan: dezelfde lijn houden (er kan er meer dan één zijn), anders de eerste.
    const cijfers = (x: string) => x.replace(/\D/g, '').replace(/^0(?=[1-9])/, '31');
    const l = (nummer && s.lijnen.find(x => cijfers(x.nummer) === cijfers(nummer))) || s.lijnen[0];
    if (l) setF({ nummer: l.nummer, naam: l.naam, project: l.project?.id ?? '', aan: l.aan, begroeting: l.begroeting, belduur: l.belduur,
      voicemail: l.voicemail, doorschakelen: l.doorschakelen.length ? l.doorschakelen.map(d => ({ naam: d.naam, nummer: '+' + d.nummer })) : [{ naam: '', nummer: '' }] });
  }
  useEffect(() => { telefoonApi.lees().then(neem).catch((e: ApiFout) => setFout(e.status === 403 ? null : e.message)); }, []);
  if (!st && !fout) return null;
  async function opslaan() {
    setBezig(true); setKlaar(false);
    try {
      neem(await telefoonApi.opslaan({ ...f, project: f.project || null, doorschakelen: f.doorschakelen.filter(d => d.nummer.trim()) }), f.nummer);
      setFout(null); setKlaar(true);
    } catch (e) { setFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }
  const zet = (x: Partial<typeof f>) => { setF(o => ({ ...o, ...x })); setKlaar(false); };
  const basis = typeof location !== 'undefined' ? location.origin : '';
  return (
    <section style={paneel} aria-label="Telefoonlijn">
      <div style={kop}>Telefoonlijn</div>
      {st && <>
        <div style={{ color: st.aangesloten ? GROEN : GOUD, fontSize: 13 }}>
          {st.aangesloten ? '● Twilio aangesloten' : <>○ Twilio nog niet aangesloten: vul Account SID en Auth token in onder <a href="/sak/systeem" style={{ color: GOUD }}>Systeem</a>.</>}
        </div>
        <div data-herkenner={st.herkenner.stand} style={{ fontSize: 12, color: st.herkenner.stand === 'aan' ? '#8a949e' : GOUD }}>
          {st.herkenner.stand === 'aan' ? `Live uitschrijven met ${st.herkenner.door} (dezelfde als het portoverkeer).` : st.herkenner.uitleg}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}><span style={label}>Nummer</span>
            <input aria-label="Nummer van de lijn" value={f.nummer} onChange={e => zet({ nummer: e.target.value })} placeholder="085 369 8368" style={veld} /></label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}><span style={label}>Naam (voor jezelf)</span>
            <input aria-label="Naam van de lijn" value={f.naam} onChange={e => zet({ naam: e.target.value })} placeholder="Hulplijn evenement" maxLength={60} style={veld} /></label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}><span style={label}>Evenement</span>
            <select aria-label="Evenement van de lijn" value={f.project} onChange={e => zet({ project: e.target.value })} style={veld}>
              <option value="">geen</option>
              {projecten.map(p => <option key={p.id} value={p.id}>{p.naam}</option>)}
            </select></label>
        </div>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
          <input type="checkbox" aria-label="Lijn aan" checked={f.aan} onChange={e => zet({ aan: e.target.checked })} />
          Aan: gesprekken komen binnen in de meldkamer onder Melders
        </label>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={label}>Doorschakelen naar (gaan tegelijk over)</span>
          {f.doorschakelen.map((d, i) => (
            <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 6 }}>
              <input aria-label={`Naam doorschakelnummer ${i + 1}`} value={d.naam} placeholder="Meldkamer 1" maxLength={40} style={veld}
                onChange={e => zet({ doorschakelen: f.doorschakelen.map((x, j) => j === i ? { ...x, naam: e.target.value } : x) })} />
              <input aria-label={`Doorschakelnummer ${i + 1}`} value={d.nummer} placeholder="06 …" inputMode="tel" style={veld}
                onChange={e => zet({ doorschakelen: f.doorschakelen.map((x, j) => j === i ? { ...x, nummer: e.target.value } : x) })} />
              <button type="button" aria-label={`Doorschakelnummer ${i + 1} weghalen`} style={klein}
                onClick={() => zet({ doorschakelen: f.doorschakelen.filter((_, j) => j !== i) })}>×</button>
            </div>
          ))}
          {f.doorschakelen.length < 10 && <button type="button" style={{ ...klein, alignSelf: 'flex-start' }}
            onClick={() => zet({ doorschakelen: [...f.doorschakelen, { naam: '', nummer: '' }] })}>+ nummer</button>}
          {!f.doorschakelen.some(d => d.nummer.trim()) && <span style={{ fontSize: 12, color: GOUD }}>Geen nummer: elke beller krijgt meteen de voicemail.</span>}
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>Laten overgaan
            <input type="number" aria-label="Belduur in seconden" min={5} max={60} value={f.belduur}
              onChange={e => zet({ belduur: Math.max(5, Math.min(60, Number(e.target.value) || 20)) })} style={{ ...veld, width: 64 }} /> s</label>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" aria-label="Voicemail" checked={f.voicemail} onChange={e => zet({ voicemail: e.target.checked })} />
            daarna voicemail</label>
        </div>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}><span style={label}>Begroeting (leeg = de vaste tekst)</span>
          <textarea aria-label="Begroeting" value={f.begroeting} onChange={e => zet({ begroeting: e.target.value })} maxLength={400} rows={2}
            placeholder={st.lijnen[0]?.standaardBegroeting ?? 'U belt met de beveiliging van dit evenement. Bij direct levensgevaar: hang op en bel 112.'} style={{ ...veld, resize: 'vertical' }} /></label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button type="button" disabled={bezig || !f.nummer.trim()} onClick={() => void opslaan()} style={knopGoud}>Opslaan</button>
          {klaar && <span role="status" style={{ color: GROEN, fontSize: 13 }}>Opgeslagen</span>}
        </div>
        <details style={{ fontSize: 12, color: '#8a949e' }}>
          <summary style={{ cursor: 'pointer' }}>Adressen voor Twilio</summary>
          <div style={{ lineHeight: 1.6 }}>
            A call comes in: <code style={{ color: '#e6e9ec' }}>{basis + st.webhooks.binnen}</code><br />
            Call status changes: <code style={{ color: '#e6e9ec' }}>{basis + st.webhooks.status}</code><br />
            Beide met methode POST. Bij een SIP Domain (doorschakelen vanuit CheapConnect) dezelfde adressen; zie docs/telefoon.md.
          </div>
        </details>
      </>}
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 13 }}>{fout}</div>}
    </section>
  );
}

// ---------------------------------------------------------------- WhatsApp vanuit de meldkamer (Boaz, 14-12-2026)
// Gesprek starten, taken met afvinkknoppen, contacten met toestemming.

const veld: CSSProperties = { fontFamily: 'inherit', background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, width: '100%', minWidth: 0, boxSizing: 'border-box' };
const label: CSSProperties = { fontSize: 11, color: '#8a949e', letterSpacing: '.08em', textTransform: 'uppercase' };
const knopGoud: CSSProperties = { border: 0, background: GOUD, color: '#0a0c0e', padding: '7px 12px', cursor: 'pointer', fontSize: 13, fontWeight: 700 };
// Goud = hier moet een mens naar kijken (Lukt niet). Groen = klaar.
const TAAK_KLEUR: Record<WhatsappTaakStatus, string> = {
  Verstuurd: '#8a949e', Opgepakt: '#5cc8ff', Afgerond: GROEN, 'Lukt niet': GOUD, Ingetrokken: '#5b646d',
};

// Extern personeel (Boaz, 15-12-2026): andere knoppen in WhatsApp, dus ook andere woorden voor de stand.
const SOORT: Record<WhatsappTaakSoort, { naam: string; uitleg: string; titel: string; plek: string; knoppen: string[]; stand: Partial<Record<WhatsappTaakStatus, string>> }> = {
  taak: { naam: 'Taak', uitleg: 'Iets wat gedaan moet worden.', titel: 'Wat moet er gebeuren?', plek: 'Plek (mag leeg)',
    knoppen: ['Ik pak het op', 'Klaar', 'Lukt niet'], stand: {} },
  inzet: { naam: 'Inzetverzoek', uitleg: 'Extern vragen om te komen: politie, handhaving, straatcoach, inhuur.', titel: 'Waarvoor? Bijv. persoon weigert te vertrekken',
    plek: 'Plek (mag leeg)', knoppen: ['Ik kom eraan', 'Afgehandeld', 'Kan niet'], stand: { Opgepakt: 'Komt eraan', Afgerond: 'Afgehandeld', 'Lukt niet': 'Kan niet' } },
  dienst: { naam: 'Melden voor dienst', uitleg: 'Extern of ingehuurd personeel laten melden bij aankomst.', titel: 'Bijv. dienst vanaf 22:00',
    plek: 'Meld je bij (mag leeg)', knoppen: ['Ik ben er', 'Ik kom later', 'Lukt niet'], stand: { Opgepakt: 'Komt later', Afgerond: 'Is er' } },
};

function NietAangesloten() {
  return <div style={{ fontSize: 12, color: GOUD, lineHeight: 1.4 }}>WhatsApp is nog niet aangesloten. Een beheerder zet het aan onder Systeem.</div>;
}

/** Eén regel per persoon: wie, welke taak, en hoever. */
export function TaakRegel({ t, metWie = true, metTitel = true, intrekken }: { t: WhatsappTaak; metWie?: boolean; metTitel?: boolean; intrekken?: (t: WhatsappTaak) => void }) {
  const k = TAAK_KLEUR[t.status];
  const tijdVan = t.tijden[t.status] ?? t.gemaakt;
  return (
    <div role="listitem" data-taak={t.id} data-status={t.status} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, padding: '4px 6px', border: `1px solid ${t.status === 'Lukt niet' ? GOUD : '#232a31'}` }}>
      <span style={{ width: 8, height: 8, borderRadius: 4, background: k, flex: 'none' }} />
      <span style={{ flex: 1, minWidth: 0 }}>
        {metWie ? <b style={{ fontWeight: 600 }}>{t.wie}</b> : null}{metWie && metTitel ? ' · ' : ''}{metTitel ? t.titel : <span style={{ color: '#8a949e' }}> · {t.groepNaam}</span>}
        {t.bericht === 'mislukt' && <span role="alert" style={{ display: 'block', color: ROOD }}>Niet aangekomen{t.fout ? `: ${t.fout}` : ''}</span>}
      </span>
      <span style={{ color: k, whiteSpace: 'nowrap' }}>{SOORT[t.soort ?? 'taak']?.stand[t.status] ?? t.status} {tijd(tijdVan)}</span>
      {intrekken && (t.status === 'Verstuurd' || t.status === 'Opgepakt' || t.status === 'Lukt niet') && (
        <button onClick={() => intrekken(t)} aria-label={`Intrekken: ${t.titel} (${t.wie})`} title="Intrekken" style={{ ...klein, padding: '2px 5px' }}><Icoon n="close" s={13} /></button>
      )}
    </div>
  );
}

/** Een nieuw gesprek: met een contact, of met een nummer. */
function NieuwGesprek({ project, aangesloten, klaar }: { project: string; aangesloten: boolean; klaar: (g: Gesprek) => void }) {
  const [contacten, setContacten] = useState<WhatsappContact[]>([]);
  const [wie, setWie] = useState('');
  const [tel, setTel] = useState('');
  const [naam, setNaam] = useState('');
  const [tekst, setTekst] = useState('');
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  useEffect(() => { gesprekApi.contacten(project).then(d => setContacten(d.contacten.filter(c => !c.afgemeld))).catch(() => {}); }, [project]);
  async function stuur() {
    setBezig(true);
    try {
      klaar(await gesprekApi.starten({ id: uuid7(), project, tekst, ...(wie ? { contact: wie } : { telefoon: tel, naam }) }));
    } catch (e) { setFout((e as ApiFout).message); } finally { setBezig(false); }
  }
  return (
    <form aria-label="Nieuw WhatsApp-gesprek" onSubmit={e => { e.preventDefault(); void stuur(); }}
      style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8, overflowY: 'auto' }}>
      {!aangesloten && <NietAangesloten />}
      <span style={label}>Aan</span>
      <select aria-label="Contact" value={wie} onChange={e => setWie(e.target.value)} style={veld}>
        <option value="">Een ander nummer…</option>
        {contacten.map(c => <option key={c.id} value={c.id}>{c.naam} · {c.groepNaam} {c.telefoon ?? ''}</option>)}
      </select>
      {!wie && <div style={{ display: 'flex', gap: 6 }}>
        <input aria-label="Telefoonnummer" value={tel} onChange={e => setTel(e.target.value)} placeholder="06 12345678 of +32…" inputMode="tel" style={{ ...veld, flex: 3 }} />
        <input aria-label="Naam" value={naam} onChange={e => setNaam(e.target.value)} placeholder="Naam (mag leeg)" maxLength={100} style={{ ...veld, flex: 2 }} />
      </div>}
      <span style={label}>Eerste bericht</span>
      <textarea aria-label="Eerste bericht" value={tekst} onChange={e => setTekst(e.target.value)} maxLength={2000} rows={4} style={{ ...veld, resize: 'vertical' }} />
      <div style={{ fontSize: 12, color: '#8a949e', lineHeight: 1.4 }}>
        Gaat via het sjabloon "Hallo, hier de meldkamer van de beveiliging bij (evenement)": dat eist WhatsApp voor wie de laatste 24 uur niets stuurde.
        Antwoordt de persoon, dan chat je daarna vrij. App alleen wie zijn nummer gaf en een bericht verwacht.
        Loopt er al een gesprek met dit nummer, dan komt het daarin.
      </div>
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 12 }}>{fout}</div>}
      <button type="submit" disabled={bezig || !tekst.trim() || (!wie && !tel.trim())} style={{ ...knopGoud, alignSelf: 'flex-start', opacity: bezig || !tekst.trim() || (!wie && !tel.trim()) ? 0.5 : 1 }}>Start gesprek</button>
    </form>
  );
}

/** Een taak via WhatsApp: aan personen en/of hele groepen. */
export function TaakFormulier({ project, melding, meldingen, klaar, annuleer }: {
  project: string; melding?: string; meldingen?: Melding[]; klaar: (meldingId: string) => void; annuleer?: () => void;
}) {
  const [d, setD] = useState<{ contacten: WhatsappContact[]; groepen: { id: string; naam: string }[]; aangesloten: boolean } | null>(null);
  const [titel, setTitel] = useState('');
  const [locatie, setLocatie] = useState('');
  const [soort, setSoort] = useState<WhatsappTaakSoort>('taak');
  const [bij, setBij] = useState(melding ?? '');
  const [groepen, setGroepen] = useState<string[]>([]);
  const [wie, setWie] = useState<string[]>([]);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  useEffect(() => {
    gesprekApi.contacten(project).then(x => setD({ contacten: x.contacten.filter(c => !c.afgemeld), groepen: x.groepen, aangesloten: x.whatsapp.aangesloten }))
      .catch((e: ApiFout) => setFout(e.message));
  }, [project]);
  const perGroep = (g: string) => (d?.contacten ?? []).filter(c => inGroep(c, g)).length;
  const aantal = new Set([...(d?.contacten ?? []).filter(c => groepen.some(g => inGroep(c, g)) || wie.includes(c.id)).map(c => c.id)]).size;
  const wissel = (l: string[], x: string) => l.includes(x) ? l.filter(y => y !== x) : [...l, x];
  async function stuur() {
    setBezig(true);
    try {
      const r = await gesprekApi.taakUitzetten({ id: uuid7(), project, titel, locatie, ...(bij ? { melding: bij } : {}), contacten: wie, groepen, soort });
      klaar(r.meldingId);
    } catch (e) { setFout((e as ApiFout).message); } finally { setBezig(false); }
  }
  const openM = (meldingen ?? []).filter(m => m.status === 'Nieuw' || m.status === 'In behandeling');
  return (
    <form aria-label="Taak via WhatsApp" onSubmit={e => { e.preventDefault(); void stuur(); }} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {d && !d.aangesloten && <NietAangesloten />}
      <div role="radiogroup" aria-label="Soort" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
        {(Object.keys(SOORT) as WhatsappTaakSoort[]).map(k => (
          <button type="button" key={k} role="radio" aria-checked={soort === k} onClick={() => setSoort(k)} title={SOORT[k].uitleg}
            style={{ ...klein, borderColor: soort === k ? GOUD : '#2c343c', color: soort === k ? GOUD : '#c3cad1' }}>{SOORT[k].naam}</button>
        ))}
      </div>
      {soort !== 'taak' && <div style={{ fontSize: 12, color: '#8a949e', lineHeight: 1.4 }}>{SOORT[soort].uitleg}</div>}
      <input aria-label="Taak" value={titel} onChange={e => setTitel(e.target.value)} placeholder={SOORT[soort].titel} maxLength={200} style={veld} />
      <input aria-label="Plek" value={locatie} onChange={e => setLocatie(e.target.value)} placeholder={SOORT[soort].plek} maxLength={200} style={veld} />
      {!melding && meldingen && (
        <select aria-label="Bij melding" value={bij} onChange={e => setBij(e.target.value)} style={veld}>
          <option value="">Losse taak (wordt een nieuwe melding, soort Taak)</option>
          {openM.map(m => <option key={m.id} value={m.id}>Bij {m.nummer} · {m.type} · {m.locatie || 'onbekend'}</option>)}
        </select>
      )}
      <span style={label}>Groepen</span>
      <div role="group" aria-label="Groepen" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
        {(d?.groepen ?? []).filter(g => perGroep(g.id) > 0).map(g => (
          <button type="button" key={g.id} aria-pressed={groepen.includes(g.id)} onClick={() => setGroepen(wissel(groepen, g.id))}
            style={{ ...klein, borderColor: groepen.includes(g.id) ? GOUD : '#2c343c', color: groepen.includes(g.id) ? GOUD : '#c3cad1' }}>
            {g.naam} ({perGroep(g.id)})
          </button>
        ))}
        {d && d.contacten.length === 0 && <span style={{ fontSize: 12, color: '#8a949e' }}>Nog geen contacten. Voeg ze toe onder Contacten, of laat medewerkers WhatsApp aanzetten in hun app.</span>}
      </div>
      {d && d.contacten.length > 0 && <>
        <span style={label}>Of personen</span>
        <div role="group" aria-label="Personen" style={{ display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 150, overflowY: 'auto' }}>
          {d.contacten.map(c => (
            <label key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: groepen.some(g => inGroep(c, g)) ? '#5b646d' : '#e6e9ec' }}>
              <input type="checkbox" checked={wie.includes(c.id) || groepen.some(g => inGroep(c, g))} disabled={groepen.some(g => inGroep(c, g))} onChange={() => setWie(wissel(wie, c.id))} />
              {c.naam} <span style={{ color: '#8a949e', fontSize: 12 }}>· {c.groepNaam}{c.open ? ` · ${c.open} open` : ''}</span>
            </label>
          ))}
        </div>
      </>}
      <div style={{ fontSize: 12, color: '#8a949e', lineHeight: 1.4 }}>
        Iedereen krijgt de knoppen {SOORT[soort].knoppen.map((n, i) => <span key={n}>{i ? (i === SOORT[soort].knoppen.length - 1 ? ' en ' : ', ') : ''}<b>{n}</b></span>)}. Je ziet per persoon de stand.
        {soort === 'dienst' ? ' Melden voor een dienst wordt geen opdracht in de SAK-app.' : ' Heeft iemand ook de SAK-app, dan staat het daar ook.'}
      </div>
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 12 }}>{fout}</div>}
      <div style={{ display: 'flex', gap: 6 }}>
        <button type="submit" disabled={bezig || !titel.trim() || aantal === 0} style={{ ...knopGoud, opacity: bezig || !titel.trim() || aantal === 0 ? 0.5 : 1 }}>
          Verstuur{aantal ? ` naar ${aantal}` : ''}
        </button>
        {annuleer && <button type="button" onClick={annuleer} style={klein}>Annuleer</button>}
      </div>
    </form>
  );
}

/** Informatie doorgeven via WhatsApp: één bericht aan personen en/of hele groepen, zonder knoppen. */
function InformatieFormulier({ project }: { project: string }) {
  const [d, setD] = useState<{ contacten: WhatsappContact[]; groepen: { id: string; naam: string }[]; aangesloten: boolean } | null>(null);
  const [tekst, setTekst] = useState('');
  const [groepen, setGroepen] = useState<string[]>([]);
  const [wie, setWie] = useState<string[]>([]);
  const [uit, setUit] = useState<InformatieUit | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  useEffect(() => {
    gesprekApi.contacten(project).then(x => setD({ contacten: x.contacten.filter(c => !c.afgemeld), groepen: x.groepen, aangesloten: x.whatsapp.aangesloten }))
      .catch((e: ApiFout) => setFout(e.message));
  }, [project]);
  const perGroep = (g: string) => (d?.contacten ?? []).filter(c => inGroep(c, g)).length;
  const aantal = new Set((d?.contacten ?? []).filter(c => groepen.some(g => inGroep(c, g)) || wie.includes(c.id)).map(c => c.id)).size;
  const wissel = (l: string[], x: string) => l.includes(x) ? l.filter(y => y !== x) : [...l, x];
  async function stuur() {
    setBezig(true);
    try { setUit(await gesprekApi.informatie({ id: uuid7(), project, tekst, contacten: wie, groepen })); setTekst(''); setFout(null); }
    catch (e) { setFout((e as ApiFout).message); } finally { setBezig(false); }
  }
  const kan = !bezig && !!tekst.trim() && aantal > 0;
  return (
    <form aria-label="Informatie doorgeven" onSubmit={e => { e.preventDefault(); if (kan) void stuur(); }}
      style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
      {d && !d.aangesloten && <NietAangesloten />}
      <span style={label}>Wat geef je door?</span>
      <textarea aria-label="Informatie" value={tekst} onChange={e => { setTekst(e.target.value); setUit(null); }} maxLength={1000} rows={4}
        placeholder="Bijvoorbeeld: de nooduitgang bij hal 2 is dicht, stuur mensen via de hoofdingang." style={{ ...veld, resize: 'vertical' }} />
      <span style={label}>Aan groepen</span>
      <div role="group" aria-label="Groepen" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
        {(d?.groepen ?? []).filter(g => perGroep(g.id) > 0).map(g => (
          <button type="button" key={g.id} aria-pressed={groepen.includes(g.id)} onClick={() => setGroepen(wissel(groepen, g.id))}
            style={{ ...klein, borderColor: groepen.includes(g.id) ? GOUD : '#2c343c', color: groepen.includes(g.id) ? GOUD : '#c3cad1' }}>
            {g.naam} ({perGroep(g.id)})
          </button>
        ))}
        {d && d.contacten.length === 0 && <span style={{ fontSize: 12, color: '#8a949e' }}>Nog geen contacten. Voeg ze toe onder Contacten, of laat medewerkers WhatsApp aanzetten in hun app.</span>}
      </div>
      {d && d.contacten.length > 0 && <>
        <span style={label}>Of personen</span>
        <div role="group" aria-label="Personen" style={{ display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 150, overflowY: 'auto' }}>
          {d.contacten.map(c => (
            <label key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: groepen.some(g => inGroep(c, g)) ? '#5b646d' : '#e6e9ec' }}>
              <input type="checkbox" checked={wie.includes(c.id) || groepen.some(g => inGroep(c, g))} disabled={groepen.some(g => inGroep(c, g))} onChange={() => setWie(wissel(wie, c.id))} />
              {c.naam} <span style={{ color: '#8a949e', fontSize: 12 }}>· {c.groepNaam}</span>
            </label>
          ))}
        </div>
      </>}
      <div style={{ fontSize: 12, color: '#8a949e', lineHeight: 1.4 }}>
        Iedereen krijgt het in zijn eigen gesprek; antwoorden komen onder Gesprekken binnen. Wie de laatste 24 uur niets stuurde, krijgt het via het sjabloon "Informatie van de meldkamer".
      </div>
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 12 }}>{fout}</div>}
      {uit && (
        <div role="status" style={{ fontSize: 12, lineHeight: 1.5, color: uit.mislukt ? GOUD : GROEN }}>
          {uit.mislukt ? `Verstuurd, maar bij ${uit.mislukt} van de ${uit.ontvangers.length} lukte het niet:` : `Verstuurd naar ${uit.ontvangers.length}.`}
          {uit.ontvangers.filter(o => o.status === 'mislukt').map(o => <div key={o.naam} style={{ color: ROOD }}>{o.naam}: {o.fout}</div>)}
        </div>
      )}
      <button type="submit" disabled={!kan} style={{ ...knopGoud, alignSelf: 'flex-start', opacity: kan ? 1 : 0.5 }}>
        Verstuur{aantal ? ` naar ${aantal}` : ''}
      </button>
    </form>
  );
}

/** Rechts in de meldkamer: open taken via WhatsApp, en een nieuwe uitzetten. */
function TakenPaneel({ project, meldingen, ververs, kies, aangesloten }: {
  project: string; meldingen: Melding[]; ververs: number; kies: (id: string) => void; aangesloten: boolean;
}) {
  const [taken, setTaken] = useState<WhatsappTaak[] | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [nieuw, setNieuw] = useState(false);
  const laad = () => gesprekApi.taken(project).then(x => { setTaken(x.taken); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  useEffect(() => { void laad(); }, [project, ververs]);   // eslint-disable-line react-hooks/exhaustive-deps
  const perMelding = new Map<string, WhatsappTaak[]>();
  // Per taak (melding + wat), met per persoon de stand.
  for (const t of taken ?? []) { const k = `${t.meldingId}|${t.titel}`; perMelding.set(k, [...(perMelding.get(k) ?? []), t]); }
  const nr = (id: string) => meldingen.find(m => m.id === id)?.nummer;
  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      {nieuw ? <TaakFormulier project={project} meldingen={meldingen} annuleer={() => setNieuw(false)}
        klaar={() => { setNieuw(false); void laad(); }} />
        : <button onClick={() => setNieuw(true)} disabled={!aangesloten} style={{ ...knopGoud, alignSelf: 'flex-start', display: 'flex', gap: 6, alignItems: 'center', opacity: aangesloten ? 1 : 0.5 }}>
          <Icoon n="add_task" s={16} />Taak via WhatsApp</button>}
      {!aangesloten && !nieuw && <NietAangesloten />}
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 12 }}>{fout}</div>}
      {taken === null && !fout && <div style={{ fontSize: 13, color: '#8a949e' }}>Laden…</div>}
      {taken && taken.length === 0 && <div style={{ fontSize: 13, color: '#8a949e' }}>Geen open taken via WhatsApp, en de afgelopen 12 uur niets afgerond.</div>}
      {[...perMelding.entries()].map(([k, ts]) => { const mid = ts[0].meldingId; return (
        <div key={k} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <button onClick={() => kies(mid)} style={{ border: 0, background: 'transparent', color: '#e6e9ec', padding: 0, cursor: 'pointer', textAlign: 'left', fontSize: 13, fontWeight: 600 }}>
            {ts[0].titel}{ts[0].locatie ? ` · ${ts[0].locatie}` : ''} <span style={{ color: '#8a949e', fontWeight: 400 }}>{nr(mid) ?? ''}</span>
          </button>
          <div role="list" style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            {ts.map(t => <TaakRegel key={t.id} t={t} metTitel={false} intrekken={x => { gesprekApi.taakIntrekken(x.id).then(() => laad()).catch((e: ApiFout) => setFout(e.message)); }} />)}
          </div>
        </div>
      ); })}
    </div>
  );
}

/** Wie taken via WhatsApp mag krijgen in dit evenement. */
function ContactenPaneel({ project }: { project: string }) {
  const [d, setD] = useState<{ contacten: WhatsappContact[]; groepen: { id: string; naam: string }[] } | null>(null);
  const [n, setN] = useState({ naam: '', telefoon: '', groep: 'schoonmaak', toestemming: false });
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  useEffect(() => { gesprekApi.contacten(project).then(setD).catch((e: ApiFout) => setFout(e.message)); }, [project]);
  async function doe(f: () => Promise<{ contacten: WhatsappContact[]; groepen: { id: string; naam: string }[] }>) {
    setBezig(true);
    try { setD(await f()); setFout(null); return true; } catch (e) { setFout((e as ApiFout).message); return false; } finally { setBezig(false); }
  }
  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <form aria-label="Contact toevoegen" onSubmit={e => { e.preventDefault(); void doe(() => gesprekApi.contactToevoegen({ id: uuid7(), project, ...n })).then(ok => { if (ok) setN({ ...n, naam: '', telefoon: '', toestemming: false }); }); }}
        style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingBottom: 10, borderBottom: '1px solid #232a31' }}>
        <span style={label}>Contact toevoegen</span>
        <div style={{ display: 'flex', gap: 6 }}>
          <input aria-label="Naam contact" value={n.naam} onChange={e => setN({ ...n, naam: e.target.value })} placeholder="Naam" maxLength={100} style={{ ...veld, flex: 1 }} />
          <input aria-label="06-nummer contact" value={n.telefoon} onChange={e => setN({ ...n, telefoon: e.target.value })} placeholder="06 12345678" inputMode="tel" style={{ ...veld, flex: 1 }} />
        </div>
        <select aria-label="Groep contact" value={n.groep} onChange={e => setN({ ...n, groep: e.target.value })} style={veld}>
          {(d?.groepen ?? []).filter(g => !g.id.startsWith('team:')).map(g => <option key={g.id} value={g.id}>{g.naam}</option>)}
          {(d?.groepen ?? []).some(g => g.id.startsWith('team:')) && <optgroup label="Groepen uit Beheer">
            {(d?.groepen ?? []).filter(g => g.id.startsWith('team:')).map(g => <option key={g.id} value={g.id}>{g.naam}</option>)}
          </optgroup>}
        </select>
        <label style={{ display: 'flex', gap: 6, alignItems: 'flex-start', fontSize: 12, color: '#c3cad1', lineHeight: 1.4 }}>
          <input type="checkbox" checked={n.toestemming} onChange={e => setN({ ...n, toestemming: e.target.checked })} />
          Deze persoon vindt het goed om taken en berichten via WhatsApp te krijgen. (Regel van WhatsApp; terug STOP sturen meldt af.)
        </label>
        <button type="submit" disabled={bezig || !n.naam.trim() || !n.telefoon.trim() || !n.toestemming}
          style={{ ...knopGoud, alignSelf: 'flex-start', opacity: bezig || !n.naam.trim() || !n.telefoon.trim() || !n.toestemming ? 0.5 : 1 }}>Toevoegen</button>
      </form>
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 12 }}>{fout}</div>}
      {d && d.contacten.length === 0 && <div style={{ fontSize: 13, color: '#8a949e' }}>Nog geen contacten in dit evenement. Medewerkers kunnen WhatsApp ook zelf aanzetten in hun app.</div>}
      <div style={{ fontSize: 12, color: '#8a949e', lineHeight: 1.4 }}>
        Een heel team in één keer? Geef de groep een WhatsApp-code in Beheer → Groepen en posities. Wie het SAK-nummer appt met die code, staat hier vanzelf, in die groep.
      </div>
      <div role="list" aria-label="Contacten" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {d?.contacten.map(c => (
          <div role="listitem" key={c.id} data-contact={c.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, padding: '5px 6px', border: '1px solid #232a31', opacity: c.afgemeld ? 0.5 : 1 }}>
            <Icoon n={c.account ? 'badge' : 'person'} s={16} st={{ color: c.afgemeld ? '#5b646d' : WA }} />
            <span style={{ flex: 1, minWidth: 0 }}>
              {c.naam} <span style={{ color: '#8a949e', fontSize: 12 }}>{c.telefoon}</span>
              <span style={{ display: 'block', fontSize: 11, color: '#8a949e' }}>
                {c.groepNaam} · {c.afgemeld ? 'afgemeld' : c.toestemming.hoe === 'app' ? 'zelf aangezet in de app' : c.toestemming.hoe === 'code' ? `zelf aangemeld met code ${c.toestemming.code ?? ''}` : `toestemming via ${c.toestemming.door}`}{c.open ? ` · ${c.open} open` : ''}
              </span>
            </span>
            {!c.afgemeld && <button onClick={() => void doe(() => gesprekApi.contactAfmelden(c.id))} disabled={bezig} style={klein} aria-label={`${c.naam} afmelden`}>Afmelden</button>}
          </div>
        ))}
      </div>
    </div>
  );
}

/** In het detail van een melding: taken via WhatsApp, en er een uitzetten. */
export function WhatsappTakenBlok({ r, sectiekop, sectietitel, ververs }: {
  r: MeldingDetail; sectiekop: CSSProperties; sectietitel: CSSProperties; ververs: () => void;
}) {
  const [nieuw, setNieuw] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const taken = r.whatsappTaken ?? [];
  const open = r.status === 'Nieuw' || r.status === 'In behandeling';
  if (!taken.length && !open) return null;
  return (
    <div>
      <div style={sectiekop}>
        <span style={sectietitel}>Taken via WhatsApp</span>
        {open && !nieuw && <button onClick={() => setNieuw(true)} style={{ ...klein, marginLeft: 'auto', display: 'flex', gap: 4, alignItems: 'center' }}><Icoon n="add_task" s={14} st={{ color: WA }} />Taak via WhatsApp</button>}
      </div>
      {nieuw && <div style={{ marginBottom: 8 }}><TaakFormulier project={r.projectId} melding={r.id} annuleer={() => setNieuw(false)} klaar={() => { setNieuw(false); ververs(); }} /></div>}
      {taken.length > 0 && (
        <div role="list" style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          {taken.map(t => <TaakRegel key={t.id} t={t} intrekken={x => { gesprekApi.taakIntrekken(x.id).then(ververs).catch((e: ApiFout) => setFout(e.message)); }} />)}
        </div>
      )}
      {!taken.length && !nieuw && <div style={{ fontSize: 12, color: '#8a949e' }}>Nog geen. Bijvoorbeeld schoonmaak of de organisatie iets laten doen, met afvinken in WhatsApp.</div>}
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 12 }}>{fout}</div>}
    </div>
  );
}

/** De melder gaf zijn nummer: begin een WhatsApp-gesprek (de updates over de melding gaan daar dan ook heen). */
export function MelderAppen({ r, ververs }: { r: MeldingDetail; ververs: () => void }) {
  const [open, setOpen] = useState(false);
  const [tekst, setTekst] = useState('Hier de beveiliging, over je melding. ');
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const c = r.contact as { anon?: boolean; telefoon?: string };
  if (c.anon !== false || !c.telefoon || (r.gesprekken ?? []).some(g => g.kanaal === 'whatsapp')) return null;
  if (!open) return (
    <button onClick={() => setOpen(true)} style={{ ...klein, alignSelf: 'flex-start', display: 'flex', gap: 4, alignItems: 'center' }}>
      <Icoon n="chat" s={14} st={{ color: WA }} />App de melder via WhatsApp
    </button>
  );
  return (
    <form aria-label="Melder appen" onSubmit={e => {
      e.preventDefault(); setBezig(true);
      gesprekApi.starten({ id: uuid7(), project: r.projectId, melding: r.id, tekst }).then(() => { setOpen(false); ververs(); })
        .catch((x: ApiFout) => setFout(x.message)).finally(() => setBezig(false));
    }} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <textarea aria-label="Bericht aan de melder" value={tekst} onChange={e => setTekst(e.target.value)} rows={2} maxLength={2000} style={{ ...veld, resize: 'vertical' }} />
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 12 }}>{fout}</div>}
      <div style={{ display: 'flex', gap: 6 }}>
        <button type="submit" disabled={bezig || !tekst.trim()} style={knopGoud}>Stuur via WhatsApp</button>
        <button type="button" onClick={() => setOpen(false)} style={klein}>Annuleer</button>
      </div>
    </form>
  );
}

/** Beheer: SAK-sjablonen bij Meta aanvragen en hun stand zien, en de ontvangstbevestiging. */
function SjablonenBeheer({ gewijzigd }: { gewijzigd: () => void }) {
  const [s, setS] = useState<WhatsappSjablonen | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  useEffect(() => { gesprekApi.sjablonen().then(setS).catch((e: ApiFout) => setFout(e.message)); }, []);
  async function doe(f: () => Promise<WhatsappSjablonen>) {
    setBezig(true);
    try { setS(await f()); setFout(null); gewijzigd(); } catch (e) { setFout((e as ApiFout).message); } finally { setBezig(false); }
  }
  if (!s) return fout ? <div role="alert" style={{ color: ROOD, fontSize: 13 }}>{fout}</div> : null;
  const kleur = (st: string | null) => st === 'APPROVED' ? GROEN : st === 'REJECTED' || st === 'DISABLED' ? ROOD : st ? GOUD : '#8a949e';
  const naam = (st: string | null) => ({ APPROVED: 'goedgekeurd', PENDING: 'wacht op Meta', REJECTED: 'afgewezen', PAUSED: 'gepauzeerd', DISABLED: 'uitgezet' } as Record<string, string>)[st ?? ''] ?? (st ? st.toLowerCase() : 'nog niet aangevraagd');
  return (
    <div aria-label="Sjablonen" role="group" style={{ display: 'flex', flexDirection: 'column', gap: 6, borderTop: '1px solid #232a31', paddingTop: 10 }}>
      <div style={{ fontSize: 13, fontWeight: 600 }}>Sjablonen</div>
      <div style={{ fontSize: 12, color: '#8a949e', lineHeight: 1.4 }}>
        WhatsApp laat je iemand die de laatste 24 uur niets stuurde alleen bereiken met een sjabloon dat Meta goedkeurde.
        Dat geldt voor elk nieuw gesprek en voor taken. SAK vraagt deze twee zelf aan.
        {s.eigen && <> Je eigen sjabloon <b>{s.eigen}</b> (Systeem) gaat voor bij gewone berichten.</>}
      </div>
      {s.sjablonen.map(x => (
        <div key={x.naam} data-sjabloon={x.naam} style={{ border: '1px solid #232a31', padding: '6px 8px', fontSize: 12 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <b style={{ fontFamily: "'JetBrains Mono',monospace", fontWeight: 500 }}>{x.naam}</b>
            <span style={{ color: kleur(x.status) }}>● {naam(x.status)}</span>
          </div>
          <div style={{ color: '#8a949e' }}>{x.uitleg}</div>
          <div style={{ whiteSpace: 'pre-wrap', color: '#c3cad1', marginTop: 4 }}>{x.tekst}{x.knoppen.length ? `\n[${x.knoppen.join('] [')}]` : ''}</div>
          {x.reden && <div style={{ color: ROOD }}>Reden: {x.reden}</div>}
        </div>
      ))}
      {!s.kan && <div style={{ fontSize: 12, color: GOUD }}>
        {s.aanbieder === 'twilio' ? 'Bij Twilio maak je sjablonen zelf in de Twilio Console; zet de Content SID op de Systeempagina.'
          : !s.waba ? <>Vul op <a href="/sak/systeem" style={{ color: GOUD }}>Systeem</a> het WhatsApp Business-account-id (WABA) in om ze aan te vragen.</>
          : 'WhatsApp is nog niet aangesloten.'}
      </div>}
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 12 }}>{fout}</div>}
      {s.kan && <div style={{ display: 'flex', gap: 6 }}>
        {s.sjablonen.some(x => !x.status || x.status === 'REJECTED') &&
          <button disabled={bezig} onClick={() => void doe(gesprekApi.sjablonenAanvragen)} style={{ ...klein, borderColor: GOUD, color: GOUD }}>Aanvragen bij Meta</button>}
        <button disabled={bezig} onClick={() => void doe(gesprekApi.sjablonenVernieuwen)} style={klein}>Stand vernieuwen</button>
      </div>}
    </div>
  );
}

/** Een automatisch antwoord: aan/uit en de tekst. */
function AutoAntwoord({ naam, uitleg, aan, tekst: opgeslagen, opslaan }: {
  naam: string; uitleg: string; aan: boolean; tekst: string; opslaan: (aan: boolean, tekst: string) => Promise<unknown>;
}) {
  const [tekst, setTekst] = useState(opgeslagen);
  const [fout, setFout] = useState<string | null>(null);
  const [klaar, setKlaar] = useState(false);
  const zet = (a: boolean, t: string) => opslaan(a, t).then(() => { setFout(null); setKlaar(true); }).catch((e: ApiFout) => setFout(e.message));
  return (
    <div role="group" aria-label={naam} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, fontWeight: 600 }}>
        <input type="checkbox" checked={aan} onChange={e => void zet(e.target.checked, tekst)} />
        {naam}
      </label>
      <div style={{ fontSize: 12, color: '#8a949e', lineHeight: 1.4 }}>{uitleg}</div>
      <textarea aria-label={`Tekst ${naam.toLowerCase()}`} value={tekst} onChange={e => { setTekst(e.target.value); setKlaar(false); }} rows={3} maxLength={1000}
        style={{ ...veld, resize: 'vertical' }} />
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button onClick={() => void zet(aan, tekst)} disabled={!tekst.trim() || tekst === opgeslagen} style={klein}>Tekst opslaan</button>
        {klaar && <span style={{ fontSize: 12, color: GROEN }}>Opgeslagen</span>}
      </div>
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 12 }}>{fout}</div>}
    </div>
  );
}

/** Beheer: wat WhatsApp vanzelf terugstuurt (Boaz, 15-12-2026). */
function AntwoordenBeheer({ st, setSt }: { st: WhatsappStand; setSt: (s: WhatsappStand) => void }) {
  return (
    <div role="group" aria-label="Automatische antwoorden" style={{ display: 'flex', flexDirection: 'column', gap: 12, borderTop: '1px solid #232a31', paddingTop: 10 }}>
      <div style={{ fontSize: 13, fontWeight: 600 }}>Automatische antwoorden</div>
      <AutoAntwoord naam="Ontvangstbevestiging" aan={st.bevestiging ?? true} tekst={st.bevestigingTekst ?? ''}
        uitleg="Gaat meteen terug als iemand een nieuw gesprek begint. Wie dit nummer appt, is op het evenement: daarom geen 112, binnen loopt het via de beveiliging."
        opslaan={(a, t) => gesprekApi.bevestiging(a, t).then(setSt)} />
      <AutoAntwoord naam="Niet bemand" aan={st.onbemand ?? true} tekst={st.onbemandTekst ?? ''}
        uitleg="Als het nummer aan geen evenement hangt (hierboven: geen), leest niemand mee. Dan gaat dit terug, hooguit één keer per 12 uur per nummer, en het bericht wordt niet bewaard. Hier hoort 112 wél bij."
        opslaan={(a, t) => gesprekApi.onbemand(a, t).then(setSt)} />
      <StatusTekstenBeheer st={st} setSt={setSt} />
    </div>
  );
}

/** De statusupdates aan melders: per stap een eigen tekst, of de standaard. */
function StatusTekstenBeheer({ st, setSt }: { st: WhatsappStand; setSt: (s: WhatsappStand) => void }) {
  const [t, setT] = useState<Record<string, string>>(st.statusTeksten ?? {});
  const [fout, setFout] = useState<string | null>(null);
  const [klaar, setKlaar] = useState(false);
  const standaard = st.statusStandaard ?? {};
  const gewijzigd = Object.keys(t).some(k => t[k] !== (st.statusTeksten ?? {})[k]);
  const eigen = Object.keys(standaard).filter(k => (st.statusTeksten ?? {})[k] !== standaard[k]).length;
  async function opslaan() {
    try { const x = await gesprekApi.statusTeksten(t); setSt(x); setT(x.statusTeksten ?? {}); setFout(null); setKlaar(true); }
    catch (e) { setFout((e as ApiFout).message); }
  }
  return (
    <details>
      <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
        Statusupdates aan melders <span style={{ fontWeight: 400, color: '#8a949e' }}>· {eigen ? `${eigen} eigen tekst${eigen > 1 ? 'en' : ''}` : 'standaard'}</span>
      </summary>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
        <div style={{ fontSize: 12, color: '#8a949e', lineHeight: 1.4 }}>
          Gaan vanzelf naar de melder als jullie de melding bijwerken, via WhatsApp of in de chat op de meldpagina. {'{nr}'} wordt het meldingnummer.
          Zonder namen of afloop: wie wat deed blijft bij de beveiliging.
        </div>
        {Object.keys(standaard).map(k => (
          <label key={k} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span style={{ fontSize: 12, color: '#c3cad1' }}>{st.statusUitleg?.[k] ?? k}</span>
            <textarea aria-label={`Statusupdate: ${st.statusUitleg?.[k] ?? k}`} value={t[k] ?? ''} rows={2} maxLength={1000}
              onChange={e => { setT({ ...t, [k]: e.target.value }); setKlaar(false); }} style={{ ...veld, resize: 'vertical' }} />
            {t[k] !== standaard[k] && (
              <button type="button" onClick={() => { setT({ ...t, [k]: standaard[k] }); setKlaar(false); }} style={{ ...klein, alignSelf: 'flex-start', padding: '2px 6px' }}>Standaardtekst terug</button>
            )}
          </label>
        ))}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button onClick={() => void opslaan()} disabled={!gewijzigd} style={klein}>Statusteksten opslaan</button>
          {klaar && <span style={{ fontSize: 12, color: GROEN }}>Opgeslagen</span>}
        </div>
        {fout && <div role="alert" style={{ color: ROOD, fontSize: 12 }}>{fout}</div>}
      </div>
    </details>
  );
}

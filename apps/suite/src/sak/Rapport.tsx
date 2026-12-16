// Beveiligingsrapport van één evenement (Boaz, 08-12-2026). Geen ontwerp in het
// pakket. Licht van kleur en zonder knoppen bij afdrukken: dit gaat op papier of
// als PDF naar de opdrachtgever, politie of verzekeraar.
//
// Alles komt uit /api/sak/rapport: tellingen zijn tellingen, tijden zijn
// vastgelegde tijden. Geen score, geen oordeel (CLAUDE.md, regel 5).
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Vingerafdruk, type VA } from './Vingerafdruk';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiFout, type MeldingDetail, type Bericht, type GesprekBericht } from './api';

type Log = { tijd: string; actie: string; door: string | null; details: Record<string, unknown> };
type RMelding = MeldingDetail & { categorie: string | null; medisch: boolean; overdracht: Log | null; notities: Log[] };
type RPersoon = {
  id: string; naam: string; soort: string; rol: string | null; positie: string | null; groep: string | null; ingetrokken: unknown;
  scans: { tijd: string; soort: string }[]; inloggen: { tijd: string; actie: string }[];
  wissels: { tijd: string; door: string | null; rol: string | null; positie: string | null; groep: string | null }[];
  intrekkingen: { tijd: string; actie: string; door: string | null; reden: string | null }[];
  shifts?: { id: string; begin: string; einde: string | null; beginVia: string; eindeVia: string | null; eindeDoor: string | null;
    vergeten: boolean; minuten: number | null; correcties: { naam: string; veld: string; oud: string | null; nieuw: string; reden: string }[] }[];
};
type R = {
  vingerafdruk?: VA;
  project: { id: string; naam: string; opdrachtgever: string; info: Record<string, string>; beveiliging: string | null };
  gemaakt: { tijd: string; door: string };
  dienst?: { id: string; naam: string; geopend: string; gesloten: string | null; geslotenDoor?: string;
    openBijSluiten?: { reden: string; meldingen: { id: string; nummer: string; type: string; locatie: string; status: string }[];
      shifts: { id: string; naam: string; begin: string }[]; materiaal: { soort: string; code: string; aan: string }[];
      uitvragen: { id: string; aan: string; over: string }[] } } | null;
  meldingen: RMelding[]; personeel: RPersoon[];
  materiaal: {
    uitgiftes: { soort: string; code: string; aan: string; uitgegeven: string; uitgegevenDoor: string; ingenomen: string | null; ingenomenDoor: string | null; staatBijInname: string | null }[];
    defecten: { tijd: string; soort: string; code: string; omschrijving: string; door: string; melding: string | null; afhandeling: string | null; afgehandeld: string | null }[];
  };
  berichten: Bericht[];
  sanitair: { id: string; nummer: string; tijd: string; tekst: string; status: string; door: string | null }[];
  tellingen: { tijd: string; teller?: string; in: number; uit: number; binnen: number; door: string | null }[];
  tijdlijn: { tijd: string; wie: string | null; wat: string; details: Record<string, unknown> }[];
  /** WhatsApp en de chat met melders via de meldpagina (15-12-2026). Ouder vastgelegd dienstrapport: ontbreekt. */
  gesprekken?: RGesprek[];
};
type RGesprek = {
  id: string; kanaal: 'web' | 'whatsapp'; soort: string | null; meldingId: string | null; melding: string | null;
  naam: string | null; personeel: boolean; telefoon: string | null; gemaakt: string; gesloten: string | null; geslotenDoor: string | null;
  bewaard: string | null; verwijderd: string | null; verwijderdDoor: string | null; geanonimiseerd: string | null; berichten: GesprekBericht[];
};
const SOORT_GESPREK: Record<string, string> = { melding: 'melding', informatie: 'informatie bij een melding', bericht: 'los bericht', personeel: 'eigen team' };
const metWie = (g: RGesprek) => g.kanaal === 'web' ? `Melder${g.melding ? ' ' + g.melding : ''} (meldpagina)`
  : [g.naam ?? 'WhatsApp', g.telefoon].filter(Boolean).join(' ') + (g.personeel ? ' (eigen team)' : '');

export const t = (iso: string | null | undefined) => iso
  ? new Date(iso).toLocaleString('nl-NL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '–';
const kort = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' }) : '–';

const ACTIE: Record<string, string> = {
  binnengekomen: 'Melding binnengekomen', in_behandeling: 'In behandeling genomen', opgelost: 'Opgelost', afgewezen: 'Afgewezen', heropend: 'Heropend',
  notitie: 'Notitie', overgedragen: 'Overgedragen aan de organisatie', 'opdracht.uitgezet': 'Opdracht uitgezet',
  'opdracht.status': 'Status opdracht', 'opdracht.doorgezet': 'Niet bevestigd, doorgezet', 'opdracht.teruggezet': 'Teruggezet',
  'opdracht.herverdeeld': 'Herverdeeld', 'opdracht.ingetrokken': 'Opdracht ingetrokken', 'opdracht.terugzetverzoek': 'Terugzetverzoek',
  'opdracht.verzoek_afgewezen': 'Verzoek afgewezen', 'opdracht.persoon_ingetrokken': 'Persoon ingetrokken', 'materiaal.defect': 'Materiaal kapot gemeld',
  'sanitair.akkoord': 'Akkoord sanitair', 'sanitair.wachten': 'Even wachten (sanitair)',
};
const details = (d: Record<string, unknown>) => Object.entries(d)
  .filter(([k, v]) => v !== null && v !== '' && !['opdracht', 'materiaal'].includes(k))
  .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`).join(' · ');

const tabel: CSSProperties = { width: '100%', borderCollapse: 'collapse', fontSize: 12 };
const th: CSSProperties = { textAlign: 'left', borderBottom: '2px solid #1b2430', padding: '4px 6px', fontWeight: 700, verticalAlign: 'bottom' };
const td: CSSProperties = { borderBottom: '1px solid #d5dbe2', padding: '4px 6px', verticalAlign: 'top' };
const GOUD = '#a87400';

export function Sectie({ n, titel, children, id }: { n: number; titel: string; children: ReactNode; id: string }) {
  return (
    <section aria-label={titel} id={id} style={{ marginTop: 28 }}>
      <h2 style={{ font: "700 21px Barlow, sans-serif", borderBottom: '2px solid #1b2430', paddingBottom: 4, margin: '0 0 10px' }}>
        {n}. {titel}
      </h2>
      {children}
    </section>
  );
}
export const Leeg = ({ tekst }: { tekst: string }) => <div style={{ fontSize: 13, color: '#5b646d', fontStyle: 'italic' }}>{tekst}</div>;

export function Tabel({ kop, rijen, leeg }: { kop: string[]; rijen: ReactNode[][]; leeg: string }) {
  if (!rijen.length) return <Leeg tekst={leeg} />;
  return (
    <table style={tabel}>
      <thead><tr>{kop.map(k => <th key={k} style={th}>{k}</th>)}</tr></thead>
      <tbody>{rijen.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} style={td}>{c}</td>)}</tr>)}</tbody>
    </table>
  );
}

export function Rapport() {
  const [zoek] = useSearchParams();
  const pid = zoek.get('project');
  // Rapport van één dienst (Beheer → Diensten): gesloten = zoals vastgelegd bij sluiten.
  const dienst = zoek.get('dienst');
  const [r, setR] = useState<R | null>(null);
  const [fout, setFout] = useState<string | null>(null);

  useEffect(() => {
    if (!pid && !dienst) { setFout('Kies eerst een evenement in de meldkamer.'); return; }
    fetch(dienst ? `/api/sak/diensten/${dienst}/rapport` : `/api/sak/rapport/${pid}`, { credentials: 'same-origin' })
      .then(async x => { const d = await x.json().catch(() => null); if (!x.ok) throw new ApiFout(x.status, d?.detail?.fout ?? `Fout ${x.status}`); return d as R; })
      .then(setR).catch((e: ApiFout | Error) => setFout(e instanceof ApiFout ? e.message : 'Geen verbinding met de server.'));
  }, [pid, dienst]);
  useEffect(() => { document.title = (r ? `Beveiligingsrapport ${r.project.naam}` : 'Beveiligingsrapport') + ' · SAK'; }, [r]);

  if (!r) return (
    <div role={fout ? 'alert' : 'status'} style={{ padding: 24, fontFamily: 'Barlow, sans-serif', color: fout ? '#c0362c' : '#5b646d' }}>
      {fout ?? 'Rapport samenstellen…'}
    </div>
  );

  // Dubbel gemeld en samengevoegd (audit punt 3) staat in de lijst, maar telt niet apart.
  const echt = r.meldingen.filter(m => !m.hoortBij);
  const ehbo = echt.filter(m => m.medisch);
  const onveilig = echt.filter(m => m.type === 'Onveilige situatie');
  const opdrachten = r.meldingen.flatMap(m => m.opdrachten);
  const info = r.project.info;
  const dag = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : v;
  const datum = [info.datum, info.einddatum].filter(Boolean).map(dag).join(' t/m ');

  return (
    <div style={{ background: '#fff', color: '#1b2430', minHeight: '100vh', fontFamily: 'Barlow, sans-serif' }}>
      <style>{`@media print { .geenprint { display: none !important } @page { margin: 14mm } .blok { break-inside: avoid } a { color: inherit; text-decoration: none } }`}</style>
      <div className="geenprint" style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '10px 24px', borderBottom: '1px solid #d5dbe2', background: '#f3f5f8', position: 'sticky', top: 0 }}>
        <Link to={`/sak/meldkamer?project=${r.project.id}`} style={{ color: '#1b2430', fontSize: 14 }}>← Meldkamer</Link>
        <span style={{ flex: 1 }} />
        <Link to={`/sak/onveilig?project=${r.project.id}&overdragen=1`} style={{ border: '1px solid #1b2430', padding: '6px 12px', color: '#1b2430', textDecoration: 'none', fontSize: 14 }}>Onveilige situaties</Link>
        <Link to={`/sak/klantrapport?project=${r.project.id}`} style={{ border: '1px solid #1b2430', padding: '6px 12px', color: '#1b2430', textDecoration: 'none', fontSize: 14 }}>Klantrapport</Link>
        <a href={`/api/sak/rapport/${r.project.id}/berichten.csv`} style={{ border: '1px solid #1b2430', padding: '6px 12px', color: '#1b2430', textDecoration: 'none', fontSize: 14 }}>Chat exporteren (CSV)</a>
        <a href={`/api/sak/rapport/${r.project.id}/gesprekken.csv`} style={{ border: '1px solid #1b2430', padding: '6px 12px', color: '#1b2430', textDecoration: 'none', fontSize: 14 }}>Gesprekken exporteren (CSV)</a>
        <button onClick={() => window.print()} style={{ border: 0, background: '#1b2430', color: '#fff', padding: '7px 14px', cursor: 'pointer', fontSize: 14 }}>Afdrukken of PDF</button>
      </div>

      <main style={{ maxWidth: 1000, margin: '0 auto', padding: '24px 24px 60px' }}>
        <div style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: '#5b646d' }}>Beveiligingsrapport · vertrouwelijk</div>
        <h1 style={{ margin: '4px 0 6px', font: "700 38px/1 'Barlow Condensed',sans-serif", textTransform: 'uppercase' }}>{r.project.naam}</h1>
        <div style={{ fontSize: 15 }}>
          {r.project.opdrachtgever}{r.project.beveiliging ? ` · beveiliging: ${r.project.beveiliging}` : ''}
        </div>
        <div style={{ fontSize: 13, color: '#5b646d', marginTop: 4 }}>
          {datum || 'Datum niet ingevuld'}{info.open ? ` · open ${info.open}` : ''}{info.dicht ? ` · dicht ${info.dicht}` : ''}{info.adres ? ` · ${info.adres}` : ''}
        </div>
        {r.dienst && (
          <div data-rapport-dienst style={{ fontSize: 14, marginTop: 6, fontWeight: 700 }}>
            Dienst {r.dienst.naam ? `“${r.dienst.naam}” ` : ''}van {t(r.dienst.geopend)} tot {r.dienst.gesloten ? `${t(r.dienst.gesloten)}${r.dienst.geslotenDoor ? ` (gesloten door ${r.dienst.geslotenDoor})` : ''}` : 'nu (nog open)'}
          </div>
        )}
        <div style={{ fontSize: 12, color: '#5b646d', marginTop: 2 }}>Samengesteld op {t(r.gemaakt.tijd)} door {r.gemaakt.door}. Alle tijden zoals vastgelegd in SAK.</div>
        {r.dienst?.openBijSluiten && (
          <div data-open-bij-sluiten className="blok" style={{ border: `2px solid ${GOUD}`, padding: '8px 12px', marginTop: 10, fontSize: 13 }}>
            <strong>Open bij het sluiten van de dienst</strong> · reden: {r.dienst.openBijSluiten.reden}
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              {r.dienst.openBijSluiten.meldingen.map(m => <li key={m.id}>{m.nummer} · {m.type} · {m.locatie || 'plek onbekend'} · {m.status}</li>)}
              {r.dienst.openBijSluiten.shifts.map(x => <li key={x.id}>{x.naam}: nog in dienst sinds {t(x.begin)}</li>)}
              {r.dienst.openBijSluiten.materiaal.map((x, i) => <li key={i}>{x.soort} {x.code} nog bij {x.aan}</li>)}
              {r.dienst.openBijSluiten.uitvragen.map(x => <li key={x.id}>Verslag van {x.aan} over {x.over} nog niet binnen</li>)}
            </ul>
          </div>
        )}

        <Sectie n={1} titel="Samenvatting" id="samenvatting">
          <Tabel kop={['', 'Aantal']} leeg="" rijen={[
            ['Meldingen', echt.length],
            ['waarvan via de publieke meldpagina', echt.filter(m => m.bron === 'publiek').length],
            ['Dubbel gemeld en samengevoegd (niet apart geteld)', r.meldingen.length - echt.length],
            ['EHBO / medisch', ehbo.length],
            ['Onveilige situaties', onveilig.length],
            ['waarvan nog niet overgedragen aan de organisatie', <span style={{ color: onveilig.some(m => !m.overdracht) ? GOUD : undefined, fontWeight: 700 }}>{onveilig.filter(m => !m.overdracht).length}</span>],
            ['Opdrachten uitgezet', opdrachten.length],
            ['Personeel in dit evenement', r.personeel.length],
            ['Materiaal uitgegeven', r.materiaal.uitgiftes.length],
            ['Materiaal kapot gemeld', r.materiaal.defecten.length],
            ['Berichten', r.berichten.length],
            ...(r.gesprekken ? [['Gesprekken via WhatsApp', r.gesprekken.filter(g => g.kanaal === 'whatsapp').length],
              ['Gesprekken met melders via de meldpagina', r.gesprekken.filter(g => g.kanaal === 'web').length]] : []),
          ]} />
        </Sectie>

        <Sectie n={2} titel="Onveilige situaties" id="onveilig">
          <div className="geenprint" style={{ fontSize: 13, marginBottom: 6 }}><Link to={`/sak/onveilig?project=${r.project.id}&overdragen=1`} style={{ color: GOUD }}>Apart rapport maken en overdragen aan de organisatie →</Link></div>
          <Tabel kop={['Melding', 'Tijd', 'Plek', 'Wat', 'Gemeld door', 'Overgedragen aan de organisatie']} leeg="Geen onveilige situaties gemeld."
            rijen={onveilig.map(m => [<a href={'#' + m.nummer}>{m.nummer}</a>, t(m.tijd), m.locatie || '–', m.tekst,
              m.bron === 'publiek' ? 'Bezoeker' : (m.door ?? '–'),
              m.overdracht
                ? `${t(m.overdracht.tijd)} aan ${String(m.overdracht.details.aan)} (door ${m.overdracht.door})${m.overdracht.details.notitie ? ': ' + String(m.overdracht.details.notitie) : ''}`
                : <span style={{ color: GOUD, fontWeight: 700 }}>Nog niet overgedragen</span>])} />
        </Sectie>

        <Sectie n={3} titel="EHBO en medisch" id="ehbo">
          <Tabel kop={['Melding', 'Tijd', 'Plek', 'Wat', 'Afhandeling']} leeg="Geen EHBO-meldingen."
            rijen={ehbo.map(m => [<a href={'#' + m.nummer}>{m.nummer}</a>, t(m.tijd), m.locatie || '–', m.tekst,
              m.opgelost ? `${m.opgelost.naam}: ${m.opgelost.notitie || 'zonder toelichting'}` : m.status])} />
        </Sectie>

        <Sectie n={4} titel="Alle meldingen, met afhandeling" id="meldingen">
          {!r.meldingen.length && <Leeg tekst="Geen meldingen in dit evenement." />}
          {r.meldingen.map(m => {
            const c = m.contact as { anon?: boolean; naam?: string; telefoon?: string };
            return (
              <div key={m.id} id={m.nummer} className="blok" style={{ border: `1px solid ${m.medisch ? '#2b8fc4' : '#c5ccd5'}`, borderLeft: `4px solid ${m.medisch ? '#2b8fc4' : m.prioriteit === 'P1' ? '#c0362c' : m.prioriteit === 'P2' ? '#d27a1f' : '#2f9e62'}`, padding: '10px 12px', marginBottom: 12 }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 16 }}>{m.nummer} · {m.type}</strong>
                  <span style={{ fontSize: 12 }}>{m.prioriteit} · {m.status}{m.hoortBij ? ` bij ${m.hoortBij.nummer}` : ''}{(m.aantal ?? 1) > 1 ? ` · ${m.aantal}× gemeld` : ''}</span>
                  <span style={{ flex: 1 }} />
                  <span style={{ fontSize: 12, color: '#5b646d' }}>{t(m.tijd)}</span>
                </div>
                <div style={{ fontSize: 12, color: '#5b646d', margin: '2px 0 6px' }}>
                  {m.bron === 'publiek' ? `Publiek · ${c?.anon ? 'anoniem' : `${c?.naam || 'onbekend'}, ${c?.telefoon ?? ''}`}` : `Door ${m.door ?? 'meldkamer'}`}
                  {' · '}{m.categorieNaam ?? 'geen soort'}{m.kanaalNaam ? ` · via ${m.kanaalNaam.toLowerCase()}` : ''}
                  {' · '}{m.locatie || 'plek onbekend'}{m.geo ? ` (${m.geo.lat.toFixed(5)}, ${m.geo.lng.toFixed(5)})` : ''}
                </div>
                <div style={{ fontSize: 14, marginBottom: 6, whiteSpace: 'pre-wrap' }}>{m.tekst}</div>
                {m.fotoIds.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
                    {m.fotoIds.map(f => <img key={f} src={`/api/sak/meldingen/${m.id}/fotos/${f}`} alt={`Foto bij ${m.nummer}`} style={{ height: 140, border: '1px solid #c5ccd5' }} />)}
                  </div>
                )}
                {m.opdrachten.length > 0 && (
                  <Tabel kop={['Opdracht', 'Aan', 'Uitgezet', 'Ontvangen', 'Ter plaatse', 'Afgerond', 'Status']} leeg=""
                    rijen={m.opdrachten.map(o => [o.titel, o.toegewezen.map(x => x.naam).join(', '), `${kort(o.uitgezetOp)} (${o.uitgezetDoor})`,
                      o.ontvangen ? `${kort(o.ontvangen.tijd)} ${o.ontvangen.naam}` : '–', kort(o.tijden['Ter plaatse']), kort(o.tijden['Afgerond']), o.status])} />
                )}
                {(m.verslagen ?? []).map(v => (
                  <div key={v.id} style={{ fontSize: 13, marginTop: 6, borderLeft: `3px solid ${v.vervolg ? GOUD : '#c5ccd5'}`, paddingLeft: 8 }}>
                    <strong>{v.niets ? 'Niets aan de hand' : 'Verslag'} · {v.door} · {t(v.tijd)}</strong>
                    {!v.niets && v.tekst && <div style={{ whiteSpace: 'pre-wrap' }}>{v.tekst}</div>}
                    {v.personen.map((p, i) => <div key={i}>{p.rol}{p.naam ? `: ${p.naam}` : ''}{p.omschrijving ? ` · ${p.omschrijving}` : ''}</div>)}
                    {v.vervolg && <div style={{ color: GOUD }}>Vervolg nodig: {v.vervolgTekst}</div>}
                    {v.fotoIds.length > 0 && <div style={{ color: '#5b646d' }}>{v.fotoIds.length} foto('s) hierboven</div>}
                  </div>
                ))}
                {(r.gesprekken ?? []).filter(g => g.meldingId === m.id).map(g => (
                  <div key={g.id} style={{ fontSize: 13, marginTop: 6 }}>
                    <strong>{g.kanaal === 'whatsapp' ? 'WhatsApp' : 'Chat met de melder'}: </strong>
                    <a href={`#gesprek-${g.id}`} style={{ color: '#1b2430' }}>{g.berichten.length} bericht{g.berichten.length === 1 ? '' : 'en'} met {metWie(g)}, zie Gesprekken</a>
                  </div>
                ))}
                <div style={{ fontSize: 13, marginTop: 6 }}>
                  <strong>Afhandeling: </strong>
                  {m.afloopNaam && m.opgelost?.via !== 'medewerker' && <>{m.afloopNaam}. </>}
                  {m.opgelost ? `${m.opgelost.naam}${m.opgelost.via === 'medewerker' ? ' (medewerker)' : ''} om ${t(m.opgelost.tijd)}: ${m.opgelost.notitie || 'zonder toelichting'}` : m.afgewezen ? `Afgewezen door ${m.afgewezen.naam} om ${t(m.afgewezen.tijd)}` : <span style={{ color: GOUD }}>Nog open</span>}
                </div>
                <details open style={{ marginTop: 6 }}>
                  <summary style={{ fontSize: 12, cursor: 'pointer' }}>Logboek ({m.logboek.length})</summary>
                  <Tabel kop={['Tijd', 'Wie', 'Wat', 'Details']} leeg=""
                    rijen={m.logboek.map(l => [t(l.tijd), l.door ?? (l.actie === 'binnengekomen' && m.bron === 'publiek' ? 'Publiek' : 'Systeem'), ACTIE[l.actie] ?? l.actie, details(l.details)])} />
                </details>
              </div>
            );
          })}
        </Sectie>

        <Sectie n={5} titel="Personeel: inloggen, posities en wisselingen" id="personeel">
          <Tabel kop={['Naam', 'Rol', 'Groep', 'Positie (nu)', 'Aangemeld / ingecheckt', 'Ingelogd', 'Wisselingen']} leeg="Geen personeel in dit evenement."
            rijen={r.personeel.map(p => [
              <>{p.naam}{p.ingetrokken ? <div style={{ color: '#c0362c' }}>ingetrokken</div> : null}</>,
              p.rol ?? '–', p.groep ?? '–', p.positie ?? '–',
              p.scans.map(s => `${t(s.tijd)} ${s.soort}`).join('\n') || '–',
              p.inloggen.map(l => `${t(l.tijd)}${l.actie === 'uitloggen' ? ' uit' : ''}`).join('\n') || '–',
              [...p.wissels.map(w => `${t(w.tijd)} ${w.rol ?? '-'} · ${w.positie ?? '-'} · ${w.groep ?? '-'} (${w.door ?? ''})`),
               ...p.intrekkingen.map(x => `${t(x.tijd)} ${x.actie === 'beheer.ingetrokken' ? 'ingetrokken' : 'hersteld'} (${x.door ?? ''})${x.reden ? ': ' + x.reden : ''}`)].join('\n') || '–',
            ].map((c, i) => i >= 4 ? <span style={{ whiteSpace: 'pre-line' }}>{c}</span> : c))} />
          <h3 style={{ fontSize: 14, margin: '14px 0 6px' }}>Shifts: begin en einde</h3>
          <Tabel kop={['Naam', 'Begin', 'Einde', 'Duur', 'Verbeteringen']} leeg="Geen shifts geregistreerd."
            rijen={r.personeel.flatMap(p => (p.shifts ?? []).map(s => [
              p.naam,
              `${t(s.begin)}${s.beginVia === 'inchecken' ? ' (ingecheckt)' : s.beginVia === 'meldkamer' ? ' (meldkamer)' : ''}`,
              s.einde ? `${t(s.einde)}${s.eindeVia === 'meldkamer' ? ` (afgesloten door ${s.eindeDoor ?? 'meldkamer'})` : ''}`
                : s.vergeten ? <span style={{ color: GOUD }}>niet geregistreerd</span> : 'nog bezig',
              s.minuten !== null ? `${Math.floor(s.minuten / 60)}u${String(s.minuten % 60).padStart(2, '0')}` : '–',
              <span style={{ whiteSpace: 'pre-line' }}>{s.correcties.map(c => `${c.veld}: ${c.oud ? t(c.oud) : 'leeg'} → ${t(c.nieuw)} (${c.naam}: ${c.reden})`).join('\n') || '–'}</span>,
            ]))} />
          {r.sanitair.length > 0 && (
            <>
              <h3 style={{ fontSize: 14, margin: '14px 0 6px' }}>Sanitair en pauzes</h3>
              <Tabel kop={['Tijd', 'Wie', 'Wat', 'Status']} leeg="" rijen={r.sanitair.map(s => [t(s.tijd), s.door ?? '–', s.tekst, s.status])} />
            </>
          )}
        </Sectie>

        <Sectie n={6} titel="Materiaal" id="materiaal">
          <Tabel kop={['Ding', 'Aan', 'Uitgegeven', 'Ingenomen', 'Staat bij inname']} leeg="Geen materiaal uitgegeven in dit evenement."
            rijen={r.materiaal.uitgiftes.map(u => [`${u.soort} ${u.code}`, u.aan, `${t(u.uitgegeven)} (${u.uitgegevenDoor})`,
              u.ingenomen ? `${t(u.ingenomen)} (${u.ingenomenDoor})` : <span style={{ color: GOUD }}>Nog niet ingeleverd</span>, u.staatBijInname ?? '–'])} />
          <h3 style={{ fontSize: 14, margin: '14px 0 6px' }}>Kapot gemeld</h3>
          <Tabel kop={['Tijd', 'Ding', 'Wat', 'Gemeld door', 'Melding', 'Afgehandeld']} leeg="Niets kapot gemeld."
            rijen={r.materiaal.defecten.map(d => [t(d.tijd), `${d.soort} ${d.code}`, d.omschrijving, d.door, d.melding ?? '–',
              d.afhandeling ? `${d.afhandeling} ${t(d.afgehandeld)}` : 'Nog niet'])} />
        </Sectie>

        <Sectie n={7} titel="Telling aan de deur" id="telling">
          <Tabel kop={['Tijd', 'Teller', 'In (teller)', 'Uit (teller)', 'Binnen (alle tellers)', 'Doorgegeven door']} leeg="Er is niet geteld."
            rijen={r.tellingen.map(x => [t(x.tijd), x.teller || 'Algemeen', x.in, x.uit, x.binnen, x.door ?? '–'])} />
        </Sectie>

        <Sectie n={8} titel="Chat" id="chat">
          <Tabel kop={['Tijd', 'Van', 'Aan', 'Prio', 'Bericht']} leeg="Geen berichten."
            rijen={r.berichten.map(b => [t(b.tijd), b.vanMeldkamer ? `${b.van} (meldkamer)` : b.van, b.aanNaam, b.prioriteit ?? '', b.tekst])} />
        </Sectie>

        {r.gesprekken && (
          <Sectie n={9} titel="Gesprekken: WhatsApp en meldpagina" id="gesprekken">
            {!r.gesprekken.length && <Leeg tekst="Geen gesprekken via WhatsApp of de meldpagina." />}
            {r.gesprekken.map(g => (
              <div key={g.id} id={`gesprek-${g.id}`} data-rapport-gesprek={g.id} className="blok" style={{ border: '1px solid #c5ccd5', borderLeft: `4px solid ${g.kanaal === 'whatsapp' ? '#1f9d55' : '#5b646d'}`, padding: '10px 12px', marginBottom: 12 }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 15 }}>{g.kanaal === 'whatsapp' ? 'WhatsApp' : 'Meldpagina'} · {metWie(g)}</strong>
                  <span style={{ fontSize: 12 }}>{g.melding ? `bij ${g.melding}` : SOORT_GESPREK[g.soort ?? ''] ?? 'niet ingedeeld'}</span>
                  <span style={{ flex: 1 }} />
                  <span style={{ fontSize: 12, color: '#5b646d' }}>begonnen {t(g.gemaakt)}</span>
                </div>
                <div style={{ fontSize: 12, color: '#5b646d', margin: '2px 0 6px' }}>
                  {g.gesloten ? `Gesloten ${t(g.gesloten)}${g.geslotenDoor ? ` door ${g.geslotenDoor}` : ''}` : 'Nog open'}
                  {g.bewaard ? ' · bewaard' : ''}
                  {g.verwijderd ? ` · uit de meldkamer verwijderd ${t(g.verwijderd)}${g.verwijderdDoor ? ` door ${g.verwijderdDoor}` : ''}` : ''}
                  {g.geanonimiseerd ? ` · geanonimiseerd ${t(g.geanonimiseerd)}` : ''}
                </div>
                <Tabel kop={['Tijd', 'Van', 'Bericht', 'Status']} leeg=""
                  rijen={g.berichten.map(b => [t(b.tijd),
                    b.richting === 'in' ? metWie(g) : b.automatisch ? 'Automatisch' : `${b.door ?? 'Meldkamer'} (meldkamer)`,
                    <span style={{ whiteSpace: 'pre-wrap' }}>{b.tekst}</span>,
                    b.richting === 'in' ? 'ontvangen' : b.status === 'mislukt' ? <span style={{ color: '#c0362c' }}>niet aangekomen{b.fout ? `: ${b.fout}` : ''}</span> : b.status])} />
              </div>
            ))}
          </Sectie>
        )}

        <Sectie n={r.gesprekken ? 10 : 9} titel="Volledige tijdlijn" id="tijdlijn">
          <Tabel kop={['Tijd', 'Wie', 'Wat', 'Details']} leeg="Nog niets gebeurd."
            rijen={r.tijdlijn.map(x => [t(x.tijd), x.wie ?? '–', x.wat.replace(/: ([a-z_.]+)$/, (_, a) => ': ' + (ACTIE[a] ?? a)), details(x.details)])} />
        </Sectie>
        <Vingerafdruk v={r.vingerafdruk} />
      </main>
    </div>
  );
}

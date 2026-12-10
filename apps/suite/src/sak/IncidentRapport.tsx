// Incidentrapport om af te drukken of als PDF op te slaan, voor politie,
// verzekeraar of gemeente (03-datamodel.md, Incident.rapport). Openen IS
// exporteren: de server legt vast wie, wanneer en welk incident.
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Vingerafdruk, type VA } from './Vingerafdruk';
import { useSearchParams } from 'react-router-dom';
import { ApiFout } from './api';
import { inc, LOGTEKST, ROLNAAM, type Incident } from './incident-api';

const t = (iso: string | null | undefined) => iso
  ? new Date(iso).toLocaleString('nl-NL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–';
const td: CSSProperties = { borderBottom: '1px solid #d5dbe2', padding: '5px 6px', verticalAlign: 'top', fontSize: 13 };
const jn = (v: boolean | undefined) => v === true ? 'Ja' : v === false ? 'Nee' : 'Niet ingevuld';

function Blok({ titel, children }: { titel: string; children: ReactNode }) {
  return (
    <section className="blok" aria-label={titel} style={{ marginTop: 22 }}>
      <h2 style={{ font: "700 18px 'Barlow Condensed',sans-serif", letterSpacing: '.06em', textTransform: 'uppercase', borderBottom: '2px solid #1b2430', paddingBottom: 3, margin: '0 0 8px' }}>{titel}</h2>
      {children}
    </section>
  );
}
function Rij({ k, v }: { k: string; v: ReactNode }) {
  return <tr><td style={{ ...td, width: 230, color: '#5b646d' }}>{k}</td><td style={{ ...td, whiteSpace: 'pre-wrap' }}>{v || '–'}</td></tr>;
}

export function IncidentRapport() {
  const [zoek] = useSearchParams();
  const id = zoek.get('id');
  const [d, setD] = useState<Incident | null>(null);
  const [fout, setFout] = useState<string | null>(null);

  useEffect(() => {
    if (!id) { setFout('Geen incident gekozen.'); return; }
    inc.export(id).then(setD).catch((e: ApiFout) => setFout(e.message));
  }, [id]);
  useEffect(() => { document.title = d ? `Incidentrapport ${d.nummer} · SAK` : 'Incidentrapport · SAK'; }, [d]);

  if (!d) return <div role={fout ? 'alert' : 'status'} style={{ padding: 24, fontFamily: 'Barlow, sans-serif', color: fout ? '#c0362c' : '#5b646d' }}>{fout ?? 'Rapport samenstellen…'}</div>;
  const r = d.rapport;
  const naam = (pid: string | null) => d.personen.find(p => p.id === pid)?.naam ?? 'Over het incident';

  return (
    <div style={{ background: '#fff', color: '#1b2430', minHeight: '100vh', fontFamily: 'Barlow, sans-serif' }}>
      <style>{`@media print { .geenprint { display: none !important } @page { margin: 14mm } .blok { break-inside: avoid } }`}</style>
      <div className="geenprint" style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '10px 24px', borderBottom: '1px solid #d5dbe2', background: '#f3f5f8', position: 'sticky', top: 0 }}>
        <span style={{ flex: 1, fontSize: 13, color: '#5b646d' }}>Deze export is vastgelegd: {d.geexporteerd?.door}, {t(d.geexporteerd?.tijd)}.</span>
        <button onClick={() => window.print()} style={{ border: 0, background: '#1b2430', color: '#fff', padding: '7px 14px', cursor: 'pointer', fontSize: 14 }}>Afdrukken of PDF</button>
      </div>
      <main style={{ maxWidth: 900, margin: '0 auto', padding: '24px 24px 60px' }}>
        <div style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: '#5b646d' }}>Incidentrapport · vertrouwelijk · bevat persoonsgegevens</div>
        <h1 style={{ margin: '4px 0 6px', font: "700 34px/1.05 'Barlow Condensed',sans-serif", textTransform: 'uppercase' }}>{d.nummer} · {d.titel}</h1>
        <div style={{ fontSize: 14 }}>{d.project?.opdrachtgever} · {d.project?.naam}{d.project?.beveiliging ? ` · beveiliging: ${d.project.beveiliging}` : ''}</div>
        <div style={{ fontSize: 13, color: '#5b646d', marginTop: 4 }}>Aangemaakt {t(d.tijd)} · status {d.status.toLowerCase()} · geëxporteerd door {d.geexporteerd?.door} op {t(d.geexporteerd?.tijd)}</div>
        {d.rapportNodig.length > 0 && <div style={{ marginTop: 10, padding: '8px 10px', border: '1px solid #a87400', color: '#a87400', fontSize: 13 }}>Nog niet volledig: {d.rapportNodig.join(', ').toLowerCase()}.</div>}

        <Blok titel="Indeling en toedracht">
          <table style={{ width: '100%', borderCollapse: 'collapse' }}><tbody>
            <Rij k="Categorie" v={[d.hoofd, d.sub, d.reden].filter(Boolean).join(' › ') || 'Niet ingedeeld'} />
            <Rij k="Medisch" v={d.medisch ? 'Ja' : 'Nee'} />
            <Rij k="Toedracht" v={d.toedracht} />
            <Rij k="Meldingen" v={d.meldingen.map(m => `${m.nummer} (${t(m.tijd)}, ${m.type}${m.locatie ? ', ' + m.locatie : ''})`).join('\n') || 'Los aangemaakt'} />
          </tbody></table>
        </Blok>

        <Blok titel="Betrokkenen">
          {d.personen.length === 0 ? <div style={{ fontSize: 13, color: '#5b646d', fontStyle: 'italic' }}>Geen personen vastgelegd.</div> : (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr>{['Naam', 'Rol(len)', 'Geboortedatum', 'Vereniging / lidnummer', 'Signalement'].map(k => <th key={k} style={{ ...td, textAlign: 'left', borderBottom: '2px solid #1b2430' }}>{k}</th>)}</tr></thead>
              <tbody>{d.personen.map(p => (
                <tr key={p.id}>
                  <td style={td}>{p.naam}{p.dossier ? ` (dossier, ${p.incidenten} incidenten)` : ''}</td>
                  <td style={td}>{p.rollen.map(x => ROLNAAM[x]).join(', ')}</td>
                  <td style={td}>{p.geboortedatum ? new Date(p.geboortedatum).toLocaleDateString('nl-NL') : '–'}</td>
                  <td style={td}>{[p.vereniging, p.lidnummer].filter(Boolean).join(' · ') || '–'}</td>
                  <td style={td}>{p.signalement || '–'}{p.fotoMeta ? ` · foto ${t(p.fotoMeta.tijd)} door ${p.fotoMeta.door}, sha256 ${p.fotoMeta.sha256.slice(0, 16)}…` : ''}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </Blok>

        <Blok titel="Verhalen">
          {d.verhalen.length === 0 ? <div style={{ fontSize: 13, color: '#5b646d', fontStyle: 'italic' }}>Geen verhalen vastgelegd.</div> : d.verhalen.map(v => (
            <div key={v.id} style={{ padding: '6px 0', borderBottom: '1px solid #d5dbe2', fontSize: 13 }}>
              <b>{naam(v.persoonId)}{v.rol ? ` · ${ROLNAAM[v.rol]}` : ''}</b>{v.aanvullingOp ? ' · aanvulling' : ''}
              <span style={{ color: '#5b646d' }}> · {v.door}, {t(v.tijd)}{v.fotoIds.length ? ` · ${v.fotoIds.length} foto('s)` : ''}</span>
              <div style={{ whiteSpace: 'pre-wrap' }}>{v.tekst}</div>
              {v.fotoIds.length > 0 && <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>{v.fotoIds.map(f => <img key={f} src={`/api/sak/incidenten/${d.id}/fotos/${f}`} alt="Foto bij verhaal" style={{ width: 120, height: 120, objectFit: 'cover' }} />)}</div>}
            </div>
          ))}
        </Blok>

        <Blok titel="Verslagen van personeel">
          {d.uitvragen.length === 0 ? <div style={{ fontSize: 13, color: '#5b646d', fontStyle: 'italic' }}>Niemand om een verslag gevraagd.</div> : d.uitvragen.map(u => (
            <div key={u.id} style={{ padding: '6px 0', borderBottom: '1px solid #d5dbe2', fontSize: 13 }}>
              <b>{u.aan}</b><span style={{ color: '#5b646d' }}> · gevraagd door {u.door}, {t(u.tijd)}{u.antwoord ? ` · verslag ${t(u.antwoord.tijd)}` : ' · geen verslag ontvangen'}</span>
              {u.antwoord && <div style={{ whiteSpace: 'pre-wrap' }}>Gezien: {u.antwoord.gezien || '–'}{'\n'}Gedaan: {u.antwoord.gedaan || '–'}{'\n'}Afgehandeld: {u.antwoord.afhandeling || '–'}</div>}
            </div>
          ))}
        </Blok>

        <Blok titel="Incidentrapport">
          <table style={{ width: '100%', borderCollapse: 'collapse' }}><tbody>
            <Rij k="Opgesteld door" v={r.opsteller} />
            <Rij k="Aanleiding" v={r.aanleiding} />
            <Rij k="Genomen maatregelen" v={r.maatregelen} />
            <Rij k="Afloop" v={r.afloop} />
            <Rij k="Politie ingeschakeld" v={jn(r.politie) + (r.politie ? ` · reg.nr ${r.politieReg || '–'} · ${r.politieEenheid || '–'}` : '')} />
            <Rij k="Ambulance ter plaatse" v={jn(r.ambulance) + (r.ambulance ? ` · vervoerd: ${jn(r.vervoerd).toLowerCase()}${r.vervoerd ? ` naar ${r.ziekenhuis || '–'}` : ''}` : '')} />
            <Rij k="Camerabeelden veiliggesteld" v={jn(r.camerabeelden)} />
            <Rij k="Geweld door beveiliging" v={jn(r.geweld) + (r.geweld ? `\n${r.geweldToelichting || 'Geen verantwoording ingevuld'}` : '')} />
            <Rij k="Nazorg / opvolging" v={r.nazorg} />
            <Rij k="Overige opmerkingen" v={r.overig} />
          </tbody></table>
        </Blok>

        {d.fotoIds.length > 0 && (
          <Blok titel="Foto's">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>{d.fotoIds.map(f => <img key={f} src={`/api/sak/incidenten/${d.id}/fotos/${f}`} alt="Foto bij het incident" style={{ width: 200, height: 200, objectFit: 'cover' }} />)}</div>
          </Blok>
        )}

        <Blok titel="Logboek">
          <table style={{ width: '100%', borderCollapse: 'collapse' }}><tbody>
            {d.log.map((l, i) => <tr key={i}><td style={{ ...td, width: 140 }}>{t(l.tijd)}</td><td style={td}>{LOGTEKST[l.actie] ?? l.actie}{l.details.via ? ` (${String(l.details.via)})` : ''}</td><td style={td}>{l.door ?? 'systeem'}</td></tr>)}
          </tbody></table>
        </Blok>
        <Vingerafdruk v={(d as Incident & { vingerafdruk?: VA }).vingerafdruk} />
      </main>
    </div>
  );
}

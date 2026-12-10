// Klantrapport (Boaz, 08-12-2026): het beveiligingsrapport zonder notities en
// persoonsgegevens, met een apart deel over terugkerende knelpunten die de klant
// zelf moet oplossen. Licht, voor papier of PDF, zoals het beveiligingsrapport.
// Dezelfde pagina voor de klant (/klant/rapport) en voor de meldkamer om na te
// lezen (/sak/klantrapport). Alleen tellingen en vastgelegde tijden (regel 5).
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Vingerafdruk, type VA } from './Vingerafdruk';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { ApiFout } from './api';

type KMelding = {
  nummer: string; tijd: string; type: string; categorie: string | null; prioriteit: string; locatie: string; status: string;
  medisch: boolean; viaWebsite: boolean; afhandelMinuten: number | null; omschrijving: string | null; afloop?: string | null;
  overgedragen: { aan: string | null; tijd: string } | null;
};
type KR = {
  vingerafdruk?: VA;
  project: { id: string; naam: string; opdrachtgever: string; info: Record<string, string>; beveiliging: string | null };
  gemaakt: string;
  samenvatting: {
    meldingen: number; medisch: number; viaWebsite: number; onveilig: number; onveiligOvergedragen: number;
    perType: Record<string, number>; perCategorie: Record<string, number>; perKanaal?: Record<string, number>; perStatus: Record<string, number>; perAfloop?: Record<string, number>;
    mediaanAfhandelMinuten: number | null; incidenten: { soort: string; aantal: number }[];
    piekBinnen: { aantal: number; tijd: string } | null;
  };
  onveilig: KMelding[];
  terugkerend: {
    inEvenement: { locatie: string; type: string; aantal: number; meldingen: string[]; medisch: number }[];
    overEvenementen: { locatie: string; type: string; aantal: number; evenementen: number; namen: string[] }[];
  };
  meldingen: KMelding[];
};

const t = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleString('nl-NL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–';
const tabel: CSSProperties = { width: '100%', borderCollapse: 'collapse', fontSize: 12 };
const th: CSSProperties = { textAlign: 'left', borderBottom: '2px solid #1b2430', padding: '4px 6px', fontWeight: 700, verticalAlign: 'bottom' };
const td: CSSProperties = { borderBottom: '1px solid #d5dbe2', padding: '4px 6px', verticalAlign: 'top' };
const GOUD = '#a87400';

function Sectie({ n, titel, children }: { n: number; titel: string; children: ReactNode }) {
  return (
    <section aria-label={titel} className="blok" style={{ marginTop: 28 }}>
      <h2 style={{ font: "700 20px 'Barlow Condensed',sans-serif", letterSpacing: '.06em', textTransform: 'uppercase', borderBottom: '2px solid #1b2430', paddingBottom: 4, margin: '0 0 10px' }}>{n}. {titel}</h2>
      {children}
    </section>
  );
}
const Leeg = ({ tekst }: { tekst: string }) => <div style={{ fontSize: 13, color: '#5b646d', fontStyle: 'italic' }}>{tekst}</div>;
function Tabel({ kop, rijen, leeg }: { kop: string[]; rijen: ReactNode[][]; leeg: string }) {
  if (!rijen.length) return <Leeg tekst={leeg} />;
  return (
    <table style={tabel}>
      <thead><tr>{kop.map(k => <th key={k} style={th}>{k}</th>)}</tr></thead>
      <tbody>{rijen.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} style={td}>{c}</td>)}</tr>)}</tbody>
    </table>
  );
}

export function KlantRapport() {
  const [zoek] = useSearchParams();
  const pid = zoek.get('project');
  const klant = useLocation().pathname.startsWith('/klant');
  const [r, setR] = useState<KR | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  useEffect(() => {
    if (!pid) { setFout('Kies eerst een opdracht.'); return; }
    fetch(klant ? `/api/klant/rapport/${pid}` : `/api/sak/klantrapport/${pid}`, { credentials: 'same-origin' })
      .then(async x => { const d = await x.json().catch(() => null); if (!x.ok) throw new ApiFout(x.status, d?.detail?.fout ?? `Fout ${x.status}`); return d as KR; })
      .then(setR).catch((e: ApiFout | Error) => setFout(e instanceof ApiFout ? e.message : 'Geen verbinding met de server.'));
  }, [pid, klant]);
  useEffect(() => { document.title = (r ? `Klantrapport ${r.project.naam}` : 'Klantrapport') + ' · SAK'; }, [r]);

  if (!r) return <div role={fout ? 'alert' : 'status'} style={{ padding: 24, fontFamily: 'Barlow, sans-serif', color: fout ? '#c0362c' : '#5b646d' }}>{fout ?? 'Rapport samenstellen…'}</div>;
  const s = r.samenvatting, info = r.project.info;
  const open = r.onveilig.filter(m => !m.overgedragen);
  return (
    <div style={{ background: '#fff', color: '#1b2430', minHeight: '100vh', fontFamily: 'Barlow, sans-serif' }}>
      <style>{`@media print { .geenprint { display: none !important } @page { margin: 14mm } .blok { break-inside: avoid } }`}</style>
      <div className="geenprint" style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '10px 24px', borderBottom: '1px solid #d5dbe2', background: '#f3f5f8', position: 'sticky', top: 0 }}>
        <Link to={klant ? `/klant?project=${r.project.id}` : `/sak/rapport?project=${r.project.id}`} style={{ color: '#1b2430', fontSize: 14 }}>
          ← {klant ? 'Meekijken' : 'Beveiligingsrapport'}
        </Link>
        {!klant && <span style={{ fontSize: 13, color: GOUD }}>Dit is precies wat de klant ziet.</span>}
        <span style={{ flex: 1 }} />
        <button onClick={() => window.print()} style={{ border: 0, background: '#1b2430', color: '#fff', padding: '7px 14px', cursor: 'pointer', fontSize: 14 }}>Afdrukken of PDF</button>
      </div>
      <main style={{ maxWidth: 1000, margin: '0 auto', padding: '24px 24px 60px' }}>
        <div style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: '#5b646d' }}>Klantrapport</div>
        <h1 style={{ margin: '4px 0 6px', font: "700 38px/1 'Barlow Condensed',sans-serif", textTransform: 'uppercase' }}>{r.project.naam}</h1>
        <div style={{ fontSize: 15 }}>{r.project.opdrachtgever}{r.project.beveiliging ? ` · beveiliging: ${r.project.beveiliging}` : ''}</div>
        <div style={{ fontSize: 13, color: '#5b646d', marginTop: 4 }}>
          {[info.datum, info.open && info.dicht ? `${info.open}–${info.dicht}` : '', info.adres].filter(Boolean).join(' · ') || 'Datum niet ingevuld'}
        </div>
        <div style={{ fontSize: 12, color: '#5b646d', marginTop: 2 }}>
          Samengesteld op {t(r.gemaakt)}. Zonder namen, contactgegevens, notities en foto's: die blijven bij de beveiliging.
        </div>

        <Sectie n={1} titel="Samenvatting">
          <Tabel kop={['', 'Aantal']} leeg="" rijen={[
            ['Meldingen', s.meldingen],
            ['waarvan via de publieke meldpagina', s.viaWebsite],
            ['EHBO / medisch', s.medisch],
            ['Onveilige situaties', s.onveilig],
            ['waarvan overgedragen aan de organisatie', s.onveiligOvergedragen],
            ['Afhandeltijd (middelste waarde)', s.mediaanAfhandelMinuten !== null ? `${s.mediaanAfhandelMinuten} min` : '–'],
            ['Hoogste aantal binnen (telling)', s.piekBinnen ? `${s.piekBinnen.aantal} om ${t(s.piekBinnen.tijd)}` : 'Niet geteld'],
          ]} />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginTop: 12 }}>
            <Tabel kop={['Soort melding', 'Aantal']} leeg="Geen meldingen." rijen={Object.entries(s.perCategorie).map(([k, v]) => [k, v])} />
            <Tabel kop={['Incidenten', 'Aantal']} leeg="Geen incidenten." rijen={s.incidenten.map(i => [i.soort, i.aantal])} />
          </div>
          <div style={{ marginTop: 12 }}>
            <Tabel kop={['Binnengekomen via', 'Aantal']} leeg="Geen meldingen." rijen={Object.entries(s.perKanaal ?? {}).map(([k, v]) => [k, v])} />
          </div>
          <div style={{ marginTop: 12 }}>
            <Tabel kop={['Hoe het afliep', 'Aantal']} leeg="Bij geen enkele melding is een afloop gekozen."
              rijen={Object.entries(s.perAfloop ?? {}).map(([k, v]) => [k, v])} />
          </div>
        </Sectie>

        <Sectie n={2} titel="Terugkerende knelpunten">
          <div style={{ fontSize: 13, marginBottom: 8 }}>
            Dezelfde plek met hetzelfde soort voorval, twee keer of vaker. Dit zijn de punten die de organisatie zelf kan verhelpen,
            zoals een geblokkeerde nooduitgang of een plek waar steeds iemand gewond raakt.
          </div>
          <h3 style={{ fontSize: 15, margin: '10px 0 6px' }}>In deze opdracht</h3>
          <Tabel kop={['Plek', 'Soort', 'Keer', 'waarvan medisch', 'Meldingen']} leeg="Geen plek met hetzelfde voorval vaker dan één keer."
            rijen={r.terugkerend.inEvenement.map(x => [<b>{x.locatie}</b>, x.type, x.aantal, x.medisch || '–', x.meldingen.join(', ')])} />
          <h3 style={{ fontSize: 15, margin: '14px 0 6px' }}>Over meerdere opdrachten heen</h3>
          <Tabel kop={['Plek', 'Soort', 'Keer', 'Bij opdrachten']} leeg="Nog niets dat bij twee of meer opdrachten terugkwam."
            rijen={r.terugkerend.overEvenementen.map(x => [<b>{x.locatie}</b>, x.type, x.aantal, `${x.evenementen}: ${x.namen.join(', ')}`])} />
        </Sectie>

        <Sectie n={3} titel="Onveilige situaties">
          {open.length > 0 && <div style={{ fontSize: 13, color: GOUD, fontWeight: 700, marginBottom: 6 }}>{open.length} nog niet overgedragen aan iemand van de organisatie.</div>}
          <Tabel kop={['Melding', 'Tijd', 'Plek', 'Wat', 'Status', 'Overgedragen aan']} leeg="Geen onveilige situaties gemeld."
            rijen={r.onveilig.map(m => [m.nummer, t(m.tijd), m.locatie || '–', m.omschrijving || '–', m.status,
              m.overgedragen ? `${m.overgedragen.aan ?? ''} · ${t(m.overgedragen.tijd)}` : <span style={{ color: GOUD, fontWeight: 700 }}>Nog niet</span>])} />
        </Sectie>

        <Sectie n={4} titel="Alle meldingen">
          <Tabel kop={['Melding', 'Tijd', 'Soort', 'Categorie', 'Plek', 'Status', 'Afloop', 'Afgehandeld in']} leeg="Geen meldingen."
            rijen={r.meldingen.map(m => [m.nummer, t(m.tijd), m.medisch ? `${m.type} (medisch)` : m.type, m.categorie ?? '–', m.locatie || '–', m.status, m.afloop ?? '–',
              m.afhandelMinuten !== null ? `${m.afhandelMinuten} min` : '–'])} />
        </Sectie>
        <Vingerafdruk v={r.vingerafdruk} />
      </main>
    </div>
  );
}

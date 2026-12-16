// Rapport onveilige situaties en de overdracht ervan (Boaz, 09-12-2026).
//
// Drie standen:
//  ?project=…   de lijst (Boaz 16-12-2026: "daar de lijst bekijken, evt. melden en de
//               situaties inzien"). Vanuit de zijbalk van de meldkamer.
//  ?project=…&overdragen=1
//               werkblad: alle onveilige situaties, kiezen wat erin gaat, en
//               vóór de uitdraai vastleggen wat ermee gebeurt en aan wie.
//               Dit werkblad zelf kan niet worden afgedrukt.
//  ?uitdraai=…  de uitdraai zoals overgedragen (vastgelegd), met handtekening-
//               vak. Licht en zonder knoppen op papier, net als het rapport.
//
// Geen namen van melders, geen telefoonnummers (de API schoont), geen score.
import { useEffect, useMemo, useState, type CSSProperties, type FormEvent } from 'react';
import { Vingerafdruk, type VA } from './Vingerafdruk';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, ApiFout, type Categorie } from './api';
import { Leeg, Sectie, Tabel, t } from './Rapport';
import { uuid7 } from './uuid7';
import { KANALEN } from './Registreren';

type Situatie = {
  id: string; nummer: string; tijd: string; locatie: string; omschrijving: string; gezienDoor: string;
  status: string; prioriteit: string | null; gedaan: string; vakerGemeld?: number;
  dezePlek: { hier: number; totaal: number; evenementen: number } | null;
  overgedragen: { tijd: string; aan: string; door: string; uitdraai?: string }[];
};
type Overdracht = {
  id: string; nummer: string; tijd: string; door: string; doel: string; toelichting: string;
  aan: { naam: string; functie: string; soort: string; organisatie: string }; hoe: string; aantal: number;
  ontvangen: string | null; ontvangenDoor: string | null; ontvangenNotitie: string;
};
type Uitdraai = Overdracht & {
  vingerafdruk?: VA;
  inhoud: {
    project: { id: string; naam: string; opdrachtgever: string; info: Record<string, string> };
    dienst: { naam: string; geopend: string; gesloten: string | null } | null;
    situaties: Situatie[]; plekken: { locatie: string; aantal: number }[];
  };
};
type Overzicht = {
  project: { id: string; naam: string; opdrachtgever: string };
  situaties: Situatie[]; overdrachten: Overdracht[];
  diensten: { id: string; naam: string; geopend: string; gesloten: string | null }[];
  keuzes: { doelen: string[]; aanSoorten: string[]; hoe: string[] };
};

async function vraag<T>(pad: string, init?: RequestInit): Promise<T> {
  const r = await fetch(pad, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...init });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new ApiFout(r.status, d?.detail?.fout ?? (r.status === 422 ? 'Niet alles is goed ingevuld.' : `Fout ${r.status}`));
  return d as T;
}

const knop = (vol = false): CSSProperties => ({ border: '1px solid #1b2430', background: vol ? '#1b2430' : '#fff', color: vol ? '#fff' : '#1b2430', padding: '7px 14px', cursor: 'pointer', fontSize: 14, textDecoration: 'none' });
const veld: CSSProperties = { border: '1px solid #9aa4ae', padding: '7px 8px', fontSize: 14, fontFamily: 'inherit', width: '100%', boxSizing: 'border-box', minWidth: 0, background: '#fff', color: '#1b2430' };
const label: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, fontWeight: 600 };
const GOUD = '#a87400';
const pagina: CSSProperties = { background: '#fff', color: '#1b2430', minHeight: '100vh', fontFamily: 'Barlow, sans-serif' };
const balk: CSSProperties = { display: 'flex', gap: 8, alignItems: 'center', padding: '10px 24px', borderBottom: '1px solid #d5dbe2', background: '#f3f5f8', position: 'sticky', top: 0 };
const PRINT = `@media print { .geenprint { display: none !important } @page { margin: 14mm } .blok { break-inside: avoid } a { color: inherit; text-decoration: none } }`;

const aanTekst = (a: Overdracht['aan']) => [a.naam, [a.functie, a.organisatie].filter(Boolean).join(', ')].filter(Boolean).join(' · ');

export function Onveilig() {
  const [zoek] = useSearchParams();
  const uid = zoek.get('uitdraai');
  if (uid) return <UitdraaiPagina id={uid} />;
  return zoek.get('overdragen')
    ? <Werkblad pid={zoek.get('project')} dienst={zoek.get('dienst')} />
    : <Lijst pid={zoek.get('project')} />;
}

function Werkblad({ pid, dienst }: { pid: string | null; dienst: string | null }) {
  const nav = useNavigate();
  const [o, setO] = useState<Overzicht | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [gekozen, setGekozen] = useState<Set<string> | null>(null);
  const [f, setF] = useState({ doel: '', toelichting: '', aanNaam: '', aanFunctie: '', aanSoort: '', organisatie: '', hoe: '' });
  const [bezig, setBezig] = useState(false);
  const [vormFout, setVormFout] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('alles');

  useEffect(() => {
    if (!pid) { setFout('Kies eerst een evenement in de meldkamer.'); return; }
    setO(null); setGekozen(null);
    vraag<Overzicht>(`/api/sak/onveilig/${pid}${dienst ? `?dienst=${dienst}` : ''}`)
      .then(d => {
        setO(d);
        // Standaard: wat nog niet is overgedragen.
        setGekozen(new Set(d.situaties.filter(s => !s.overgedragen.length).map(s => s.id)));
        setF(x => ({ ...x, organisatie: x.organisatie || d.project.opdrachtgever }));
      })
      .catch((e: ApiFout | Error) => setFout(e instanceof ApiFout ? e.message : 'Geen verbinding met de server.'));
  }, [pid, dienst]);
  useEffect(() => { document.title = 'Onveilige situaties · SAK'; }, []);

  const anders = [f.doel, f.aanSoort, f.hoe].includes('Anders');
  const ontbreekt = useMemo(() => [
    !gekozen?.size && 'minstens één situatie',
    !f.doel && 'wat ermee gebeurt',
    f.aanNaam.trim().length < 2 && 'aan wie (naam)',
    !f.aanSoort && 'wie dat is',
    !f.hoe && 'hoe je hem overdraagt',
    anders && !f.toelichting.trim() && 'een toelichting bij "Anders"',
  ].filter(Boolean) as string[], [gekozen, f, anders]);

  if (!o) return (
    <div role={fout ? 'alert' : 'status'} style={{ padding: 24, fontFamily: 'Barlow, sans-serif', color: fout ? '#c0362c' : '#5b646d' }}>
      {fout ?? 'Onveilige situaties ophalen…'}
    </div>
  );

  async function maak(e: FormEvent) {
    e.preventDefault();
    if (ontbreekt.length || !o || !gekozen) return;
    setBezig(true); setVormFout(null);
    try {
      const u = await vraag<Uitdraai>(`/api/sak/onveilig/${o.project.id}/overdrachten`, {
        method: 'POST', body: JSON.stringify({ id: uuid7(), meldingen: [...gekozen], ...f, dienst }),
      });
      nav(`/sak/onveilig?uitdraai=${u.id}`);
    } catch (x) { setVormFout((x as ApiFout).message); setBezig(false); }
  }

  const zet = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const zichtbaar = o.situaties.filter(FILTERS.find(([k]) => k === filter)![2]);
  const alle = zichtbaar.length > 0 && zichtbaar.every(s => gekozen?.has(s.id));
  // Plekken die bij deze opdracht vaker als onveilig zijn gemeld: daar moet de organisatie iets aan doen.
  const plekken = Object.entries(o.situaties.reduce<Record<string, number>>((a, s) => {
    const p = s.locatie.trim(); if (p) a[p] = (a[p] ?? 0) + 1 + (s.vakerGemeld ?? 0); return a;
  }, {})).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]);

  return (
    <div style={pagina}>
      {/* Het werkblad is geen uitdraai: wie toch afdrukt, krijgt alleen deze zin. */}
      <style>{`@media print { body * { visibility: hidden } .printmelding, .printmelding * { visibility: visible } .printmelding { position: absolute; top: 0; left: 0; display: block !important } }`}</style>
      <div className="printmelding" style={{ display: 'none', padding: 24, fontSize: 18 }}>
        Dit is het werkblad. Maak eerst een uitdraai: vul in wat ermee gebeurt en aan wie hij gaat.
      </div>
      <div style={balk}>
        <Link to={`/sak/rapport?project=${o.project.id}`} style={{ color: '#1b2430', fontSize: 14 }}>← Rapport</Link>
        <span style={{ flex: 1 }} />
        <Link to={`/sak/onveilig?project=${o.project.id}`} style={{ color: '#1b2430', fontSize: 14 }}>Lijst onveilige situaties</Link>
        <Link to={`/sak/meldkamer?project=${o.project.id}`} style={{ color: '#1b2430', fontSize: 14 }}>Meldkamer</Link>
      </div>
      <main style={{ maxWidth: 1000, margin: '0 auto', padding: '24px 24px 60px' }}>
        <div style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: '#5b646d' }}>Onveilige situaties · lijst en overdracht aan de organisatie</div>
        <h1 style={{ margin: '4px 0 6px', font: "700 38px/1 'Barlow Condensed',sans-serif", textTransform: 'uppercase' }}>{o.project.naam}</h1>
        <div style={{ fontSize: 15 }}>{o.project.opdrachtgever}</div>
        <div style={{ fontSize: 13, color: '#5b646d', marginTop: 6, maxWidth: 720, lineHeight: 1.45 }}>
          Kies de situaties, vul in wat ermee gebeurt en aan wie je het rapport geeft. Pas dan komt de uitdraai. Elke overdracht blijft hieronder staan,
          zodat je altijd terugziet wie van de organisatie wanneer op de hoogte is gebracht.
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 14, fontSize: 14 }}>
          <label htmlFor="dienst" style={{ fontWeight: 600 }}>Dienst</label>
          <select id="dienst" aria-label="Dienst" value={dienst ?? ''} style={{ ...veld, width: 'auto' }}
            onChange={e => nav(`/sak/onveilig?project=${o.project.id}&overdragen=1${e.target.value ? `&dienst=${e.target.value}` : ''}`)}>
            <option value="">Hele opdracht</option>
            {o.diensten.map(d => <option key={d.id} value={d.id}>{d.naam || 'Dienst'} · {t(d.geopend)}{d.gesloten ? '' : ' (open)'}</option>)}
          </select>
        </div>

        <Sectie n={1} titel="Situaties" id="situaties">
          <div style={{ fontSize: 13, color: '#5b646d', marginBottom: 10, maxWidth: 760, lineHeight: 1.45 }}>
            Alles wat als onveilige situatie binnenkwam: via de meldpagina, WhatsApp, de app van het personeel, of door de meldkamer
            geregistreerd (portofoon, telefoon). Noemt de meldkamer een melding later een onveilige situatie, dan staat hij hier ook.
          </div>
          <div role="group" aria-label="Welke situaties" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            {FILTERS.map(([k, naam, f]) => {
              const n = o.situaties.filter(f).length;
              const aan = filter === k;
              return (
                <button key={k} type="button" aria-pressed={aan} onClick={() => setFilter(k)} data-filter={k}
                  style={{ border: `1px solid ${aan ? '#1b2430' : '#9aa4ae'}`, background: aan ? '#1b2430' : '#fff', color: aan ? '#fff' : '#1b2430',
                    padding: '6px 12px', cursor: 'pointer', fontSize: 14, display: 'flex', gap: 8, alignItems: 'baseline' }}>
                  {naam}<span style={{ font: "700 14px 'JetBrains Mono',monospace", color: aan ? '#fff' : k !== 'alles' && n > 0 ? GOUD : '#5b646d' }}>{n}</span>
                </button>
              );
            })}
          </div>
          {plekken.length > 0 && (
            <div style={{ fontSize: 13, marginBottom: 12, borderLeft: `3px solid ${GOUD}`, padding: '4px 10px', background: '#fbf6ea' }}>
              <b>Komt vaker terug:</b> {plekken.map(([p, n]) => `${p} (${n}×)`).join(' · ')}
            </div>
          )}
          {o.situaties.length === 0 ? <Leeg tekst={dienst ? 'Geen onveilige situaties gemeld in deze dienst.' : 'Geen onveilige situaties gemeld bij deze opdracht.'} />
          : zichtbaar.length === 0 ? <Leeg tekst={filter === 'open' ? 'Geen open onveilige situaties: alles is opgelost of afgewezen.' : 'Alles is overgedragen aan de organisatie.'} />
          : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead><tr>
                <th style={{ textAlign: 'left', borderBottom: '2px solid #1b2430', padding: 4, width: 28 }}>
                  <input type="checkbox" aria-label="Alles kiezen" checked={alle}
                    onChange={() => { const n = new Set(gekozen); zichtbaar.forEach(s => alle ? n.delete(s.id) : n.add(s.id)); setGekozen(n); }} />
                </th>
                {['Melding', 'Tijd', 'Plek', 'Wat', 'Binnengekomen via', 'Status', 'Overgedragen aan de organisatie'].map(k =>
                  <th key={k} style={{ textAlign: 'left', borderBottom: '2px solid #1b2430', padding: '4px 6px' }}>{k}</th>)}
              </tr></thead>
              <tbody>{zichtbaar.map(s => (
                <tr key={s.id} data-situatie={s.nummer}>
                  <td style={{ borderBottom: '1px solid #d5dbe2', padding: 4, verticalAlign: 'top' }}>
                    <input type="checkbox" aria-label={`Kies ${s.nummer}`} checked={!!gekozen?.has(s.id)}
                      onChange={() => { const n = new Set(gekozen); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); setGekozen(n); }} />
                  </td>
                  <td style={cel}>{s.nummer}{!!s.vakerGemeld && <div style={{ color: '#5b646d', fontSize: 12 }}>+{s.vakerGemeld} keer gemeld</div>}</td>
                  <td style={cel}>{t(s.tijd)}</td>
                  <td style={cel}>{s.locatie || '–'}{s.dezePlek && s.dezePlek.totaal > 1 && <div style={{ color: GOUD, fontSize: 12 }}>{herhaling(s.dezePlek)}</div>}</td>
                  <td style={cel}>{s.omschrijving || '–'}</td>
                  <td style={cel}>{s.gezienDoor}</td>
                  <td style={cel} data-status>{OPEN.includes(s.status)
                    ? <span style={{ color: GOUD, fontWeight: 700 }}>{s.status === 'Nieuw' ? 'Open, nog niet opgepakt' : 'Open'}</span>
                    : <><span style={{ color: s.status === 'Opgelost' ? GROEN : '#5b646d', fontWeight: 700 }}>{s.status}</span>
                        {s.gedaan && <div style={{ fontSize: 12 }}>{s.gedaan}</div>}</>}</td>
                  <td style={cel}>{s.overgedragen.length
                    ? s.overgedragen.map((x, i) => <div key={i}>{x.aan} · {t(x.tijd)}</div>)
                    : <span style={{ color: GOUD, fontWeight: 700 }}>Nog niet</span>}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </Sectie>

        <Sectie n={2} titel="Uitdraai maken" id="uitdraai">
          <form aria-label="Uitdraai maken" onSubmit={maak} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
            <label style={label}>Wat gebeurt ermee
              <select aria-label="Wat gebeurt ermee" value={f.doel} onChange={zet('doel')} style={veld}>
                <option value="">Kies…</option>{o.keuzes.doelen.map(x => <option key={x}>{x}</option>)}
              </select>
            </label>
            <label style={label}>Aan wie (naam)
              <input aria-label="Aan wie (naam)" value={f.aanNaam} onChange={zet('aanNaam')} maxLength={100} placeholder="Voor- en achternaam" style={veld} />
            </label>
            <label style={label}>Functie
              <input aria-label="Functie" value={f.aanFunctie} onChange={zet('aanFunctie')} maxLength={100} placeholder="Bijv. voorzitter, eigenaar, productieleider" style={veld} />
            </label>
            <label style={label}>Wie is dat
              <select aria-label="Wie is dat" value={f.aanSoort} onChange={zet('aanSoort')} style={veld}>
                <option value="">Kies…</option>{o.keuzes.aanSoorten.map(x => <option key={x}>{x}</option>)}
              </select>
            </label>
            <label style={label}>Organisatie
              <input aria-label="Organisatie" value={f.organisatie} onChange={zet('organisatie')} maxLength={200} style={veld} />
            </label>
            <label style={label}>Hoe overgedragen
              <select aria-label="Hoe overgedragen" value={f.hoe} onChange={zet('hoe')} style={veld}>
                <option value="">Kies…</option>{o.keuzes.hoe.map(x => <option key={x}>{x}</option>)}
              </select>
            </label>
            <label style={{ ...label, gridColumn: '1 / -1' }}>Toelichting{anders ? ' (verplicht bij "Anders")' : ' (mag leeg)'}
              <input aria-label="Toelichting" value={f.toelichting} onChange={zet('toelichting')} maxLength={1000} style={{ ...veld, borderColor: anders && !f.toelichting.trim() ? GOUD : '#9aa4ae' }} />
            </label>
            <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <button type="submit" disabled={bezig || ontbreekt.length > 0} style={{ ...knop(true), opacity: ontbreekt.length ? 0.45 : 1, cursor: ontbreekt.length ? 'default' : 'pointer' }}>
                Vastleggen en uitdraai maken ({gekozen?.size ?? 0})
              </button>
              {ontbreekt.length > 0 && <span style={{ fontSize: 13, color: GOUD }}>Nog nodig: {ontbreekt.join(', ')}.</span>}
              {vormFout && <span role="alert" style={{ fontSize: 13, color: '#c0362c' }}>{vormFout}</span>}
            </div>
          </form>
        </Sectie>

        <Sectie n={3} titel="Eerder overgedragen" id="overdrachten">
          <Tabel kop={['Nummer', 'Wanneer', 'Aan', 'Wie', 'Wat ermee gebeurt', 'Hoe', 'Situaties', 'Ontvangst', '']}
            leeg="Nog niets overgedragen bij deze opdracht."
            rijen={o.overdrachten.map(x => [
              <span data-overdracht={x.nummer}>{x.nummer}</span>, t(x.tijd), aanTekst(x.aan), x.aan.soort,
              x.doel + (x.toelichting ? ` (${x.toelichting})` : ''), x.hoe, x.aantal,
              x.ontvangen ? `Bevestigd ${t(x.ontvangen)}` : <span style={{ color: GOUD, fontWeight: 700 }}>Nog niet bevestigd</span>,
              <Link to={`/sak/onveilig?uitdraai=${x.id}`} style={{ color: '#1b2430' }}>Uitdraai</Link>,
            ])} />
        </Sectie>
      </main>
    </div>
  );
}

const OPEN = ['Nieuw', 'In behandeling'];
const GROEN = '#1f7a4d';
type Filter = 'alles' | 'open' | 'nietOver';
const FILTERS: [Filter, string, (s: Situatie) => boolean][] = [
  ['alles', 'Alles', () => true],
  ['open', 'Nog open', s => OPEN.includes(s.status)],
  ['nietOver', 'Nog niet overgedragen', s => s.overgedragen.length === 0],
];
const cel: CSSProperties = { borderBottom: '1px solid #d5dbe2', padding: '4px 6px', verticalAlign: 'top' };
const herhaling = (p: NonNullable<Situatie['dezePlek']>) =>
  `${p.hier}× bij deze opdracht${p.evenementen > 1 ? `, ${p.totaal}× bij ${p.evenementen} opdrachten` : ''}`;

function UitdraaiPagina({ id }: { id: string }) {
  const [u, setU] = useState<Uitdraai | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [notitie, setNotitie] = useState('');
  const [bezig, setBezig] = useState(false);
  useEffect(() => {
    vraag<Uitdraai>(`/api/sak/onveilig/overdrachten/${id}`).then(setU)
      .catch((e: ApiFout | Error) => setFout(e instanceof ApiFout ? e.message : 'Geen verbinding met de server.'));
  }, [id]);
  useEffect(() => { document.title = (u ? `${u.nummer} onveilige situaties ${u.inhoud.project.naam}` : 'Onveilige situaties') + ' · SAK'; }, [u]);
  if (!u) return (
    <div role={fout ? 'alert' : 'status'} style={{ padding: 24, fontFamily: 'Barlow, sans-serif', color: fout ? '#c0362c' : '#5b646d' }}>
      {fout ?? 'Uitdraai ophalen…'}
    </div>
  );
  const p = u.inhoud.project;
  return (
    <div style={pagina}>
      <style>{PRINT}</style>
      <div className="geenprint" style={balk}>
        <Link to={`/sak/onveilig?project=${p.id}&overdragen=1`} style={{ color: '#1b2430', fontSize: 14 }}>← Onveilige situaties</Link>
        <span style={{ flex: 1 }} />
        <button onClick={() => window.print()} style={knop(true)}>Afdrukken of PDF</button>
      </div>
      <main style={{ maxWidth: 1000, margin: '0 auto', padding: '24px 24px 60px' }}>
        <div style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: '#5b646d' }}>Onveilige situaties · {u.nummer}</div>
        <h1 style={{ margin: '4px 0 6px', font: "700 38px/1 'Barlow Condensed',sans-serif", textTransform: 'uppercase' }}>{p.naam}</h1>
        <div style={{ fontSize: 15 }}>{p.opdrachtgever}{p.info?.adres ? ` · ${p.info.adres}` : ''}</div>
        {u.inhoud.dienst && <div style={{ fontSize: 14, marginTop: 4, fontWeight: 700 }}>Dienst {u.inhoud.dienst.naam ? `“${u.inhoud.dienst.naam}” ` : ''}van {t(u.inhoud.dienst.geopend)}{u.inhoud.dienst.gesloten ? ` tot ${t(u.inhoud.dienst.gesloten)}` : ''}</div>}

        <section aria-label="Overdracht" data-overdracht-kop style={{ border: '2px solid #1b2430', padding: 14, marginTop: 16, display: 'grid', gridTemplateColumns: '170px 1fr', gap: '4px 12px', fontSize: 14 }}>
          <b>Overgedragen aan</b><span>{aanTekst(u.aan)} ({u.aan.soort})</span>
          <b>Wat ermee gebeurt</b><span>{u.doel}{u.toelichting ? `: ${u.toelichting}` : ''}</span>
          <b>Hoe</b><span>{u.hoe}</span>
          <b>Wanneer, door wie</b><span>{t(u.tijd)} · {u.door}</span>
          <b>Ontvangst</b><span data-ontvangst>{u.ontvangen ? `Bevestigd op ${t(u.ontvangen)} (vastgelegd door ${u.ontvangenDoor})${u.ontvangenNotitie ? `: ${u.ontvangenNotitie}` : ''}` : 'Nog niet bevestigd'}</span>
        </section>

        <Sectie n={1} titel="Situaties" id="situaties">
          <Tabel kop={['Melding', 'Tijd', 'Plek', 'Wat', 'Gezien door', 'Wat de beveiliging deed']} leeg="Geen situaties."
            rijen={u.inhoud.situaties.map(s => [s.nummer, t(s.tijd),
              <>{s.locatie || '–'}{s.dezePlek && s.dezePlek.totaal > 1 && <div style={{ color: GOUD, fontSize: 11 }}>{herhaling(s.dezePlek)}</div>}</>,
              s.omschrijving || '–', s.gezienDoor, s.gedaan || '–'])} />
        </Sectie>
        <Sectie n={2} titel="Steeds dezelfde plek" id="plekken">
          <Tabel kop={['Plek', 'Keer in deze uitdraai']} leeg="Geen plek komt vaker dan één keer voor in deze uitdraai."
            rijen={u.inhoud.plekken.map(x => [x.locatie, x.aantal])} />
        </Sectie>
        <Sectie n={3} titel="Ontvangen" id="ontvangen">
          <div className="blok" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24, fontSize: 13, marginTop: 8 }}>
            <div>Naam ontvanger<div style={{ borderBottom: '1px solid #1b2430', height: 34 }} /></div>
            <div>Datum en handtekening<div style={{ borderBottom: '1px solid #1b2430', height: 34 }} /></div>
          </div>
          <div style={{ fontSize: 12, color: '#5b646d', marginTop: 10 }}>
            Overgedragen door de beveiliging. Namen van melders en contactgegevens staan bewust niet in dit overzicht.
          </div>
        </Sectie>

        {!u.ontvangen && (
          <form className="geenprint" aria-label="Ontvangst vastleggen" style={{ marginTop: 24, display: 'flex', gap: 8, alignItems: 'center', border: `1px solid ${GOUD}`, padding: 12 }}
            onSubmit={async e => {
              e.preventDefault(); setBezig(true);
              try { setU(await vraag<Uitdraai>(`/api/sak/onveilig/overdrachten/${u.id}/ontvangen`, { method: 'POST', body: JSON.stringify({ notitie }) })); }
              catch (x) { setFout((x as ApiFout).message); }
              finally { setBezig(false); }
            }}>
            <span style={{ fontSize: 14, fontWeight: 600 }}>Getekend of bevestigd?</span>
            <input aria-label="Notitie bij ontvangst" value={notitie} onChange={e => setNotitie(e.target.value)} maxLength={500}
              placeholder="Bijv. getekend op papier, bevestigd per mail" style={{ ...veld, flex: 1 }} />
            <button type="submit" disabled={bezig} style={knop(true)}>Ontvangst vastleggen</button>
            {fout && <span role="alert" style={{ color: '#c0362c', fontSize: 13 }}>{fout}</span>}
          </form>
        )}
        <Vingerafdruk v={u.vingerafdruk} />
      </main>
    </div>
  );
}


// ---------------------------------------------------------------- de lijst

/** De lijst onveilige situaties: bekijken, inzien, melden. De uitdraai voor de organisatie
 *  is een aparte stap (knop rechtsboven, en via het rapport). */
function Lijst({ pid }: { pid: string | null }) {
  const [o, setO] = useState<Overzicht | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('open');
  const [open, setOpen] = useState<string | null>(null);
  const [melden, setMelden] = useState<{ categorie: Categorie; plekken: string[] } | null>(null);
  const [m, setM] = useState({ locatie: '', tekst: '', kanaal: 'portofoon', afgehandeld: false });
  const [bezig, setBezig] = useState(false);
  const [meldFout, setMeldFout] = useState<string | null>(null);
  const [gemeld, setGemeld] = useState<string | null>(null);

  const laad = () => {
    if (!pid) { setFout('Kies eerst een evenement in de meldkamer.'); return; }
    vraag<Overzicht>(`/api/sak/onveilig/${pid}`).then(d => { setO(d); setFout(null); })
      .catch((e: ApiFout | Error) => setFout(e instanceof ApiFout ? e.message : 'Geen verbinding met de server.'));
  };
  useEffect(laad, [pid]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { document.title = 'Onveilige situaties · SAK'; }, []);

  async function begin() {
    setGemeld(null); setMeldFout(null);
    try {
      const d = await api.dashboard(pid!);
      const c = d.categorieen.find(x => x.type === 'Onveilige situatie');
      if (!c) { setMeldFout('Deze opdrachtgever heeft geen soort voor onveilige situaties.'); return; }
      setMelden({ categorie: c, plekken: d.plekken });
      setM({ locatie: '', tekst: '', kanaal: 'portofoon', afgehandeld: false });
    } catch (e) { setMeldFout((e as ApiFout).message); }
  }
  async function verstuur(e: FormEvent) {
    e.preventDefault();
    if (!melden || !pid) return;
    setBezig(true); setMeldFout(null);
    try {
      await api.registreer({ id: uuid7(), project: pid, categorie: melden.categorie.sleutel, locatie: m.locatie.trim(),
        tekst: m.tekst.trim(), kanaal: m.kanaal, afgehandeld: m.afgehandeld });
      setGemeld(`Gemeld: ${m.locatie.trim()}. Hij staat ook in de meldkamer.`);
      setMelden(null);
      if (m.afgehandeld) setFilter('alles');
      laad();
    } catch (x) { setMeldFout((x as ApiFout).message); }
    finally { setBezig(false); }
  }

  if (!o) return (
    <div role={fout ? 'alert' : 'status'} style={{ padding: 24, fontFamily: 'Barlow, sans-serif', color: fout ? '#c0362c' : '#5b646d' }}>
      {fout ?? 'Onveilige situaties ophalen…'}
    </div>
  );
  // Nieuwste bovenaan: dit is een lijst om te bekijken, geen verslag.
  const zichtbaar = [...o.situaties].reverse().filter(FILTERS.find(([k]) => k === filter)![2]);
  const plekken = Object.entries(o.situaties.reduce<Record<string, number>>((a, s) => {
    const p = s.locatie.trim(); if (p) a[p] = (a[p] ?? 0) + 1 + (s.vakerGemeld ?? 0); return a;
  }, {})).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]);
  const kan = !bezig && m.locatie.trim().length > 0 && m.tekst.trim().length > 0;

  return (
    <div style={pagina}>
      <div style={balk}>
        <Link to={`/sak/meldkamer?project=${o.project.id}`} style={{ color: '#1b2430', fontSize: 14 }}>← Meldkamer</Link>
        <span style={{ flex: 1 }} />
        <Link to={`/sak/rapport?project=${o.project.id}`} style={{ color: '#1b2430', fontSize: 14 }}>Rapport</Link>
      </div>
      <main style={{ maxWidth: 1100, margin: '0 auto', padding: '24px 24px 60px' }}>
        <div style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: '#5b646d' }}>Onveilige situaties</div>
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 260 }}>
            <h1 style={{ margin: '4px 0 6px', font: "700 38px/1 'Barlow Condensed',sans-serif", textTransform: 'uppercase' }}>{o.project.naam}</h1>
            <div style={{ fontSize: 15 }}>{o.project.opdrachtgever}</div>
          </div>
          {!melden && <button type="button" onClick={begin} style={knop(true)}>+ Onveilige situatie melden</button>}
          <Link to={`/sak/onveilig?project=${o.project.id}&overdragen=1`} style={knop()}>Rapport maken en overdragen</Link>
        </div>
        <div style={{ fontSize: 13, color: '#5b646d', marginTop: 8, maxWidth: 760, lineHeight: 1.45 }}>
          Alles wat als onveilige situatie binnenkwam: via de meldpagina, WhatsApp, de app van het personeel, of hier en in de meldkamer
          geregistreerd. Klik op een situatie om hem in te zien.
        </div>
        {gemeld && <div role="status" style={{ marginTop: 10, fontSize: 14, color: GROEN, fontWeight: 600 }}>{gemeld}</div>}
        {meldFout && !melden && <div role="alert" style={{ marginTop: 10, fontSize: 14, color: '#c0362c' }}>{meldFout}</div>}

        {melden && (
          <form aria-label="Onveilige situatie melden" onSubmit={verstuur}
            style={{ marginTop: 16, border: `1px solid ${GOUD}`, background: '#fbf6ea', padding: 14, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
            <div style={{ gridColumn: '1 / -1', font: "700 16px 'Barlow Condensed',sans-serif", letterSpacing: '.08em', textTransform: 'uppercase' }}>Onveilige situatie melden</div>
            <label style={label}>Waar
              <input aria-label="Waar" list="onveilig-plekken" value={m.locatie} maxLength={200} onChange={e => setM({ ...m, locatie: e.target.value })}
                placeholder="Bijv. trap naar de kelder" style={veld} />
              <datalist id="onveilig-plekken">{melden.plekken.map(p => <option key={p} value={p} />)}</datalist>
            </label>
            <label style={label}>Hoe kwam het binnen
              <select aria-label="Hoe kwam het binnen" value={m.kanaal} onChange={e => setM({ ...m, kanaal: e.target.value })} style={veld}>
                {KANALEN.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
              </select>
            </label>
            <label style={{ ...label, gridColumn: '1 / -1' }}>Wat is er onveilig
              <textarea aria-label="Wat is er onveilig" value={m.tekst} maxLength={2000} rows={3} onChange={e => setM({ ...m, tekst: e.target.value })}
                placeholder="Bijv. nooduitgang geblokkeerd door kratten, glas op de trap" style={{ ...veld, resize: 'vertical' }} />
            </label>
            <label style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}>
              <input type="checkbox" checked={m.afgehandeld} onChange={e => setM({ ...m, afgehandeld: e.target.checked })} />
              Al opgelost ter plekke (alleen vastleggen)
            </label>
            <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <button type="submit" disabled={!kan} style={{ ...knop(true), opacity: kan ? 1 : 0.45, cursor: kan ? 'pointer' : 'default' }}>Melden</button>
              <button type="button" onClick={() => setMelden(null)} style={knop()}>Annuleer</button>
              {!kan && !bezig && <span style={{ fontSize: 13, color: GOUD }}>Vul in waar het is en wat er onveilig is.</span>}
              {meldFout && <span role="alert" style={{ fontSize: 13, color: '#c0362c' }}>{meldFout}</span>}
            </div>
          </form>
        )}

        <div role="group" aria-label="Welke situaties" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '18px 0 12px' }}>
          {FILTERS.map(([k, naam, f]) => {
            const n = o.situaties.filter(f).length;
            const aan = filter === k;
            return (
              <button key={k} type="button" aria-pressed={aan} onClick={() => setFilter(k)} data-filter={k}
                style={{ border: `1px solid ${aan ? '#1b2430' : '#9aa4ae'}`, background: aan ? '#1b2430' : '#fff', color: aan ? '#fff' : '#1b2430',
                  padding: '6px 12px', cursor: 'pointer', fontSize: 14, display: 'flex', gap: 8, alignItems: 'baseline' }}>
                {naam}<span style={{ font: "700 14px 'JetBrains Mono',monospace", color: aan ? '#fff' : k !== 'alles' && n > 0 ? GOUD : '#5b646d' }}>{n}</span>
              </button>
            );
          })}
        </div>
        {plekken.length > 0 && (
          <div style={{ fontSize: 13, marginBottom: 12, borderLeft: `3px solid ${GOUD}`, padding: '4px 10px', background: '#fbf6ea' }}>
            <b>Komt vaker terug:</b> {plekken.map(([p, n]) => `${p} (${n}×)`).join(' · ')}
          </div>
        )}
        {o.situaties.length === 0 ? <Leeg tekst="Nog geen onveilige situaties gemeld bij deze opdracht." />
        : zichtbaar.length === 0 ? <Leeg tekst={filter === 'open' ? 'Niets open: alles is opgelost of afgewezen.' : 'Alles is overgedragen aan de organisatie.'} />
        : (
          <div role="list" aria-label="Onveilige situaties" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {zichtbaar.map(s => {
              const isOpen = OPEN.includes(s.status);
              const uit = open === s.id;
              return (
                <div role="listitem" key={s.id} data-situatie={s.nummer}
                  style={{ border: '1px solid #d5dbe2', borderLeft: `4px solid ${isOpen ? GOUD : s.status === 'Opgelost' ? GROEN : '#9aa4ae'}`, background: '#fff' }}>
                  <button type="button" aria-expanded={uit} onClick={() => setOpen(uit ? null : s.id)}
                    style={{ width: '100%', display: 'grid', gridTemplateColumns: '76px 110px minmax(120px, 1fr) minmax(160px, 2fr) 150px', gap: 10, alignItems: 'start',
                      textAlign: 'left', padding: '10px 12px', border: 0, background: 'transparent', cursor: 'pointer', color: '#1b2430', fontSize: 14, fontFamily: 'inherit' }}>
                    <span style={{ font: "600 13px 'JetBrains Mono',monospace" }}>{s.nummer}</span>
                    <span style={{ fontSize: 13, color: '#5b646d' }}>{t(s.tijd)}</span>
                    <span style={{ fontWeight: 600 }}>{s.locatie || '–'}{s.dezePlek && s.dezePlek.totaal > 1 && <span style={{ display: 'block', color: GOUD, fontSize: 12, fontWeight: 400 }}>{herhaling(s.dezePlek)}</span>}</span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: uit ? 'normal' : 'nowrap' }}>{s.omschrijving || '–'}</span>
                    <span data-status style={{ fontWeight: 700, color: isOpen ? GOUD : s.status === 'Opgelost' ? GROEN : '#5b646d' }}>
                      {isOpen ? (s.status === 'Nieuw' ? 'Open, nog niet opgepakt' : 'Open') : s.status}
                    </span>
                  </button>
                  {uit && (
                    <div aria-label={`Details ${s.nummer}`} role="region" style={{ padding: '4px 12px 12px 98px', display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '4px 14px', fontSize: 14 }}>
                      <span style={{ color: '#5b646d' }}>Wat</span><span>{s.omschrijving || '–'}</span>
                      <span style={{ color: '#5b646d' }}>Binnengekomen via</span><span>{s.gezienDoor}</span>
                      {!!s.vakerGemeld && <><span style={{ color: '#5b646d' }}>Vaker gemeld</span><span>Nog {s.vakerGemeld}× door een ander gemeld</span></>}
                      <span style={{ color: '#5b646d' }}>Status</span><span>{s.status}{s.gedaan ? ` · ${s.gedaan}` : ''}</span>
                      <span style={{ color: '#5b646d' }}>Organisatie</span>
                      <span>{s.overgedragen.length
                        ? s.overgedragen.map((x, i) => <div key={i}>Overgedragen aan {x.aan} · {t(x.tijd)}</div>)
                        : <span style={{ color: GOUD, fontWeight: 700 }}>Nog niet overgedragen</span>}</span>
                      <span />
                      <span><Link to={`/sak/meldkamer?project=${o.project.id}&filter=alle&m=${s.id}`} style={{ color: '#1b2430', fontWeight: 600 }}>
                        Openen in de meldkamer (foto's, notities, logboek) →</Link></span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}

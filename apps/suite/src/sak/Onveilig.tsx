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
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type FormEvent } from 'react';
import { Vingerafdruk, type VA } from './Vingerafdruk';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, ApiFout, useStroom, type Categorie, type Opdrachtgever } from './api';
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
// Boaz 17-12-2026: "meer in de stijl van de andere meldingen". Dus de donkere meldkamer
// (zelfde opbouw als Gevonden voorwerpen) en het meldvak zoals "+ Melding" in de meldkamer
// (Registreren): soort, binnengekomen via, plek, toelichting, en dan "Melding openen" of
// "Alleen registreren · al afgehandeld". Het rapport en de uitdraai blijven licht: dat is papier.

const D = { bg: '#0a0c0e', paneel: '#0d1013', lijn: '#232a31', rand: '#2c343c', tekst: '#e6e9ec', zacht: '#c3cad1', grijs: '#8a949e',
  goud: '#f2b33d', groen: '#4fd18b', rood: '#ff5f57' };
const dms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const dInvoer: CSSProperties = { background: D.bg, border: `1px solid ${D.rand}`, color: D.tekst, padding: '7px 8px', fontSize: 14, minWidth: 0, fontFamily: 'inherit', width: '100%', boxSizing: 'border-box' };
const dKnop = (sterk = false, kleur = D.goud): CSSProperties => ({
  border: sterk ? 0 : `1px solid ${D.rand}`, background: sterk ? kleur : 'transparent', color: sterk ? D.bg : D.zacht,
  padding: '6px 10px', cursor: 'pointer', fontSize: 13, fontWeight: sterk ? 700 : 400, whiteSpace: 'nowrap', textDecoration: 'none',
  display: 'inline-flex', alignItems: 'center', gap: 6 });
const dPaneel: CSSProperties = { border: `1px solid ${D.lijn}`, background: D.paneel, padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };
const kleurVan = (s: Situatie) => OPEN.includes(s.status) ? D.goud : s.status === 'Opgelost' ? D.groen : D.grijs;

/** De lijst onveilige situaties: bekijken, inzien, melden. De uitdraai voor de organisatie
 *  is een aparte stap (knop rechtsboven, en via het rapport). */
function Lijst({ pid: gevraagd }: { pid: string | null }) {
  const [, setZoek] = useSearchParams();
  const [ogs, setOgs] = useState<Opdrachtgever[] | null>(null);
  const [o, setO] = useState<Overzicht | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('open');
  const [open, setOpen] = useState<string | null>(null);
  const [soorten, setSoorten] = useState<{ categorieen: Categorie[]; plekken: string[] } | null>(null);
  const [m, setM] = useState({ categorie: '', locatie: '', tekst: '', kanaal: 'portofoon' });
  const [id, setId] = useState(uuid7);   // één id per melding: dubbel klikken geeft geen twee
  const [bezig, setBezig] = useState(false);
  const [meldFout, setMeldFout] = useState<string | null>(null);
  const [gemeld, setGemeld] = useState<string | null>(null);

  const projecten = useMemo(() => ogs?.flatMap(x => x.projecten.map(p => ({ ...p, og: x.naam }))) ?? [], [ogs]);
  const pid = gevraagd ?? projecten[0]?.id ?? null;
  useEffect(() => { api.projecten().then(setOgs).catch(() => setOgs([])); document.title = 'SAK · Onveilige situaties'; }, []);

  const laad = useCallback(() => {
    if (!pid) return;
    vraag<Overzicht>(`/api/sak/onveilig/${pid}`).then(d => { setO(d); setFout(null); })
      .catch((e: ApiFout | Error) => setFout(e instanceof ApiFout ? e.message : 'Geen verbinding met de server.'));
  }, [pid]);
  useEffect(laad, [laad]);
  const verbonden = useStroom(laad);

  // De soorten voor onveilige situaties van deze opdrachtgever. Heeft hij er geen eigen,
  // dan geeft de API de vaste "Onveilige situatie" (soorten.registreerbaar).
  useEffect(() => {
    if (!pid) return;
    setSoorten(null);
    api.dashboard(pid).then(d => {
      const c = d.categorieen.filter(x => x.type === 'Onveilige situatie');
      setSoorten({ categorieen: c, plekken: d.plekken });
      setM(x => ({ ...x, categorie: c.length === 1 ? c[0].sleutel : '' }));
    }).catch((e: ApiFout) => setMeldFout(e.message));
  }, [pid]);

  async function verstuur(afgehandeld: boolean) {
    if (!pid) return;
    if (!m.categorie) { setMeldFout('Kies eerst wat voor onveilige situatie.'); return; }
    if (!m.locatie.trim()) { setMeldFout('Waar is het? Vul de plek in.'); return; }
    if (!m.tekst.trim()) { setMeldFout('Wat is er onveilig? Schrijf het kort op.'); return; }
    setBezig(true); setMeldFout(null);
    try {
      await api.registreer({ id, project: pid, categorie: m.categorie, locatie: m.locatie.trim(), tekst: m.tekst.trim(), kanaal: m.kanaal, afgehandeld });
      setGemeld(afgehandeld ? `Vastgelegd als al afgehandeld: ${m.locatie.trim()}.` : `Gemeld: ${m.locatie.trim()}. De melding staat open in de meldkamer.`);
      setM(x => ({ ...x, locatie: '', tekst: '' }));
      setId(uuid7());
      if (afgehandeld) setFilter('alles');
      laad();
    } catch (x) { setMeldFout((x as ApiFout).message); }
    finally { setBezig(false); }
  }

  const zichtbaar = o ? [...o.situaties].reverse().filter(FILTERS.find(([k]) => k === filter)![2]) : [];
  const plekken = o ? Object.entries(o.situaties.reduce<Record<string, number>>((a, s) => {
    const p = s.locatie.trim(); if (p) a[p] = (a[p] ?? 0) + 1 + (s.vakerGemeld ?? 0); return a;
  }, {})).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]) : [];
  const klaar = !!m.categorie && !!m.locatie.trim() && !!m.tekst.trim();

  return (
    <div style={{ minHeight: '100vh', background: D.bg, color: D.tekst, fontFamily: 'Barlow, sans-serif', display: 'flex', flexDirection: 'column' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', minHeight: 52, padding: '8px 14px', borderBottom: `1px solid ${D.lijn}`, background: D.paneel }}>
        <a href="/" title="Wissel van programma" style={{ display: 'flex', alignItems: 'baseline', gap: 8, color: 'inherit', textDecoration: 'none' }}>
          <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: D.goud, letterSpacing: '.06em' }}>SAK</span>
          <span style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: D.grijs }}>Onveilige situaties</span>
        </a>
        {projecten.length > 0 && (
          <select aria-label="Evenement" value={pid ?? ''} onChange={e => setZoek({ project: e.target.value }, { replace: true })} style={{ ...dInvoer, width: 'auto', maxWidth: 300, fontSize: 13 }}>
            {projecten.map(p => <option key={p.id} value={p.id}>{p.og} · {p.naam}</option>)}
          </select>
        )}
        <span style={{ fontSize: 12, color: verbonden ? D.groen : D.rood }}>{verbonden ? '● Live' : '● Verbinding kwijt'}</span>
        <div style={{ flex: 1 }} />
        {pid && <Link to={`/sak/onveilig?project=${pid}&overdragen=1`} style={dKnop()}>{dms('print', 17)}Rapport maken en overdragen</Link>}
        <Link to={pid ? `/sak/meldkamer?project=${pid}` : '/sak/meldkamer'} style={dKnop()}>{dms('notifications', 17)}Meldkamer</Link>
      </header>
      {fout && <div role="alert" style={{ padding: '8px 14px', background: 'rgba(255,95,87,.12)', borderBottom: `1px solid ${D.rood}`, fontSize: 13 }}>{fout}{o ? ' Wat je ziet kan verouderd zijn.' : ''}</div>}

      <main style={{ padding: 16, display: 'grid', gridTemplateColumns: 'minmax(0,2fr) minmax(300px,1fr)', gap: 16, alignItems: 'start' }}>
        <section aria-label="Lijst" style={dPaneel}>
          <div role="group" aria-label="Welke situaties" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {FILTERS.map(([k, naam, f]) => {
              const n = o?.situaties.filter(f).length;
              const aan = filter === k;
              return (
                <button key={k} type="button" aria-pressed={aan} onClick={() => setFilter(k)} data-filter={k}
                  style={{ ...dKnop(), borderColor: aan ? D.goud : D.rand, color: aan ? D.goud : D.zacht }}>
                  {naam}{n !== undefined && <span style={{ font: "700 13px 'JetBrains Mono',monospace" }}>{n}</span>}
                </button>
              );
            })}
          </div>
          {plekken.length > 0 && (
            <div style={{ fontSize: 13, borderLeft: `3px solid ${D.goud}`, padding: '4px 10px', background: 'rgba(242,179,61,.08)' }}>
              <b>Komt vaker terug:</b> {plekken.map(([p, n]) => `${p} (${n}×)`).join(' · ')}
            </div>
          )}
          {!o ? <div role={fout ? undefined : 'status'} style={{ color: D.grijs, fontSize: 13 }}>{fout ? 'Lijst niet opgehaald.' : pid ? 'Onveilige situaties ophalen…' : ogs ? 'Geen evenement om te tonen.' : 'Laden…'}</div>
          : o.situaties.length === 0 ? <div style={{ color: D.grijs, fontSize: 13 }}>Nog geen onveilige situaties gemeld bij dit evenement.</div>
          : zichtbaar.length === 0 ? <div style={{ color: D.grijs, fontSize: 13 }}>{filter === 'open' ? 'Niets open: alles is opgelost of afgewezen.' : 'Alles is overgedragen aan de organisatie.'}</div>
          : (
            <div role="list" aria-label="Onveilige situaties" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {zichtbaar.map(s => {
                const isOpen = OPEN.includes(s.status);
                const uit = open === s.id;
                return (
                  <div role="listitem" key={s.id} data-situatie={s.nummer}
                    style={{ border: `1px solid ${D.lijn}`, borderLeft: `3px solid ${kleurVan(s)}`, background: '#12161a' }}>
                    <button type="button" aria-expanded={uit} onClick={() => setOpen(uit ? null : s.id)}
                      style={{ width: '100%', display: 'flex', gap: 10, alignItems: 'flex-start', textAlign: 'left', padding: '9px 11px', border: 0,
                        background: 'transparent', cursor: 'pointer', color: D.tekst, fontSize: 14, fontFamily: 'inherit' }}>
                      {dms('warning', 18, { color: isOpen ? D.goud : D.grijs, marginTop: 1 })}
                      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <span style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                          <span style={{ font: "600 13px 'JetBrains Mono',monospace", color: D.goud }}>{s.nummer}</span>
                          <b>{s.locatie || 'Plek onbekend'}</b>
                          <span style={{ color: D.grijs, fontSize: 13 }}>{t(s.tijd)}</span>
                        </span>
                        <span style={{ color: D.zacht, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: uit ? 'normal' : 'nowrap' }}>{s.omschrijving || '–'}</span>
                        {s.dezePlek && s.dezePlek.totaal > 1 && <span style={{ color: D.goud, fontSize: 12 }}>{herhaling(s.dezePlek)}</span>}
                      </span>
                      <span data-status style={{ fontWeight: 700, fontSize: 13, color: kleurVan(s), whiteSpace: 'nowrap' }}>
                        {isOpen ? (s.status === 'Nieuw' ? 'Open, nog niet opgepakt' : 'Open') : s.status}
                      </span>
                    </button>
                    {uit && (
                      <div aria-label={`Details ${s.nummer}`} role="region" style={{ padding: '2px 11px 11px 39px', display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '4px 14px', fontSize: 13 }}>
                        <span style={{ color: D.grijs }}>Wat</span><span>{s.omschrijving || '–'}</span>
                        <span style={{ color: D.grijs }}>Binnengekomen via</span><span>{s.gezienDoor}</span>
                        {!!s.vakerGemeld && <><span style={{ color: D.grijs }}>Vaker gemeld</span><span>Nog {s.vakerGemeld}× door een ander gemeld</span></>}
                        <span style={{ color: D.grijs }}>Status</span><span>{s.status}{s.gedaan ? ` · ${s.gedaan}` : ''}</span>
                        <span style={{ color: D.grijs }}>Organisatie</span>
                        <span>{s.overgedragen.length
                          ? s.overgedragen.map((x, i) => <div key={i}>Overgedragen aan {x.aan} · {t(x.tijd)}</div>)
                          : <span style={{ color: D.goud, fontWeight: 700 }}>Nog niet overgedragen</span>}</span>
                        <span />
                        <span><Link to={`/sak/meldkamer?project=${o.project.id}&filter=alle&m=${s.id}`} style={{ color: D.goud, fontWeight: 600 }}>
                          Openen in de meldkamer (foto's, notities, logboek) →</Link></span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section role="group" aria-label="Onveilige situatie melden"
          style={{ border: `1px dashed ${D.goud}`, padding: 12, display: 'flex', flexDirection: 'column', gap: 8, background: D.paneel, minWidth: 0 }}>
          <span style={{ font: '700 14px Barlow, sans-serif' }}>Onveilige situatie melden</span>
          {!soorten ? <div style={{ fontSize: 13, color: D.grijs }}>{meldFout ?? 'Laden…'}</div>
          : soorten.categorieen.length === 0 ? <div style={{ fontSize: 13, color: D.grijs }}>Deze opdrachtgever heeft geen soort voor onveilige situaties.</div>
          : <>
            <div role="group" aria-label="Soort" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {soorten.categorieen.map(c => {
                const on = m.categorie === c.sleutel;
                return (
                  <button key={c.sleutel} type="button" aria-pressed={on} onClick={() => { setM({ ...m, categorie: c.sleutel }); setMeldFout(null); }}
                    style={{ display: 'flex', alignItems: 'center', gap: 5, border: `1px solid ${on ? D.goud : D.rand}`, background: on ? D.goud : 'transparent', color: on ? D.bg : D.zacht, padding: '5px 9px', cursor: 'pointer', fontSize: 13 }}>
                    {dms(c.icoon, 16)}{c.naam}
                  </button>
                );
              })}
            </div>
            <div role="group" aria-label="Binnengekomen via" style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
              <span style={{ fontSize: 12, color: D.grijs, marginRight: 4 }}>Via:</span>
              {KANALEN.map(([k, n]) => (
                <button key={k} type="button" aria-pressed={m.kanaal === k} onClick={() => setM({ ...m, kanaal: k })}
                  style={{ border: `1px solid ${m.kanaal === k ? D.tekst : D.rand}`, background: m.kanaal === k ? D.tekst : 'transparent', color: m.kanaal === k ? D.bg : D.zacht, padding: '3px 8px', cursor: 'pointer', fontSize: 12 }}>
                  {n}
                </button>
              ))}
            </div>
            <input aria-label="Waar" list="onveilig-plekken" value={m.locatie} maxLength={200} onChange={e => setM({ ...m, locatie: e.target.value })}
              placeholder="Waar is het? Bijv. trap naar de kelder" style={dInvoer} />
            <datalist id="onveilig-plekken">{soorten.plekken.map(p => <option key={p} value={p} />)}</datalist>
            <textarea aria-label="Wat is er onveilig" value={m.tekst} maxLength={2000} rows={3} onChange={e => setM({ ...m, tekst: e.target.value })}
              placeholder="Wat is er onveilig? Bijv. nooduitgang geblokkeerd door kratten, glas op de trap" style={{ ...dInvoer, resize: 'vertical' }} />
            {meldFout && <div role="alert" style={{ fontSize: 13, color: D.rood }}>{meldFout}</div>}
            {gemeld && <div role="status" style={{ fontSize: 13, color: D.groen }}>{gemeld}</div>}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              <button type="button" disabled={bezig} onClick={() => verstuur(false)}
                style={{ border: 0, background: klaar ? D.goud : '#5b646d', color: D.bg, padding: '8px 14px', cursor: 'pointer', font: '700 13px Barlow, sans-serif' }}>
                Melding openen
              </button>
              <button type="button" disabled={bezig} onClick={() => verstuur(true)}
                style={{ border: `1px solid ${klaar ? D.groen : D.rand}`, background: 'transparent', color: klaar ? D.groen : '#5b646d', padding: '7px 12px', cursor: 'pointer', font: '700 13px Barlow, sans-serif' }}>
                Alleen registreren · al afgehandeld
              </button>
            </div>
          </>}
          <div style={{ fontSize: 12, color: D.grijs, lineHeight: 1.4 }}>
            Alles wat als onveilige situatie binnenkomt staat in deze lijst: via de meldpagina, WhatsApp, de meldkamer, of de app van
            beveiligers en personeel. Klik op een situatie om hem in te zien.
          </div>
        </section>
      </main>
    </div>
  );
}

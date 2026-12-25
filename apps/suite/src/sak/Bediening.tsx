// Bediening per evenement (Boaz 25-12-2026): "de aan uit toggle moet vanaf een
// soort controle paneel, waar je makkelijk ai, toestemming en dergelijke aan en
// uit zet. Door dit zo op de pagina te doen wordt alles onoverzichtelijk."
//
// Eén plek voor wat je aan of uit zet; de werkpagina's (meldkamer, Beeld,
// Portoverkeer) zijn alleen nog om te werken. Sleutels, modellen en inleren
// blijven op Systeem: dat is voor de hele omgeving, dit is per evenement.
// Ontwerp: https://claude.ai/artifact/HXMkysN4B3pMdU6Je37Fud (artboard Bediening).
//
// /sak/bediening?project=…&deel=beeld|porto|ai|berichten|meldingen&van=meldkamer|mobiel|beeld|porto
import { KOP } from './stijl';
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiFout, type Opdrachtgever } from './api';
import { useSessie } from '../sessie/sessie';
import { PortoBediening, paneel, invoer, knop } from './PortoBediening';
import { AiVoorstellenAan } from './Systeem';

const GOUD = '#f2b33d', ROOD = '#ff5f57', GRIJS = '#8a949e';
const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;

type Deel = 'beeld' | 'porto' | 'ai' | 'berichten' | 'meldingen';
const DELEN: { id: Deel; naam: string; onder: string; icoon: string }[] = [
  { id: 'beeld', naam: 'Beeld', onder: "Camera's, opslaan, geluid", icoon: 'videocam' },
  { id: 'porto', naam: 'Portolog', onder: 'Opnemen, kastjes', icoon: 'settings_voice' },
  { id: 'ai', naam: 'AI', onder: 'Voorstellen in de meldkamer', icoon: 'auto_awesome' },
  { id: 'berichten', naam: 'Berichten en WhatsApp', onder: 'Nummer, sjablonen, telefoonlijn', icoon: 'chat' },
  { id: 'meldingen', naam: 'Meldingen op deze computer', onder: 'Geluid en pop-ups', icoon: 'notifications' },
];
const TERUG: Record<string, { naam: string; pad: string }> = {
  meldkamer: { naam: 'Meldkamer', pad: '/sak/meldkamer' },
  mobiel: { naam: 'Mobiele meldkamer', pad: '/sak/meldkamer/mobiel' },
  beeld: { naam: 'Beeld', pad: '/sak/beeld' },
  porto: { naam: 'Portoverkeer', pad: '/sak/portoverkeer' },
};

export function Bediening() {
  const [zoek, setZoek] = useSearchParams();
  const sessie = useSessie();
  const rol = sessie.gebruiker?.rollen.sak;
  const meldkamer = rol === 'beheerder' || rol === 'centralist';
  const [ogs, setOgs] = useState<Opdrachtgever[] | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  useEffect(() => {
    document.title = 'SAK · Bediening';
    if (meldkamer) api.projecten().then(setOgs).catch((e: ApiFout) => setFout(e.message));
  }, [meldkamer]);
  const projecten = useMemo(() => ogs?.flatMap(o => o.projecten.map(p => ({ ...p, og: o.naam }))) ?? [], [ogs]);
  const pid = zoek.get('project') ?? projecten[0]?.id ?? null;
  const project = projecten.find(p => p.id === pid) ?? null;
  const deel: Deel = (DELEN.find(d => d.id === zoek.get('deel'))?.id) ?? 'beeld';
  // Terug naar waar je vandaan kwam. Van Beeld (ook vanuit de mobiele meldkamer) kom je met deel=beeld.
  const vanP = zoek.get('van');
  const naarBeeld = vanP === 'beeld' || (deel === 'beeld' && (!vanP || vanP === 'mobiel'));
  const van = naarBeeld ? TERUG.beeld : TERUG[vanP ?? ''] ?? TERUG.meldkamer;
  const terug = (pid ? `${van.pad}?project=${pid}` : van.pad) + (naarBeeld && vanP === 'mobiel' ? `${pid ? '&' : '?'}van=mobiel` : '');
  const zet = (veranderd: Record<string, string>) => {
    const n = new URLSearchParams(zoek);
    for (const [k, v] of Object.entries(veranderd)) n.set(k, v);
    setZoek(n, { replace: true });
  };

  return (
    <div style={{ minHeight: '100vh', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif', display: 'flex', flexDirection: 'column' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', minHeight: 52, padding: '8px 14px', borderBottom: '1px solid #232a31', background: '#0d1013' }}>
        <a href="/" style={{ display: 'flex', alignItems: 'baseline', gap: 8, color: 'inherit', textDecoration: 'none' }}>
          <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: GOUD, letterSpacing: '.06em' }}>SAK</span>
          <span style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: GRIJS }}>Bediening</span>
        </a>
        <select aria-label="Evenement" value={pid ?? ''} onChange={e => zet({ project: e.target.value })} style={{ ...invoer, maxWidth: 300 }}>
          {projecten.map(p => <option key={p.id} value={p.id}>{p.og} · {p.naam}</option>)}
        </select>
        <div style={{ flex: 1 }} />
        <Link data-terug data-terug-naar-beeld={naarBeeld || undefined} to={terug} style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>
          {ms('arrow_back', 17)}Terug naar {van.naam}
        </Link>
      </header>
      {fout && <div role="alert" style={{ padding: '8px 14px', background: 'rgba(255,95,87,.12)', borderBottom: `1px solid ${ROOD}`, fontSize: 13 }}>Evenementen niet te laden: {fout}</div>}

      {!meldkamer ? (
        <main style={{ padding: 24, fontSize: 14 }}>
          <div role="alert" style={{ ...paneel, maxWidth: 560 }}>
            Bediening is voor de meldkamer (beheerder of centralist). <Link to="/" style={{ color: GOUD }}>Naar de startpagina</Link>
          </div>
        </main>
      ) : (
        <main style={{ padding: 'clamp(8px, 2vw, 16px)', display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
          {/* Op een telefoon staat het menu boven het onderdeel; op een computer ernaast. */}
          <nav aria-label="Onderdelen" style={{ flex: '1 1 220px', maxWidth: 280, display: 'flex', flexDirection: 'column', gap: 2 }}>
            {DELEN.map(d => {
              const actief = d.id === deel;
              return (
                <button key={d.id} data-deel={d.id} aria-current={actief ? 'page' : undefined} onClick={() => zet({ deel: d.id })}
                  style={{ display: 'flex', gap: 10, alignItems: 'center', textAlign: 'left', padding: '9px 10px', cursor: 'pointer', fontFamily: 'inherit',
                    border: 0, borderLeft: `3px solid ${actief ? '#e6e9ec' : 'transparent'}`, background: actief ? '#151a1f' : 'transparent', color: '#e6e9ec' }}>
                  {ms(d.icoon, 19, { color: actief ? '#e6e9ec' : GRIJS })}
                  <span style={{ display: 'flex', flexDirection: 'column' }}>
                    <span style={{ fontSize: 14, fontWeight: actief ? 600 : 400 }}>{d.naam}</span>
                    <span style={{ fontSize: 12, color: GRIJS }}>{d.onder}</span>
                  </span>
                </button>
              );
            })}
          </nav>
          <div style={{ flex: '999 1 320px', minWidth: 0, maxWidth: 900, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <h1 style={{ margin: 0, font: '700 20px Barlow, sans-serif' }}>
              {DELEN.find(d => d.id === deel)!.naam}{project && deel !== 'meldingen' ? <span style={{ color: GRIJS, fontWeight: 400 }}> · {project.naam}</span> : null}
            </h1>
            {!pid && deel !== 'meldingen' ? <div style={{ color: GRIJS, fontSize: 13 }}>{ogs ? 'Geen evenement om in te stellen.' : 'Laden…'}</div>
              : deel === 'beeld' ? <BeeldDeel project={pid!} />
              : deel === 'porto' ? <PortoBediening key={pid} project={pid!} />
              : deel === 'ai' ? <AiDeel project={project ?? { id: pid!, naam: '' }} beheerder={rol === 'beheerder'} />
              : deel === 'berichten' ? <BerichtenDeel project={pid!} />
              : <MeldingenDeel />}
          </div>
        </main>
      )}
    </div>
  );
}

function Uitleg({ children }: { children: ReactNode }) {
  return <div style={{ fontSize: 13, color: GRIJS }}>{children}</div>;
}

// Beeld: de schakelaars per camera komen uit de draad Beeld (BeeldBediening).
// Tot die er is, staan ze nog op de pagina Beeld; geen tweede kopie hier.
function BeeldDeel({ project }: { project: string }) {
  return (
    <section aria-label="Beeld" style={paneel}>
      <div style={KOP}>Camera's en bodycams</div>
      <Uitleg>Camera's toevoegen, beeld per evenement aan of uit, opslaan en geluid per bron staan nog op de pagina Beeld. Ze verhuizen hierheen in de volgende versie; dan is Beeld alleen nog om te kijken.</Uitleg>
      <Link to={`/sak/beeld?project=${project}`} style={{ ...knop(), alignSelf: 'flex-start', textDecoration: 'none' }}>Naar Beeld</Link>
    </section>
  );
}

function AiDeel({ project, beheerder }: { project: { id: string; naam: string }; beheerder: boolean }) {
  return (
    <section aria-label="AI" style={paneel}>
      <div style={KOP}>AI-voorstellen voor dit evenement</div>
      {beheerder
        ? <AiVoorstellenAan key={project.id} project={project} opGewijzigd={() => {}} />
        : <Uitleg>Alleen de beheerder zet AI-voorstellen aan of uit. Staan ze aan, dan zie je ze in de meldkamer in goud.</Uitleg>}
      <Uitleg>Het model, de sleutel, de werkinstructie en de voorbeelden staan op <Link to="/sak/systeem" style={{ color: GOUD }}>Systeem › AI-agent</Link>: die gelden voor de hele omgeving.</Uitleg>
    </section>
  );
}

function BerichtenDeel({ project }: { project: string }) {
  return (
    <section aria-label="Berichten en WhatsApp" style={paneel}>
      <div style={KOP}>WhatsApp, sjablonen en de telefoonlijn</div>
      <Uitleg>Het WhatsApp-nummer van dit evenement, de sjablonen bij Meta en de telefoonlijn stel je in bij Beheer › Koppelingen.</Uitleg>
      <Link to={`/sak/beheer?tab=koppelingen&project=${project}`} style={{ ...knop(), alignSelf: 'flex-start', textDecoration: 'none' }}>Naar Beheer › Koppelingen</Link>
    </section>
  );
}

// Per computer, niet per evenement: elk scherm in de meldkamer kiest zelf.
// Dezelfde sleutels als geluid.ts en NieuweBerichten.tsx; de meldkamer leest ze bij het openen.
const GELUID = 'sak-geluid', POPUP = 'sak-bureaubladmelding';
function MeldingenDeel() {
  const [geluid, setGeluid] = useState(() => localStorage.getItem(GELUID) !== 'uit');
  const [popup, setPopup] = useState(() => localStorage.getItem(POPUP) !== 'uit');
  const [toestemming, setToestemming] = useState(() => typeof Notification === 'undefined' ? 'kan-niet' : Notification.permission);
  async function zetPopup(aan: boolean) {
    setPopup(aan); localStorage.setItem(POPUP, aan ? 'aan' : 'uit');
    if (aan && typeof Notification !== 'undefined' && Notification.permission === 'default') setToestemming(await Notification.requestPermission());
  }
  return (
    <section aria-label="Meldingen op deze computer" style={paneel}>
      <div style={KOP}>Alleen voor deze computer</div>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, cursor: 'pointer' }}>
        <input type="checkbox" checked={geluid} onChange={e => { setGeluid(e.target.checked); localStorage.setItem(GELUID, e.target.checked ? 'aan' : 'uit'); }} />
        Geluid bij spoed, EHBO, een nieuwe publieke melding en een nieuw bericht
      </label>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, cursor: 'pointer' }}>
        <input type="checkbox" checked={popup && toestemming === 'granted'} disabled={toestemming === 'denied' || toestemming === 'kan-niet'} onChange={e => zetPopup(e.target.checked)} />
        Pop-up op het bureaublad bij een nieuw bericht
      </label>
      {toestemming === 'denied' && <div role="alert" style={{ fontSize: 13, color: ROOD }}>De browser weigert pop-ups voor SAK. Zet ze aan in de instellingen van de browser (slotje naast het adres).</div>}
      {toestemming === 'kan-niet' && <Uitleg>Deze browser kan geen pop-ups tonen.</Uitleg>}
      {toestemming === 'default' && <Uitleg>Zet je pop-ups aan, dan vraagt de browser eerst of het mag.</Uitleg>}
      <Uitleg>Een ander scherm in de meldkamer kiest dit zelf. Het geldt vanaf de volgende keer dat je de meldkamer opent.</Uitleg>
    </section>
  );
}

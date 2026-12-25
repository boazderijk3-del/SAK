// De startpagina van SAK na het inloggen (Boaz, 24-12-2026): "voor de mensen die
// met SAK gaan werken wil ik dat alles strak loopt en gebrand is en niet alle
// namen door elkaar maar gewoon een duidelijke pagina".
//
// Eén merk (SAK, Security Assistance Kit), één evenementkeuze die meegaat naar
// elk scherm (?project=, zoals de schermen zelf al lezen), en per rol alleen de
// ingangen die iemand mag gebruiken. De programmakeuze komt terug zodra er een
// tweede programma beschikbaar is (suite.ts).
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useSessie } from '../sessie/sessie';
import { api, ApiFout, type Opdrachtgever, type RuimteStand } from '../sak/api';
import { SakSchild } from '../onderdelen/SakSchild';

type Ingang = { naam: string; onder: string; pad: string; icoon: string; evenementNodig?: boolean };
type Groep = { titel: string; ingangen: Ingang[] };

const ROLNAAM: Record<string, string> = { beheerder: 'Beheerder', centralist: 'Centralist', meldkamer: 'Centralist' };

/** Dezelfde grenzen als de server (meldkamer.py sak_rol, porto.py, beeld.py,
 *  ruimte.py): wat hier niet staat, weigert de server ook. Een tegel tonen die
 *  daarna "geen toegang" zegt, is een belofte die je breekt (S4). */
export function ingangen(rol: string, ruimte: RuimteStand | null, superadmin: boolean): Groep[] {
  const meldkamer = superadmin || ['beheerder', 'centralist', 'meldkamer'].includes(rol);
  const beheerder = superadmin || rol === 'beheerder';
  if (!meldkamer) {
    return [{ titel: 'Werken', ingangen: [
      { naam: 'Mijn app', onder: 'Taken, berichten en hulpknoppen', pad: '/sak/mobiel', icoon: 'badge' },
      { naam: 'Handboek', onder: 'Uitleg per rol', pad: '/sak/handboek', icoon: 'menu_book' },
    ] }];
  }
  const groepen: Groep[] = [
    { titel: 'Meldkamer', ingangen: [
      { naam: 'Meldkamer', onder: 'Meldingen, opdrachten en hulpvragen', pad: '/sak/meldkamer', icoon: 'cell_tower' },
      { naam: 'Mobiele meldkamer', onder: 'Voor noodgevallen, op de telefoon', pad: '/sak/meldkamer/mobiel', icoon: 'smartphone' },
      { naam: 'Dashboard', onder: 'Tellers en bezetting van het evenement', pad: '/sak/dashboard', icoon: 'monitoring' },
      { naam: 'Portoverkeer', onder: 'Opnames en uitgeschreven tekst', pad: '/sak/portoverkeer', icoon: 'settings_voice' },
      { naam: 'Beeld', onder: "Camera's en bodycams", pad: '/sak/beeld', icoon: 'videocam' },
    ] },
    { titel: 'Afhandelen', ingangen: [
      { naam: 'Incidenten', onder: 'Dossiers, personen en verslagen', pad: '/sak/incidenten', icoon: 'folder_open' },
      { naam: 'Sancties', onder: 'Deurlijst en ontzeggingen', pad: '/sak/sancties', icoon: 'gavel' },
      { naam: 'Gevonden voorwerpen', onder: 'Registreren en meegeven', pad: '/sak/gevonden', icoon: 'inventory_2' },
      { naam: 'Onveilige situaties', onder: 'Lijst en afvinken', pad: '/sak/onveilig', icoon: 'warning' },
      { naam: 'Rapport', onder: 'Beveiligingsrapport van het evenement', pad: '/sak/rapport', icoon: 'description', evenementNodig: true },
    ] },
    { titel: 'Organiseren', ingangen: [
      { naam: 'Beheer', onder: 'Personeel, aanmelden, groepen, diensten', pad: '/sak/beheer', icoon: 'group' },
      { naam: 'Opdrachten', onder: 'Opdrachtgevers en evenementen', pad: '/sak/opdrachten', icoon: 'add_business' },
      { naam: 'Materiaal', onder: "Porto's, oortjes en hesjes", pad: '/sak/materiaal', icoon: 'settings_input_antenna' },
      { naam: 'Handboek', onder: 'Uitleg per rol', pad: '/sak/handboek', icoon: 'menu_book' },
    ] },
  ];
  const instellingen: Ingang[] = [];
  // Bediening per evenement (Bediening.tsx): beeld, portolog, AI, meldingen. Zelfde grens als porto.py en beeld.py.
  if (superadmin || rol === 'beheerder' || rol === 'centralist') {
    instellingen.push({ naam: 'Bediening', onder: 'Beeld, portolog, AI en meldingen aan of uit', pad: '/sak/bediening', icoon: 'tune' });
  }
  // Systeem en website gelden voor de hele installatie (ruimte.py): alleen de
  // superadmin en de beheerders van de hoofdruimte.
  if (ruimte?.systeem) {
    instellingen.push({ naam: 'Systeem', onder: 'Sleutels van externe diensten en AI', pad: '/sak/systeem', icoon: 'key' });
    instellingen.push({ naam: 'Website', onder: 'Havens en contactberichten', pad: '/sak/website', icoon: 'language' });
  }
  if (ruimte && (ruimte.superadmin || beheerder)) {
    instellingen.push({ naam: ruimte.superadmin ? 'Ruimtes' : 'Ruimte', onder: ruimte.superadmin ? 'Beveiligingsbedrijven en noodtoegang' : ruimte.naam, pad: '/sak/ruimtes', icoon: 'domain' });
  }
  if (instellingen.length) groepen.push({ titel: 'Instellingen', ingangen: instellingen });
  return groepen;
}

function groet(): string {
  const u = new Date().getHours();
  return u < 6 ? 'Goedenacht' : u < 12 ? 'Goedemorgen' : u < 18 ? 'Goedemiddag' : 'Goedenavond';
}

export function SakStart() {
  const { gebruiker } = useSessie();
  const [zoek, zetZoek] = useSearchParams();
  // Drie standen (regel 2): null = laden, een lijst (ook leeg), of stuk.
  const [ogs, setOgs] = useState<Opdrachtgever[] | null>(null);
  const [ruimte, setRuimte] = useState<RuimteStand | null>(null);
  const [fout, setFout] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'SAK Security Assistance Kit';
    api.projectenEnRuimte()
      .then(x => { setOgs(x.opdrachtgevers); setRuimte(x.ruimte); setFout(null); })
      .catch((e: ApiFout) => setFout(e.message));
  }, []);

  const rol = (gebruiker?.rollen.sak ?? '').toLowerCase();
  const superadmin = !!gebruiker?.superadmin;
  const projecten = (ogs ?? []).flatMap(o => o.projecten.map(p => ({ ...p, og: o.naam })));
  const gevraagd = zoek.get('project');
  const pid = gevraagd && projecten.some(p => p.id === gevraagd) ? gevraagd : null;
  const vraag = pid ? '?project=' + pid : '';
  const groepen = ingangen(rol, ruimte, superadmin);
  const voornaam = (gebruiker?.naam ?? '').split(/\s+/)[0];
  const rolnaam = superadmin ? 'Superadmin' : ROLNAAM[rol] ?? rol;

  return (
    <main className="start">
      <section className="start-held">
        <div className="start-merk">
          <SakSchild h={64} />
          <div className="start-merk-tekst">
            <b>SAK</b>
            <span>Security Assistance Kit</span>
          </div>
        </div>
        <label className="start-evenement">
          <span className="eyebrow">EVENEMENT</span>
          {fout ? (
            <span className="start-stuk" role="alert">
              Evenementen konden niet worden geladen ({fout}). Dit is geen lege lijst; de ingangen werken wel.
            </span>
          ) : ogs === null ? (
            <select className="keuzelijst" disabled><option>Evenementen laden…</option></select>
          ) : projecten.length === 0 ? (
            <span className="start-leeg">Nog geen actief evenement. Zet er een klaar in Opdrachten.</span>
          ) : (
            <select className="keuzelijst" value={pid ?? ''}
                    onChange={e => zetZoek(e.target.value ? { project: e.target.value } : {}, { replace: true })}>
              <option value="">Alle evenementen</option>
              {(ogs ?? []).filter(o => o.projecten.length).map(o => (
                <optgroup key={o.id} label={o.naam}>
                  {o.projecten.map(p => <option key={p.id} value={p.id}>{p.naam}</option>)}
                </optgroup>
              ))}
            </select>
          )}
        </label>
      </section>

      <div className="start-groet">
        <h1>{groet()}{voornaam ? `, ${voornaam}` : ''}</h1>
        <p>
          {rolnaam && <span className="start-rol">{rolnaam}</span>}
          {ruimte && !ruimte.hoofd && <span className="start-ruimte">{ruimte.naam}</span>}
          {pid ? 'Wat je opent, opent op het gekozen evenement.' : 'Kies een evenement, dan opent alles daarop.'}
        </p>
      </div>

      {groepen.map(g => (
        <section key={g.titel} className="start-groep" aria-label={g.titel}>
          <h2>{g.titel}</h2>
          <div className="start-tegels">
            {g.ingangen.map(i => i.evenementNodig && !pid ? (
              <div key={i.pad} className="start-tegel start-tegel-uit" aria-disabled="true">
                <span className="start-icoon" aria-hidden="true">{i.icoon}</span>
                <b>{i.naam}</b>
                <span className="start-onder">Kies eerst een evenement</span>
              </div>
            ) : (
              <a key={i.pad} className="start-tegel" href={i.pad + vraag}>
                <span className="start-icoon" aria-hidden="true">{i.icoon}</span>
                <b>{i.naam}</b>
                <span className="start-onder">{i.onder}</span>
              </a>
            ))}
          </div>
        </section>
      ))}

      <p className="voetregel">Je ziet alleen wat je als {rolnaam.toLowerCase() || 'gebruiker'} mag gebruiken.</p>
    </main>
  );
}

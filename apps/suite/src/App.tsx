import { useEffect } from 'react';
import { Routes, Route, Navigate, useLocation, Outlet } from 'react-router-dom';
import { Kop } from './onderdelen/Kop';
import { Inloggen } from './schermen/Inloggen';
import { Tweestaps } from './schermen/Tweestaps';
import { WachtwoordVergeten } from './schermen/WachtwoordVergeten';
import { Programmakeuze } from './schermen/Programmakeuze';
import { Account } from './schermen/Account';
import { useSessie } from './sessie/sessie';
import { Meldkamer } from './sak/Meldkamer';
import { MeldkamerMobiel } from './sak/MeldkamerMobiel';
import { Mobiel } from './sak/Mobiel';
import { Dashboard } from './sak/Dashboard';
import { Beheer } from './sak/Beheer';
import { Materiaal } from './sak/Materiaal';
import { Inchecken } from './sak/Inchecken';
import { Rapport } from './sak/Rapport';
import { Incidenten } from './sak/Incidenten';
import { IncidentRapport } from './sak/IncidentRapport';
import { Gevonden } from './sak/Gevonden';
import { Portoverkeer } from './sak/Portoverkeer';
import { Bediening } from './sak/Bediening';
import { Beeld } from './sak/Beeld';
import { BeeldZenden, CameraLink, CameraQr } from './sak/BeeldZenden';
import { Sancties } from './sak/Sancties';
import { Opdrachten } from './sak/Opdrachten';
import { Klant } from './sak/Klant';
import { KlantRapport } from './sak/KlantRapport';
import { Onveilig } from './sak/Onveilig';
import { Website } from './sak/Website';
import { Systeem } from './sak/Systeem';
import { Ruimtes, NoodtoegangBalk } from './sak/Ruimtes';
import { SchermNoodbalk } from './sak/Noodbalk';
import { Voorpagina } from './schermen/Voorpagina';
import { ArtikelPagina } from './voorpagina/Artikelen';
import { Handboek, Spiekbriefje } from './handboek/Handboek';

/** S1. Niet ingelogd en je opent een willekeurige URL: dan kom je op Inloggen,
 *  en na het inloggen terug op DIE url. De bestemming gaat mee in de
 *  navigatiestaat; hem in de URL zetten zou hem in serverlogs laten belanden. */
function Beveiligd() {
  const { gebruiker, bezig } = useSessie();
  const plek = useLocation();
  // "Nog aan het laden" is iets anders dan "niet ingelogd". Die twee door
  // elkaar halen stuurt iemand met een geldige sessie naar het inlogscherm.
  if (bezig) return null;
  if (!gebruiker) return <Navigate to="/inloggen" replace state={{ van: plek.pathname + plek.search }} />;
  return <><NoodtoegangBalk /><SchermNoodbalk /><Outlet /></>;
}

/** De suite-schermen delen de kop; de meldkamer heeft een eigen kop (spec). */
function SuiteSchil() {
  return <div className="schil"><Kop /><Outlet /></div>;
}

/** "/" (Boaz, 15-12-2026): niet ingelogd → de voorpagina van SAK, met de weg
 *  naar Inloggen en Inchecken; ingelogd → de programmakeuze, zoals altijd.
 *  Andere beveiligde URL's sturen nog steeds naar Inloggen (S1). */
function Begin() {
  const { gebruiker, bezig } = useSessie();
  if (bezig) return null;
  if (!gebruiker) return <Voorpagina />;
  return <div className="schil"><Kop /><Programmakeuze /></div>;
}

function AuthSchil() {
  return <main className="auth"><Outlet /></main>;
}

export function App() {
  // De vorm van stijl/sak-modern.css geldt alleen voor de SAK-schermen; Suite Start
  // houdt zijn eigen (bindende) spec.
  const { pathname } = useLocation();
  useEffect(() => { document.documentElement.classList.toggle('sak-app', pathname.startsWith('/sak/')); }, [pathname]);
  return (
    <Routes>
      <Route element={<SuiteSchil />}>
        <Route element={<AuthSchil />}>
          <Route path="/inloggen" element={<Inloggen />} />
          <Route path="/inloggen/code" element={<Tweestaps />} />
          <Route path="/wachtwoord-vergeten" element={<WachtwoordVergeten />} />
        </Route>
        <Route element={<Beveiligd />}>
          <Route path="/account" element={<Account />} />
        </Route>
      </Route>
      <Route element={<Beveiligd />}>
        <Route path="/sak/meldkamer" element={<Meldkamer />} />
        <Route path="/sak/meldkamer/mobiel" element={<MeldkamerMobiel />} />
        <Route path="/sak/mobiel" element={<Mobiel />} />
        <Route path="/sak/dashboard" element={<Dashboard />} />
        <Route path="/sak/rapport" element={<Rapport />} />
        <Route path="/sak/incidenten" element={<Incidenten />} />
        <Route path="/sak/incidenten/rapport" element={<IncidentRapport />} />
        <Route path="/sak/gevonden" element={<Gevonden />} />
        <Route path="/sak/portoverkeer" element={<Portoverkeer />} />
        <Route path="/sak/bediening" element={<Bediening />} />
        <Route path="/sak/beeld" element={<Beeld />} />
        <Route path="/sak/sancties" element={<Sancties />} />
        <Route path="/sak/opdrachten" element={<Opdrachten />} />
        <Route path="/sak/beheer" element={<Beheer />} />
        <Route path="/sak/materiaal" element={<Materiaal />} />
        <Route path="/sak/klantrapport" element={<KlantRapport />} />
        <Route path="/sak/onveilig" element={<Onveilig />} />
        <Route path="/sak/website" element={<Website />} />
        <Route path="/sak/systeem" element={<Systeem />} />
        <Route path="/sak/ruimtes" element={<Ruimtes />} />
        <Route path="/sak/handboek" element={<Handboek />} />
        <Route path="/sak/handboek/spiekbriefje" element={<Spiekbriefje />} />
        <Route path="/klant" element={<Klant />} />
        <Route path="/klant/rapport" element={<KlantRapport />} />
      </Route>
      <Route path="/" element={<Begin />} />
      {/* Telefoon als camera: de zendsleutel in de link is de toestemming (beeld.py). */}
      <Route path="/sak/beeld/zenden" element={<BeeldZenden />} />
      {/* Cameralink via WhatsApp: per persoon, tijdelijk (beeld.py, uitnodigen). */}
      <Route path="/sak/beeld/c/:sleutel" element={<CameraLink />} />
      {/* QR-code van een evenement: naam invullen en zenden (beeld.py, qr_openen). */}
      <Route path="/sak/beeld/q/:code" element={<CameraQr />} />
      {/* Openbaar: hier maakt iemand juist zijn account aan. */}
      {/* Artikelen van de voorpagina: openbaar, ook zonder sessie. */}
      <Route path="/artikelen/:slug" element={<ArtikelPagina />} />
      <Route path="/inchecken" element={<Inchecken />} />
      <Route path="/inchecken/:code" element={<Inchecken />} />
      {/* Een onbekende URL is geen reden voor een leeg scherm. */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

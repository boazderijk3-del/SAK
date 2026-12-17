// Voorpagina van securityassistancekit.nl (Boaz, 17-12-2026): een verkoopsite
// voor organisatoren, beveiligers, horeca en gemeenten. Alleen voor wie NIET
// is ingelogd; ingelogd is "/" de programmakeuze. Inloggen en inchecken lopen
// via dezelfde keuze als voorheen (voorpagina/Schil.tsx).
//
// Alle demo's draaien in de browser met vaste demodata: geen API, geen
// websocket, geen database. Alleen het formulier onderaan verstuurt iets,
// naar het bestaande /api/contact.
//
// "SAK Security Assistance Kit" staat letterlijk in beeld: Meta legt die naam
// naast de WhatsApp-weergavenaam.
import { useEffect, useState } from 'react';
import { Schil } from '../voorpagina/Schil';
import { Sandbox } from '../voorpagina/Sandbox';
import { Tour } from '../voorpagina/Tour';
import { Rapport } from '../voorpagina/Rapport';
import { Pakketten, Praktijk, type PakketId } from '../voorpagina/Pakketten';
import { ArtikelKaarten } from '../voorpagina/Artikelen';
import { Contact } from '../voorpagina/Contact';
import { I, naar } from '../voorpagina/gedeeld';

const STAPPEN: [string, string][] = [
  ['Melding binnen', 'Via WhatsApp, de meldpagina (QR), de telefoonlijn van het evenement, de live porto-log of een fysieke noodknop.'],
  ['AI-triage & uitgezet', 'De AI zet voorstelmeldingen klaar; de centralist in de meldkamer op locatie kijkt mee via bodycam of drone en stuurt teams aan.'],
  ['Ter plaatse', 'De beveiliger bevestigt met één tik in de app en stuurt bevindingen of foto’s terug.'],
  ['Afgerond & gehasht', 'Vastgelegd met tijdstempel en digitale hash, en direct verwerkt in het eindrapport.'],
];

export function Voorpagina() {
  const [pakket, zetPakket] = useState<PakketId | ''>('');
  const [voorbeeld, zetVoorbeeld] = useState(false);

  useEffect(() => {
    document.title = 'SAK Security Assistance Kit';
    // Binnenkomen op /#pakketten (bijvoorbeeld vanaf een artikel): de sectie
    // bestaat pas na de eerste render, dus de browser kon er niet heen.
    const id = window.location.hash.slice(1);
    if (id) requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
  }, []);

  const kies = (p: PakketId) => { zetPakket(p); naar('contact'); };
  const vraagVoorbeeld = () => { zetVoorbeeld(true); naar('contact'); };

  return (
    <Schil opVoorpagina>
      <section className="vp-held">
        <div className="vp-breed vp-held-binnen">
          <div className="vp-held-tekst">
            <p className="vp-eyebrow">SAK · Security Assistance Kit</p>
            <h1>Van reactief blussen naar proactief sturen.</h1>
            <p className="vp-lead">
              De meldkamer, app en operatie voor beveiliging op evenementen. Bundel bezoekersmeldingen,
              AI portofoon-transcriptie, live bodycams en toegangscontrole op één scherm. Werk met je eigen
              team en eigen apparatuur, of laat ons de volledige veiligheidsketen regelen.
            </p>
            <div className="vp-rij">
              <a className="vp-knop vp-knop-oranje" href="#contact" onClick={e => { e.preventDefault(); naar('contact'); }}>Plan een live demo</a>
              <a className="vp-knop vp-knop-rustig" href="#pakketten" onClick={e => { e.preventDefault(); naar('pakketten'); }}>Bekijk de 4 pakketten</a>
            </div>
            <ul className="vp-drempels">
              <li><I n="handshake" s={20} />Je vaste beveiligingspartner blijft: instappen kan met alleen de software</li>
              <li><I n="local_shipping" s={20} />De meldkamer zit op locatie: in de commandowagen of een post op of naast het terrein, dicht bij wat er gebeurt</li>
              <li><I n="smartphone" s={20} />Onze apparatuur is niet verplicht: SAK draait op eigen telefoons en laptops</li>
            </ul>
          </div>
          <Sandbox />
        </div>
      </section>

      <section className="vp-zacht" aria-labelledby="vp-stappen-kop">
        <div className="vp-breed vp-blok">
          <h2 id="vp-stappen-kop">Zo loopt een melding</h2>
          <ol className="vp-stappen">
            {STAPPEN.map(([kop, tekst], i) => <li key={kop}><span>{i + 1}</span><strong>{kop}</strong>{tekst}</li>)}
          </ol>
        </div>
      </section>

      <section id="systeem" className="vp-anker" aria-labelledby="vp-systeem-kop">
        <div className="vp-breed vp-blok">
          <p className="vp-eyebrow">Het Systeem</p>
          <h2 id="vp-systeem-kop">Vijf onderdelen, één meldkamer</h2>
          <p className="vp-intro">Klik door de onderdelen. Elke demo werkt, met voorbeeldgegevens.</p>
          <Tour />
        </div>
      </section>

      <section className="vp-zacht vp-anker" id="rapport">
        <Rapport vraagVoorbeeld={vraagVoorbeeld} />
      </section>

      <section aria-label="Gebouwd voor de praktijk">
        <Praktijk />
      </section>

      <section id="pakketten" className="vp-zacht vp-anker">
        <Pakketten kies={kies} />
      </section>

      <section id="artikelen" className="vp-anker">
        <ArtikelKaarten />
      </section>

      <section id="contact" className="vp-contact vp-anker" aria-labelledby="vp-contact-kop">
        <div className="vp-breed vp-blok vp-contact-binnen">
          <div className="vp-contact-tekst">
            <p className="vp-pilot">Pilot februari 2027 · we zoeken lanceringspartners</p>
            <h2 id="vp-contact-kop">Klaar om je volgende evenement strakker te draaien?</h2>
            <p>Plan een live demo van 15 minuten of vraag een voorstel op maat aan — van losse softwarelicentie op eigen apparatuur tot volledige productie.</p>
            <ul className="vp-contact-punten">
              <li><I n="schedule" s={20} />Een demo duurt 15 minuten, online of op locatie</li>
              <li><I n="handshake" s={20} />Je vaste beveiligingspartner kan blijven</li>
              <li><I n="local_shipping" s={20} />Aansturing vanuit de meldkamer op locatie, niet van ver weg</li>
              <li><I n="smartphone" s={20} />Werkt op eigen apparatuur; onze apparatuur is optioneel</li>
              <li><I n="dns" s={20} />Gegevens op servers in de EU (Frankfurt)</li>
            </ul>
          </div>
          <Contact pakket={pakket} zetPakket={zetPakket} voorbeeld={voorbeeld} zetVoorbeeld={zetVoorbeeld} />
        </div>
      </section>
    </Schil>
  );
}

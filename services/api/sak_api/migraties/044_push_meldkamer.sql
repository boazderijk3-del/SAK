-- Pushmeldingen voor de mobiele meldkamer (Boaz, 17-12-2026): "De mobiele
-- meldkamer moet ook whatsapp gesprekken binnen krijgen en pushmeldingen met
-- geluid kunnen sturen en kunnen communiceren."
--
-- Een centralist (of wie vanuit het veld de meldkamer is) zet op zijn telefoon
-- meldingen aan VOOR ÉÉN EVENEMENT. Dan komen een nieuwe melding van buiten,
-- een hulpknop, een onveilige situatie, een bericht van het personeel aan de
-- meldkamer en een nieuw bericht in een gesprek (WhatsApp, meldpagina) als
-- pushmelding binnen, ook met het scherm uit.
--
-- Eigen tabel naast sak.push_abonnement: dat zijn de telefoons van personeel
-- (opdrachten); hetzelfde toestel kan beide zijn. Alleen een nieuwe tabel.

create table sak.push_meldkamer (
  endpoint     text not null check (length(endpoint) <= 1000),
  project_id   uuid not null references ssot.project(id),
  gebruiker_id uuid not null references auth.gebruiker(id),
  p256dh       text not null check (length(p256dh) <= 200),
  auth         text not null check (length(auth) <= 100),
  gemaakt      timestamptz not null default now(),
  laatst_ok    timestamptz,
  laatste_fout text,
  primary key (endpoint, project_id)
);
create index push_meldkamer_project on sak.push_meldkamer (project_id);

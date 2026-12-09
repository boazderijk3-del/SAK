-- Pushmeldingen op de telefoon (pilot, 09-12-2026). Een opdracht moet een
-- beveiliger bereiken als de telefoon in zijn zak zit en het scherm uit is.
-- Eén rij per toestel-abonnement (het endpoint van Google, Apple of Mozilla).
-- Inloggen als iemand anders op hetzelfde toestel verhangt het abonnement.
create table sak.push_abonnement (
  endpoint     text primary key check (length(endpoint) <= 1000),
  gebruiker_id uuid not null references auth.gebruiker(id),
  p256dh       text not null check (length(p256dh) <= 200),
  auth         text not null check (length(auth) <= 100),
  gemaakt      timestamptz not null default now(),
  laatst_ok    timestamptz,
  laatste_fout text
);
create index push_abonnement_gebruiker on sak.push_abonnement (gebruiker_id);

-- Sleutels die de server zelf maakt als ze niet in de omgeving staan (VAPID).
create table sak.serversleutel (
  sleutel text primary key,
  waarde  text not null
);

-- Eigen objectgroepen in Materiaal (Boaz, 08-12-2026): naast portofoon,
-- oortje, hesje en overig kan de beheerder zelf groepen toevoegen
-- (bijvoorbeeld zaklamp, bodycam, sleutelbos). Een groep verdwijnt niet:
-- er kan materiaal en historie aan hangen.
create table sak.materiaal_soort (
  naam      text primary key check (length(naam) between 1 and 40),
  volgorde  int not null,
  gemaakt   timestamptz not null default now(),
  door      uuid references auth.gebruiker(id)
);
insert into sak.materiaal_soort (naam, volgorde) values
  ('Portofoon', 1), ('Oortje', 2), ('Hesje', 3), ('Overig', 1000);
alter table sak.materiaal drop constraint materiaal_soort_check;
alter table sak.materiaal add constraint materiaal_soort_fk foreign key (soort) references sak.materiaal_soort(naam);

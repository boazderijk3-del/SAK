-- Een voorbeeld-meldpagina op /voorbeeld/demo, zodat er iets te proberen is
-- voordat de huisstijl van de pilotklant binnen is. Kleuren en plekken uit de
-- referentie (09-publieke-meldpagina.md, Club HiFi), maar onder een neutrale
-- naam en zonder logo: dit is geen pagina van een echte club.
-- Uitzetten: update ssot.project set status = 'Gearchiveerd' where slug = 'demo';
insert into ssot.opdrachtgever (id, slug, naam, soort)
values ('00000000-0000-7000-8000-000000000001', 'voorbeeld', 'Voorbeeldclub', 'Voorbeeld');

insert into ssot.project (id, opdrachtgever_id, slug, naam, type)
values ('00000000-0000-7000-8000-000000000002', '00000000-0000-7000-8000-000000000001', 'demo', 'Demo-avond', 'Deurbeleid');

insert into sak.thema (opdrachtgever_id, waarden) values ('00000000-0000-7000-8000-000000000001', '{
  "naam": "Voorbeeld",
  "font": "Ubuntu",
  "kleur": {"primair": "#2c5aa0", "inkt": "#1d2b4a", "tekst2": "#3a4866", "hulp": "#56637d",
            "vlak": "#eef3f9", "rand": "#d5deea", "uit": "#a3aec0"},
  "verloop": "160deg,rgba(127,211,214,.72) 0%,rgba(61,111,182,.7) 50%,rgba(106,84,170,.62) 100%",
  "kopKleur": "#3d6fb6",
  "toon": "informeel",
  "toon112": false,
  "plekken": ["Dansvloer", "Bar voor", "Bar achter", "Toiletten", "Garderobe", "Rij buiten"],
  "kaartMidden": {"lat": 52.1578, "lng": 4.4862},
  "bewaartermijn": "3 maanden"
}'::jsonb);

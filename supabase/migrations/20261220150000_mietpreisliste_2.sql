-- Mietpreisliste 2 (2026-12-20): CDJ-3000 80 EUR, FX bundle names, new AKG K872 and Stairville LED bar.
insert into public.equipment_inventory(code,name) values ('k872','AKG K872'),('ledbar','Stairville SonicPulse LED Bar 10') on conflict do nothing;
insert into public.equipment_offers values
('cdj3000','Pioneer CDJ-3000',8000,'{"cdj3000":1}'),
('club_plus','Club-Setup FX',24500,'{"cdj3000":2,"v10":1,"rmx":1}'),
('event_plus','Full Event Setup FX',42000,'{"cdj3000":2,"v10":1,"bose":2,"rmx":1}'),
('compact_hd','Kompakt-Setup / HD 25',7000,'{"rx2":1,"hd25":1}'),
('compact_dt','Kompakt-Setup / DT 770',7500,'{"rx2":1,"dt770":1}'),
('k872','AKG K872',3500,'{"k872":1}'),
('ledbar','Stairville SonicPulse LED Bar 10',3000,'{"ledbar":1}')
on conflict(code) do update set price_cents=excluded.price_cents,components=excluded.components,name=excluded.name;

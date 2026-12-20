-- Stock counts inferred from Mietpreisliste 2 bundles (2× CDJ-3000, 2× Bose); confirm with Warren.
update public.equipment_inventory set quantity=v.q,updated_at=now() from (values
 ('cdj3000',2),('bose',2),('v10',1),('rmx',1),('rx2',1),('cdj2000',1),('dt770',1),('hd25',1),('k872',1),('ledbar',1)) v(code,q)
where equipment_inventory.code=v.code and equipment_inventory.quantity is null;

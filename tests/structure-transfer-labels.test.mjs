import assert from 'node:assert/strict';
import test from 'node:test';
import {structuralNameOptions} from '../apps/web/src/domains/structure-transfer-labels.ts';

test('homonymous destination paths expose short IDs, expanding prefix collisions to full ID',()=>{
  const uuid=(base,suffix)=>base+'-0000-0000-0000-'+suffix;
  const rows=[
    {label:'Même module → Lentilles',id:uuid('12345678','000000000001')},
    {label:'Même module → Lentilles',id:uuid('12345678','000000000002')},
    {label:'Même module → Lentilles',id:uuid('01010101','000000000003')},
    {label:'Autre module → Lentilles',id:uuid('01010101','000000000004')},
  ];
  const options=structuralNameOptions(rows);
  assert.deepEqual(options.map(row=>row.id),rows.map(row=>row.id));
  assert.deepEqual(options.map(row=>row.label),[
    rows[0].label+' · Réf. '+rows[0].id,rows[1].label+' · Réf. '+rows[1].id,
    rows[2].label+' · Réf. 01010101',rows[3].label,
  ]);
});

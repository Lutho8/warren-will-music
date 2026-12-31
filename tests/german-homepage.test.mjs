import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {execFileSync} from 'node:child_process';
test('German homepage matches the current English homepage',()=>{
 const f=new URL('../de.html',import.meta.url),before=fs.readFileSync(f,'utf8');
 execFileSync('python3',[new URL('../scripts/build-german-homepage.py',import.meta.url).pathname]);
 const after=fs.readFileSync(f,'utf8');fs.writeFileSync(f,before);
 assert.equal(before,after,'Run scripts/build-german-homepage.py');
 const values=h=>[...h.slice(h.indexOf('id="bkType"'),h.indexOf('</select>')).matchAll(/<option(?: value="([^"]*)")?[^>]*>([^<]*)/g)].map(m=>m[1]??m[2]);
 assert.deepEqual(values(after),values(fs.readFileSync(new URL('../index.html',import.meta.url),'utf8')));
});

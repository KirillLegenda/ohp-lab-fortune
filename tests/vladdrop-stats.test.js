import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import worker from '../src/index.js';
import { openLocalDatabase } from '../scripts/local-db.js';
const origin = 'https://ohp.example';
function setup(t) {
 const db = openLocalDatabase(); t.after(()=>db.close());
 const call = (method='GET',body,extra={}) => worker.fetch(new Request(origin+'/api/vladdrop/spins', {method,headers:{origin,'content-type':'application/json',...extra},...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB:db});
 return {db,call};
}
test('общие крутки: общая база, независимые открытия и повтор UUID не удваивают итог',async t=>{
 const {db,call}=setup(t);
 assert.equal((await (await call()).json()).total,0);
 const id=randomUUID();
 const responses=await Promise.all(Array.from({length:12},()=>call('POST',{id,caseId:'first-lab'})));
 assert.ok(responses.every(r=>r.status===200));
 assert.equal((await (await call()).json()).total,1);
 await Promise.all(Array.from({length:20},()=>call('POST',{id:randomUUID(),caseId:'last-retake'})));
 const stats=await (await call()).json();assert.equal(stats.total,21);assert.ok(Number.isFinite(Date.parse(stats.startedAt)));
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM vladdrop_spins').first()).n,21);
 const repeat=await call('POST',{id:id.toUpperCase(),caseId:'first-lab'});assert.equal((await repeat.json()).total,21);
});
test('общие крутки: Origin, методы, формат и кейсы проверяются, GET ничего не увеличивает',async t=>{
 const {call}=setup(t);
 assert.equal((await call('POST',{id:randomUUID(),caseId:'first-lab'},{origin:'https://other.example'})).status,403);
 for(const body of [null,{}, {id:'bad',caseId:'first-lab'},{id:[randomUUID()],caseId:'first-lab'},{id:randomUUID(),caseId:'unknown'},{id:randomUUID(),caseId:'__proto__'}])assert.equal((await call('POST',body)).status,400);
 assert.equal((await call('DELETE')).status,405);
 assert.equal((await call('POST',{id:randomUUID(),caseId:'first-lab'},{'content-type':'text/plain'})).status,415);
 assert.equal((await (await call()).json()).total,0);
 assert.equal((await (await call()).json()).total,0);
 assert.equal((await worker.fetch(new Request(origin+'/api/vladdrop/spins'),{})).status,503);
});
test('миграция счётчика повторяема и не меняет существующие пользовательские таблицы',async t=>{
 const {db,call}=setup(t);
 const {readFileSync}=await import('node:fs');
 const sql=readFileSync(new URL('../migrations/0005_vladdrop_spins.sql',import.meta.url),'utf8');
 await call('POST',{id:randomUUID(),caseId:'first-lab'});
 // Apply the complete migration twice using SQLite to verify its trigger is not duplicated.
 const {DatabaseSync}=await import('node:sqlite');
 const sqlite=new DatabaseSync(':memory:');t.after(()=>sqlite.close());
 sqlite.exec(sql);sqlite.prepare('INSERT INTO vladdrop_spins (id,case_id) VALUES (?,?)').run(randomUUID(),'first-lab');sqlite.exec(sql);
 assert.equal(sqlite.prepare('SELECT total FROM vladdrop_stats').get().total,1);
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM users').first()).n,0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import worker from '../src/index.js';
import {hashToken} from '../src/auth.js';
import {openLocalDatabase} from '../scripts/local-db.js';
import {playerProfile,activeStreak} from '../src/vladdrop-community.js';
import {runDropReminders,handleReminderUpdate} from '../src/vladdrop-reminders.js';
const origin='https://ohp.example';
async function setup(t){
 const db=openLocalDatabase();t.after(()=>db.close());
 const tokens={};
 for(const id of ['101','102','103']){
  await db.prepare('INSERT INTO users(telegram_id,telegram_username,first_name,last_name,birth_date,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').bind(id,'user'+id,'Имя','Фамилия','2000-01-01',1,1).run();
  tokens[id]=id.padEnd(48,'a');await db.prepare('INSERT INTO sessions(token_hash,telegram_id,created_at,expires_at) VALUES(?,?,?,?)').bind(await hashToken(tokens[id]),id,1,Math.floor(Date.now()/1000)+10000).run();
 }
 const env={DB:db,TELEGRAM_BOT_TOKEN:'test',VLADDROP_REMINDERS_ENABLED:'true'};
 const call=(path,body,id='101',extra={})=>worker.fetch(new Request(origin+'/api/vladdrop/'+path,{method:body===undefined?'GET':'POST',headers:{origin,'content-type':'application/json',cookie:id?'__Host-ohp_session='+tokens[id]:'',...extra},...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
 return {db,env,call};
}
test('аккаунтные крутки: серверный мем, один ID = одна крутка/карта/глобальный инкремент, чужой повтор запрещён',async t=>{
 const f=await setup(t),id=randomUUID();
 const responses=await Promise.all(Array.from({length:10},()=>f.call('open',{id,caseId:'first-lab'})));
 const data=await Promise.all(responses.map(r=>r.json()));assert.ok(data.every(d=>d.meme?.id===data[0].meme.id));
 const profile=await playerProfile(f.db,'101');assert.equal(profile.spins,1);assert.equal(profile.uniqueCards,1);assert.equal(profile.totalCards,1);assert.equal(profile.streak,1);assert.ok(profile.spunToday);
 assert.equal((await f.db.prepare('SELECT total FROM vladdrop_stats').first()).total,1);
 assert.equal((await f.call('open',{id,caseId:'first-lab'},'102')).status,409);
 assert.equal((await f.call('open',{id:randomUUID(),caseId:'first-lab'},null)).status,401);
 assert.equal((await f.call('open',{id:randomUUID(),caseId:'first-lab'},'101',{origin:'https://other.example'})).status,403);
 assert.equal((await f.call('open',{id:randomUUID(),caseId:'bad'})).status,400);
});
test('огонёк: один московский день, последовательные дни, пропуск и истечение серии',async t=>{
 const f=await setup(t);
 async function spin(day){await f.db.prepare('INSERT INTO vladdrop_spins(id,case_id,telegram_id,meme_id,day) VALUES(?,?,?,?,?)').bind(randomUUID(),'first-lab','101','saint-plusser',day).run();}
 await spin('2026-11-25');await spin('2026-11-25');assert.equal((await playerProfile(f.db,'101',new Date('2026-11-25T18:00Z'))).streak,1);
 await spin('2026-11-26');assert.equal((await playerProfile(f.db,'101',new Date('2026-11-26T18:00Z'))).streak,2);
 assert.equal((await playerProfile(f.db,'101',new Date('2026-11-27T18:00Z'))).streak,2);
 assert.equal((await playerProfile(f.db,'101',new Date('2026-11-28T18:00Z'))).streak,0);
 await spin('2026-11-29');assert.equal((await playerProfile(f.db,'101',new Date('2026-11-29T18:00Z'))).streak,1);
 assert.equal(activeStreak({last_day:'2026-11-26',streak:2},'2026-11-27'),2);
 // UTC 21:30 is already the next day in Moscow.
 assert.equal((await playerProfile(f.db,'101',new Date('2026-11-29T21:30Z'))).spunToday,false);
});
test('два рейтинга считают уникальные карты отдельно от копий и не раскрывают приватные поля',async t=>{
 const f=await setup(t);
 for(const [user,meme]of [['101','saint-plusser'],['101','saint-plusser'],['101','saint-plusser'],['102','saint-plusser'],['102','sleep-mode']])await f.db.prepare('INSERT INTO vladdrop_spins(id,case_id,telegram_id,meme_id,day) VALUES(?,?,?,?,?)').bind(randomUUID(),'first-lab',user,meme,'2026-11-26').run();
 const data=await (await f.call('community',undefined,null)).json();assert.equal(data.me,null);assert.equal(data.leaderboards.spins[0].username,'user101');assert.equal(data.leaderboards.cards[0].username,'user102');assert.equal(data.leaderboards.cards[0].cards,2);
 assert.deepEqual(Object.keys(data.leaderboards.spins[0]).sort(),['cards','spins','username']);
});
test('напоминания: только не крутившим сегодня, один раз в день, opt-out и 403 отключают отправку',async t=>{
 const f=await setup(t),now=new Date('2026-11-26T17:00Z'),calls=[];
 await f.db.prepare('INSERT INTO vladdrop_spins(id,case_id,telegram_id,meme_id,day) VALUES(?,?,?,?,?)').bind(randomUUID(),'first-lab','101','sleep-mode','2026-11-26').run();
 await f.call('reminders',{enabled:false},'102');
 const fetcher=async(url,options)=>{calls.push(JSON.parse(options.body));return Response.json({ok:true});};
 const first=await Promise.all([runDropReminders(f.env,{now,fetcher}),runDropReminders(f.env,{now,fetcher})]);assert.equal(first.reduce((sum,r)=>sum+r.sent,0),1);assert.equal(calls[0].chat_id,103);assert.ok(calls[0].text.includes('/stop'));
 await runDropReminders(f.env,{now,fetcher});assert.equal(calls.length,1);
 const next=new Date('2026-11-27T17:00Z');
 const blocked=await runDropReminders(f.env,{now:next,fetcher:async()=>Response.json({ok:false,error_code:403},{status:403})});assert.equal(blocked.failed,2);
 assert.equal((await playerProfile(f.db,'103')).remindersEnabled,false);
 t.mock.method(globalThis,'fetch',async()=>Response.json({ok:true}));
 await handleReminderUpdate({message:{text:'/reminders_on',from:{id:103},chat:{id:103,type:'private'}}},{...f.env,TELEGRAM_BOT_TOKEN:undefined});
 assert.equal((await playerProfile(f.db,'103')).remindersEnabled,true);
});

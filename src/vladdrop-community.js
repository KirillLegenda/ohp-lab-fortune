import { findSession } from './auth.js';
import { CASES, chooseDrop, getMeme } from '../public/vladdrop-core.js';
import { HttpError, json, readJson, requireSameOrigin } from './http.js';
import { moscowDate } from './dates.js';
const cases=new Set(CASES.map(c=>c.id));
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function previousDay(day){return new Date(Date.parse(day+'T12:00:00Z')-86400000).toISOString().slice(0,10);}
export function activeStreak(player,today){return player && [today,previousDay(today)].includes(player.last_day)?player.streak:0;}
export async function playerProfile(db,id,now=new Date()){
 const today=moscowDate(now);
 const p=await db.prepare('SELECT * FROM vladdrop_players WHERE telegram_id=?').bind(id).first();
 const cards=(await db.prepare('SELECT meme_id,copies FROM vladdrop_cards WHERE telegram_id=?').bind(id).all()).results;
 return {spins:p?.spins||0,streak:activeStreak(p,today),spunToday:p?.last_day===today,remindersEnabled:p?.reminders_enabled!==0,
  uniqueCards:cards.length,totalCards:cards.reduce((n,c)=>n+c.copies,0),cards:Object.fromEntries(cards.map(c=>[c.meme_id,c.copies])),day:today};
}
export async function handleCommunity(request,env,path){
 if(!env.DB)throw new HttpError(503,'VladDrop временно недоступен.');
 if(path==='/api/vladdrop/community'){
  if(request.method!=='GET')return json({error:'Используйте GET.'},405,{allow:'GET'});
  const user=await findSession(request,env);
  const base=`SELECT u.telegram_username AS username,p.spins,COUNT(c.meme_id) AS cards FROM vladdrop_players p JOIN users u ON u.telegram_id=p.telegram_id LEFT JOIN vladdrop_cards c ON c.telegram_id=p.telegram_id WHERE p.spins>0 GROUP BY p.telegram_id`;
  const spins=(await env.DB.prepare(base+' ORDER BY p.spins DESC,cards DESC,u.telegram_username COLLATE NOCASE LIMIT 20').all()).results;
  const cards=(await env.DB.prepare(base+' ORDER BY cards DESC,p.spins DESC,u.telegram_username COLLATE NOCASE LIMIT 20').all()).results;
  return json({me:user?await playerProfile(env.DB,user.telegram_id):null,leaderboards:{spins,cards}});
 }
 if(!['/api/vladdrop/open','/api/vladdrop/reminders'].includes(path))throw new HttpError(404,'Метод не найден.');
 if(request.method!=='POST')return json({error:'Используйте POST.'},405,{allow:'POST'});
 requireSameOrigin(request);
 const user=await findSession(request,env);
 if(!user)throw new HttpError(401,'Для огонька и рейтинга войди через Telegram.');
 const input=await readJson(request,512);
 if(path==='/api/vladdrop/reminders'){
  if(typeof input?.enabled!=='boolean')throw new HttpError(400,'Укажи настройку напоминаний.');
  await env.DB.prepare(`INSERT INTO vladdrop_players(telegram_id,reminders_enabled) VALUES(?,?) ON CONFLICT(telegram_id) DO UPDATE SET reminders_enabled=excluded.reminders_enabled`).bind(user.telegram_id,Number(input.enabled)).run();
  return json({me:await playerProfile(env.DB,user.telegram_id)});
 }
 if(typeof input?.id!=='string'||!uuid.test(input.id)||!cases.has(input.caseId))throw new HttpError(400,'Некорректная крутка.');
 const id=input.id.toLowerCase();
 const now=new Date(),today=moscowDate(now);
 const candidate=chooseDrop(input.caseId,()=>crypto.getRandomValues(new Uint32Array(1))[0]/0x100000000);
 await env.DB.prepare(`INSERT OR IGNORE INTO vladdrop_spins(id,case_id,telegram_id,meme_id,day,created_at) VALUES(?,?,?,?,?,?)`).bind(id,input.caseId,user.telegram_id,candidate.id,today,Math.floor(now.getTime()/1000)).run();
 const stored=await env.DB.prepare('SELECT * FROM vladdrop_spins WHERE id=?').bind(id).first();
 if(stored.telegram_id!==user.telegram_id||stored.case_id!==input.caseId||!stored.meme_id)throw new HttpError(409,'Идентификатор крутки уже использован.');
 const stats=await env.DB.prepare('SELECT total FROM vladdrop_stats WHERE id=1').first();
 return json({id,meme:getMeme(stored.meme_id),total:stats.total,me:await playerProfile(env.DB,user.telegram_id)});
}

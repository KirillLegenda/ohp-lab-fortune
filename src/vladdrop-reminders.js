import { moscowDate } from './dates.js';
const site='https://ohp.example.org/#vladdrop';
async function preference(db,id,enabled){await db.prepare(`INSERT INTO vladdrop_players(telegram_id,reminders_enabled) SELECT telegram_id,? FROM users WHERE telegram_id=? ON CONFLICT(telegram_id) DO UPDATE SET reminders_enabled=excluded.reminders_enabled`).bind(Number(enabled),String(id)).run();}
export async function handleReminderUpdate(update,env){
 const query=update.callback_query,message=update.message;
 const command=message?.text?.trim().match(/^\/(stop|reminders_on)(?:@[a-zA-Z0-9_]+)?$/);
 const off=query?.data==='vladdrop:reminders:off';
 if(!command&&!off)return false;
 const from=off?query.from:message.from,chat=off?query.message?.chat:message.chat;
 if(!from||from.is_bot||!Number.isSafeInteger(from.id)||chat?.type!=='private'||chat.id!==from.id)return true;
 const enabled=command?.[1]==='reminders_on';
 await preference(env.DB,from.id,enabled);
 const method=off?'answerCallbackQuery':'sendMessage';
 const body=off?{callback_query_id:query.id,text:'Напоминания отключены.'}:{chat_id:chat.id,text:enabled?'Ежедневные напоминания VladDrop включены. Если сегодня уже крутил — сообщения не будет.':'Напоминания VladDrop отключены. Включить снова: /reminders_on'};
 try{await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});}catch{}
 return true;
}
export async function runDropReminders(env,{now=new Date(),fetcher=fetch}={}){
 if(env.VLADDROP_REMINDERS_ENABLED!=='true'||!env.DB||!env.TELEGRAM_BOT_TOKEN)return {enabled:false};
 const day=moscowDate(now);
 const rows=(await env.DB.prepare(`SELECT u.telegram_id FROM users u LEFT JOIN vladdrop_players p ON p.telegram_id=u.telegram_id WHERE COALESCE(p.reminders_enabled,1)=1 AND (p.last_day IS NULL OR p.last_day<>?)`).bind(day).all()).results;
 let sent=0,failed=0;
 for(const row of rows){
  const claim=await env.DB.prepare('INSERT OR IGNORE INTO vladdrop_reminder_deliveries(day,telegram_id) VALUES(?,?)').bind(day,row.telegram_id).run();
  if(claim.meta.changes!==1)continue;
  // Recheck after claiming in case a spin or opt-out occurred during this run.
  const p=await env.DB.prepare('SELECT last_day,reminders_enabled FROM vladdrop_players WHERE telegram_id=?').bind(row.telegram_id).first();
  if(p?.last_day===day||p?.reminders_enabled===0){await env.DB.prepare("UPDATE vladdrop_reminder_deliveries SET status='skipped' WHERE day=? AND telegram_id=?").bind(day,row.telegram_id).run();continue;}
  let status='failed';
  try{
   const response=await fetcher(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({chat_id:Number(row.telegram_id),text:'🔥 VladDrop: сегодня ты ещё не открывал кейс.\n\nЗагляни покрутить и продолжить ежедневный огонёк, если есть настроение.\n\nОтключить напоминания: /stop',reply_markup:{inline_keyboard:[[{text:'Открыть VladDrop',url:site}],[{text:'Отключить напоминания',callback_data:'vladdrop:reminders:off'}]]}}),signal:AbortSignal.timeout(8000)});
   const result=await response.json();
   if(response.ok&&result.ok){status='sent';sent++;}else{failed++;if(result.error_code===403)await preference(env.DB,row.telegram_id,false);}
  }catch{failed++;}
  // Do not repeat uncertain deliveries on this date: Telegram has no idempotency key.
  await env.DB.prepare('UPDATE vladdrop_reminder_deliveries SET status=? WHERE day=? AND telegram_id=?').bind(status,day,row.telegram_id).run();
 }
 return {enabled:true,sent,failed};
}

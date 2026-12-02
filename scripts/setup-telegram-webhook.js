import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';

const root = new URL('../', import.meta.url);

async function main() {
  let secrets = {};
  try { secrets = parseEnv(await readFile(new URL('.dev.vars', root), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw new Error('Не удалось прочитать .dev.vars.'); }
  const env = { ...secrets, ...process.env };
  const target = new URL(env.PUBLIC_ORIGIN || 'http://localhost');
  if (target.protocol !== 'https:' || target.origin !== env.PUBLIC_ORIGIN) {
    throw new Error('Для webhook укажи PUBLIC_ORIGIN: публичный HTTPS-адрес без пути.');
  }
  const origin = target.origin;
  const token = env.TELEGRAM_BOT_TOKEN;
  const secret = env.TELEGRAM_WEBHOOK_SECRET;
  if (!token || !/^[a-zA-Z0-9_-]{32,256}$/.test(secret || '') || !env.TELEGRAM_BOT_USERNAME) {
    throw new Error('Заполни TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET (32–256 символов) и TELEGRAM_BOT_USERNAME в .dev.vars или переменных окружения.');
  }
  async function call(method, body = {}) {
    // Do not print caught network errors: their URLs may contain the bot token.
    try {
      const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(15000)
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error();
      return data.result;
    } catch { throw new Error(`Telegram не выполнил ${method}. Проверь токен и доступ к Telegram API.`); }
  }
  const bot = await call('getMe');
  if (bot.username.toLowerCase() !== env.TELEGRAM_BOT_USERNAME.replace(/^@/, '').toLowerCase()) {
    throw new Error('Username в настройках не совпадает с ботом этого токена.');
  }
  const url = `${origin}/api/telegram/webhook`;
  await call('setWebhook', { url, secret_token: secret, allowed_updates: ['message', 'callback_query'] });
  const info = await call('getWebhookInfo');
  if (info.url !== url) throw new Error('Telegram вернул другой адрес webhook. Проверь настройки бота.');
  console.log(`Webhook подключён для @${bot.username}: ${url}`);
  console.log(`Ожидают доставки: ${info.pending_update_count}.`);
  if (info.last_error_date) console.log('В Telegram есть последняя ошибка доставки. Проверь настройки приложения и доступность сайта.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });

const DAY = 86400000;
export function moscowDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = type => parts.find(part => part.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function estimatedOpDate(position, now = new Date()) {
  if (!Number.isInteger(position) || position < 1) throw new Error('Invalid queue position');
  const today = new Date(`${moscowDate(now)}T00:00:00Z`);
  let untilWednesday = (3 - today.getUTCDay() + 7) % 7;
  if (untilWednesday === 0) untilWednesday = 7; // New forecasts always use a future Wednesday.
  return new Date(today.getTime() + (untilWednesday + Math.floor((position - 1) / 7) * 7) * DAY).toISOString().slice(0, 10);
}

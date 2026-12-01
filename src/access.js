// Only Telegram-verified profiles are checked. Never trust a username from a queue request.
export const QUEUE_USERNAMES = new Set([
  'demo_user_02', 'demo_user_01', 'demo_user_03', 'demo_user_04', 'demo_user_05',
  'demo_user_06', 'demo_user_07', 'demo_user_08', 'demo_user_09', 'demo_user_10', 'demo_user_11',
  'demo_user_12', 'demo_user_13', 'demo_user_14', 'demo_user_15', 'demo_user_16', 'demo_user_17',
  'demo_user_18', 'demo_user_19', 'demo_user_20', 'demo_user_21', 'demo_user_22'
]);

export function canUseQueues(user) {
  return Boolean(user && QUEUE_USERNAMES.has(user.telegram_username.toLowerCase()));
}

export function isQueueAdmin(user) {
  return canUseQueues(user);
}

export function permissionsFor(user) {
  return { queues: canUseQueues(user), manageQueues: isQueueAdmin(user) };
}

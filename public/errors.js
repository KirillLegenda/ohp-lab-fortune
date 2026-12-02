let lastMessage = '';
let lastShown = 0;
export function showSiteError(error) {
  const dialog = document.getElementById('site-error-dialog');
  if (!dialog) return;
  const message =
    typeof error === 'string'
      ? error
      : error?.message || 'Не удалось выполнить действие. Попробуй ещё раз.';
  if (message === lastMessage && Date.now() - lastShown < 15000) return;
  lastMessage = message;
  lastShown = Date.now();
  document.getElementById('site-error-details').textContent = message;
  if (!dialog.open) dialog.showModal();
}

document
  .getElementById('site-error-close')
  ?.addEventListener('click', () =>
    document.getElementById('site-error-dialog').close(),
  );
window.addEventListener('error', (event) => {
  if (event.error)
    showSiteError('Ошибка интерфейса. Обнови страницу и попробуй ещё раз.');
});
window.addEventListener('unhandledrejection', () =>
  showSiteError(
    'Не удалось завершить действие. Проверь соединение и попробуй ещё раз.',
  ),
);

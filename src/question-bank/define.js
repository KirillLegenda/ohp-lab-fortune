export const STANDARD_DRAFT = 'https://timsong-cpp.github.io/cppwp/n4950/';

// Each row describes a separate language/library case, not a numeric variation.
// Snippets omit includes and the surrounding function unless scope is relevant.
export function defineQuestions(prefix, topic, rows) {
  return rows.map(([id, title, code, answer, sections]) => ({
    id: `${prefix}-${id}`,
    topic,
    title,
    prompt: 'Корректен ли фрагмент в C++23? Объясни результат, типы или причину ошибки. Нужные заголовки подключены; инструкции находятся внутри функции, если контекст не указан явно.',
    code,
    answer: Array.isArray(answer) ? answer : [answer],
    references: sections.split(' ').map(section => ({ label: `[${section}]`, url: STANDARD_DRAFT + section }))
  }));
}

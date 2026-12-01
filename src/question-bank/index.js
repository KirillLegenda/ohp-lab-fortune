import { typeQuestions } from './types.js';
import { expressionQuestions } from './expressions.js';
import { lifetimeQuestions } from './lifetime.js';
import { classQuestions } from './classes.js';
import { templateQuestions } from './templates.js';
import { functionQuestions } from './functions.js';
import { containerQuestions } from './containers.js';
import { algorithmQuestions } from './algorithms.js';
import { stringNumberQuestions } from './strings-numbers.js';
import { utilityQuestions } from './utilities.js';
import { memoryQuestions } from './memory.js';
import { concurrencyIoQuestions } from './concurrency-io.js';

export const ADDITIONAL_QUESTIONS = [
  ...typeQuestions, ...expressionQuestions, ...lifetimeQuestions, ...classQuestions,
  ...templateQuestions, ...functionQuestions, ...containerQuestions, ...algorithmQuestions,
  ...stringNumberQuestions, ...utilityQuestions, ...memoryQuestions, ...concurrencyIoQuestions
];

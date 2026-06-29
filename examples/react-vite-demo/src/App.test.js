import { title } from './App.js';

if (title('Vibe') !== 'Hello Vibe') {
  throw new Error('title should greet');
}

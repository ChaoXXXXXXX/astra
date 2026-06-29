import { login } from './server.js';

if (login(' Alice ') !== 'alice') {
  throw new Error('login should normalize username');
}

import type { AuthUser } from './express.js';

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

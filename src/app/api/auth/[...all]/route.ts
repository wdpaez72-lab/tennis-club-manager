import { toNextJsHandler } from 'better-auth/next-js';
import { getAuth } from '@/modules/auth/auth';

/** Better Auth endpoints (`/api/auth/*`): sign-in, sign-out, session, etc. */
export const { GET, POST } = toNextJsHandler((request) => getAuth().handler(request));

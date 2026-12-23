import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import type { AuthSession } from '../providers/interfaces.js';

const USER_TOKEN_TYP = 'ledgerflow_user';

/** Session for users who signed in with mobile OTP. */
export function signUserSession(userId: string): AuthSession {
  const base = { sub: userId, typ: USER_TOKEN_TYP };
  return {
    accessToken: jwt.sign({ ...base, tokenType: 'access' }, env.JWT_SECRET, { expiresIn: '24h' }),
    refreshToken: jwt.sign({ ...base, tokenType: 'refresh' }, env.JWT_SECRET, { expiresIn: '30d' }),
    expiresAt: Math.floor(Date.now() / 1000) + 60 * 60 * 24,
  };
}

/** Returns the user id, or null when the token is not a valid mobile-OTP session token. */
export function verifyUserToken(token: string, expectedType: 'access' | 'refresh'): string | null {
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload;
    return decoded.typ === USER_TOKEN_TYP &&
      decoded.tokenType === expectedType &&
      typeof decoded.sub === 'string'
      ? decoded.sub
      : null;
  } catch {
    return null;
  }
}

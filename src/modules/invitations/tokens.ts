import { createHash, randomBytes } from 'node:crypto';

/** Invitations stay valid for 7 days; resending issues a fresh token and window. */
export const INVITATION_TTL_DAYS = 7;

/** Opaque, URL-safe invitation token (256 bits of entropy). */
export function generateInvitationToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Only the SHA-256 hash of an invitation token is stored. A database leak
 * therefore does not expose usable invitation links.
 */
export function hashInvitationToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function invitationExpiry(now: Date = new Date(), days: number = INVITATION_TTL_DAYS): Date {
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
}

/** Public accept URL shared with the invitee (locale prefix omitted for es-CO). */
export function buildInvitationUrl(token: string, baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/invite/${token}`;
}

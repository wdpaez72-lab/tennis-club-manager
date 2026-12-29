import { describe, expect, it } from 'vitest';
import { isValidDateOnly } from '@/lib/validation';
import {
  ADULT_AGE,
  adultCutoffDate,
  calculateAge,
  createMemberSchema,
  linkGuardianSchema,
  memberCategory,
  updateMemberSchema,
} from '@/modules/members/validation';
import {
  INVITATION_TTL_DAYS,
  buildInvitationUrl,
  generateInvitationToken,
  hashInvitationToken,
  invitationExpiry,
} from '@/modules/invitations/tokens';
import {
  acceptInvitationSchema,
  createGuardianInvitationSchema,
  createInvitationSchema,
  createStaffInvitationSchema,
} from '@/modules/invitations/validation';
import { deriveInvitationStatus } from '@/modules/invitations/service';

describe('date-only validation', () => {
  it('accepts real calendar dates and rejects impossible ones', () => {
    expect(isValidDateOnly('2026-12-29')).toBe(true);
    expect(isValidDateOnly('2024-02-29')).toBe(true);
    expect(isValidDateOnly('2026-02-29')).toBe(false);
    expect(isValidDateOnly('2026-13-01')).toBe(false);
    expect(isValidDateOnly('2026-1-1')).toBe(false);
    expect(isValidDateOnly('')).toBe(false);
  });
});

describe('member age and category rules', () => {
  it('calculates completed years on the exact birthday and the day before', () => {
    expect(calculateAge('2008-12-29', '2026-12-29')).toBe(18);
    expect(calculateAge('2008-12-30', '2026-12-29')).toBe(17);
    expect(calculateAge('2008-12-29', '2026-12-28')).toBe(17);
    expect(calculateAge('2026-12-29', '2026-12-29')).toBe(0);
    expect(ADULT_AGE).toBe(18);
  });

  it('treats under-18 members as juniors and 18+ as adults', () => {
    expect(memberCategory('2008-12-30', '2026-12-29')).toBe('junior');
    expect(memberCategory('2008-12-29', '2026-12-29')).toBe('adult');
    expect(memberCategory('2015-06-01', '2026-12-29')).toBe('junior');
    expect(memberCategory('1990-01-01', '2026-12-29')).toBe('adult');
  });

  it('computes the adult cutoff used by list filters consistently with the age rule', () => {
    const cutoff = adultCutoffDate('2026-12-29');
    expect(cutoff).toBe('2008-12-29');
    expect(memberCategory(cutoff, '2026-12-29')).toBe('adult');
    expect(memberCategory('2008-12-30', '2026-12-29')).toBe('junior');
    // Leap day clamping: cutoff never produces an impossible date.
    expect(adultCutoffDate('2028-02-29')).toBe('2010-02-28');
    expect(adultCutoffDate('2027-02-28')).toBe('2009-02-28');
    expect(memberCategory('2008-02-29', '2026-02-28')).toBe('junior');
    expect(memberCategory('2008-02-29', '2026-03-01')).toBe('adult');
  });
});

describe('member schemas', () => {
  const valid = {
    firstName: '  Ana María ',
    lastName: ' Pérez ',
    birthDate: '1990-05-15',
    documentType: 'CC',
    documentNumber: ' 123456 ',
    email: '  ANA@Club.CO ',
    phone: '+57 300 000 0000',
    status: 'active',
  };

  it('normalizes text, email and document number on create', () => {
    const parsed = createMemberSchema.parse(valid);
    expect(parsed).toMatchObject({
      firstName: 'Ana María',
      lastName: 'Pérez',
      email: 'ana@club.co',
      documentNumber: '123456',
      documentType: 'CC',
      phone: '+57 300 000 0000',
      address: null,
      medicalNotes: null,
    });
  });

  it('requires first/last name and a real birth date', () => {
    const result = createMemberSchema.safeParse({
      ...valid,
      firstName: ' ',
      lastName: '',
      birthDate: '2026-02-30',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.path.join('.'))).toEqual(
        expect.arrayContaining(['firstName', 'lastName', 'birthDate']),
      );
    }
  });

  it('rejects invalid emails and allows clearing optional fields with empty strings or null', () => {
    expect(createMemberSchema.safeParse({ ...valid, email: 'no-es-correo' }).success).toBe(false);
    const parsed = updateMemberSchema.parse({
      email: '',
      phone: '   ',
      documentNumber: null,
      notes: '  solo personal ',
      status: 'inactive',
    });
    expect(parsed).toEqual({
      email: null,
      phone: null,
      documentNumber: null,
      notes: 'solo personal',
      status: 'inactive',
    });
  });
});

describe('guardian link schema', () => {
  it('accepts exactly one of guardianUserId or guardianEmail', () => {
    expect(
      linkGuardianSchema.safeParse({
        guardianUserId: null,
        guardianEmail: ' Madre@Ejemplo.CO ',
        relationship: 'Madre',
      }).data,
    ).toMatchObject({ guardianEmail: 'madre@ejemplo.co', guardianUserId: null });

    const neither = linkGuardianSchema.safeParse({
      guardianUserId: '',
      guardianEmail: '',
      relationship: 'Madre',
    });
    expect(neither.success).toBe(false);

    const both = linkGuardianSchema.safeParse({
      guardianUserId: '1b4e28ba-2fa1-11d2-883f-0016d3cca427',
      guardianEmail: 'madre@ejemplo.co',
      relationship: 'Madre',
    });
    expect(both.success).toBe(false);

    expect(
      linkGuardianSchema.safeParse({ guardianEmail: 'madre@ejemplo.co', relationship: 'M' })
        .success,
    ).toBe(false);
  });
});

describe('invitation tokens and schemas', () => {
  it('generates opaque tokens and stores only a stable SHA-256 hash', () => {
    const a = generateInvitationToken();
    const b = generateInvitationToken();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(40);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
    const hash = hashInvitationToken(a);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashInvitationToken(a));
    expect(hash).not.toContain(a);
  });

  it('computes the expiry window and public invite URL', () => {
    const now = new Date('2026-01-01T12:00:00.000Z');
    expect(INVITATION_TTL_DAYS).toBe(7);
    expect(invitationExpiry(now).toISOString()).toBe('2026-01-08T12:00:00.000Z');
    expect(buildInvitationUrl('abc_DEF-123', 'http://localhost:3000/')).toBe(
      'http://localhost:3000/invite/abc_DEF-123',
    );
  });

  it('derives invitation status from timestamps', () => {
    const now = new Date('2026-01-10T00:00:00.000Z');
    const future = new Date('2026-01-11T00:00:00.000Z');
    const past = new Date('2026-01-09T00:00:00.000Z');
    expect(
      deriveInvitationStatus({ acceptedAt: null, revokedAt: null, expiresAt: future }, now),
    ).toBe('pending');
    expect(
      deriveInvitationStatus({ acceptedAt: null, revokedAt: null, expiresAt: past }, now),
    ).toBe('expired');
    expect(deriveInvitationStatus({ acceptedAt: now, revokedAt: null, expiresAt: past }, now)).toBe(
      'accepted',
    );
    expect(
      deriveInvitationStatus({ acceptedAt: null, revokedAt: now, expiresAt: future }, now),
    ).toBe('revoked');
  });

  it('validates invitation payloads', () => {
    expect(
      createInvitationSchema.parse({ kind: 'staff', email: 'Coach@Club.CO', roleKey: 'coach' }),
    ).toEqual({ kind: 'staff', email: 'coach@club.co', roleKey: 'coach' });
    expect(
      createStaffInvitationSchema.safeParse({ email: 'x@club.co', roleKey: 'member' }).success,
    ).toBe(false);
    expect(
      createGuardianInvitationSchema.safeParse({
        memberId: '1b4e28ba-2fa1-11d2-883f-0016d3cca427',
        email: 'acu@club.co',
        relationship: 'Padre',
      }).success,
    ).toBe(true);
    expect(createInvitationSchema.safeParse({ kind: 'member' }).success).toBe(false);
    expect(acceptInvitationSchema.safeParse({ name: 'Ana', password: 'short' }).success).toBe(
      false,
    );
    const ok = acceptInvitationSchema.parse({ name: ' Ana Pérez ', password: 'unaClaveSegura1' });
    expect(ok.name).toBe('Ana Pérez');
  });
});

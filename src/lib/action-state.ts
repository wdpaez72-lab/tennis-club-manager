/**
 * Shared state shape for `useActionState`-driven forms (members, invitations,
 * staff roles, invitation acceptance). Server actions return Spanish messages
 * and field errors; the client components render them with catalog copy.
 */
export interface FormActionState {
  status: 'idle' | 'success' | 'error';
  message?: string;
  /** Field name → first validation message, keyed by the form field `name`. */
  fieldErrors?: Record<string, string>;
  /** Raw invite URL returned once when an invitation is created, resent or reissued. */
  inviteUrl?: string;
  /** External URL the client should navigate to (e.g. Wompi hosted checkout). */
  redirectUrl?: string;
  /** Stable error code (e.g. `INVITATION_EXPIRED`, `LAST_ADMIN`) for branch-specific UI. */
  code?: string;
}

export const initialFormActionState: FormActionState = { status: 'idle' };

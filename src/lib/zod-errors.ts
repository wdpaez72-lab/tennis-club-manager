import type { ZodError } from 'zod';

/**
 * Flatten a Zod error into `{ field: firstMessage }` using the top-level field
 * name so forms can attach messages to inputs (`guardianEmail`, `firstName`…).
 */
export function zodFieldErrors(error: ZodError): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? String(issue.path[0]) : 'form';
    fieldErrors[key] ??= issue.message;
  }
  return fieldErrors;
}

export function firstZodMessage(error: ZodError): string {
  return error.issues[0]?.message ?? 'Revisa los campos marcados.';
}

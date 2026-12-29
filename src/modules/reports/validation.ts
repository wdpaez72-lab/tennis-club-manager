import { z } from 'zod';
import { isValidDateOnly } from '@/lib/validation';
import { addDaysToDateOnly, daysBetween } from '@/modules/memberships/schedule';

export const REPORT_GROUP_BY = ['day', 'week', 'month'] as const;
export type ReportGroupBy = (typeof REPORT_GROUP_BY)[number];

export const reportRangeSchema = z
  .object({
    from: z
      .string()
      .trim()
      .refine(isValidDateOnly, 'Ingresa una fecha inicial válida (AAAA-MM-DD).')
      .optional(),
    to: z
      .string()
      .trim()
      .refine(isValidDateOnly, 'Ingresa una fecha final válida (AAAA-MM-DD).')
      .optional(),
    groupBy: z.enum(REPORT_GROUP_BY, { error: 'Selecciona una agrupación válida.' }).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.from && value.to && value.to < value.from) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: 'La fecha final no puede ser anterior a la inicial.',
      });
    }
  });
export type ReportRangeInput = z.infer<typeof reportRangeSchema>;

export const MAX_REPORT_RANGE_DAYS = 731;

export interface ResolvedReportRange {
  from: string;
  to: string;
  groupBy: ReportGroupBy;
}

/**
 * Default range: month-to-date in the club timezone (first day of the current
 * month through today). Ranges longer than two years are rejected.
 */
export function resolveReportRange(
  input: ReportRangeInput,
  today: string,
  fallbackGroupBy: ReportGroupBy = 'month',
): ResolvedReportRange {
  const from = input.from ?? `${today.slice(0, 8)}01`;
  const to = input.to ?? today;
  if (to < from) {
    throw new RangeError('La fecha final no puede ser anterior a la inicial.');
  }
  if (daysBetween(from, to) > MAX_REPORT_RANGE_DAYS) {
    throw new RangeError('El rango del reporte no puede superar dos años.');
  }
  return { from, to, groupBy: input.groupBy ?? fallbackGroupBy };
}

export const receivablesQuerySchema = z.object({
  asOf: z
    .string()
    .trim()
    .refine(isValidDateOnly, 'Ingresa una fecha de corte válida (AAAA-MM-DD).')
    .optional(),
});

export const EXPORT_TYPES = ['invoices', 'payments', 'expenses', 'receivables'] as const;
export type ReportExportType = (typeof EXPORT_TYPES)[number];

export const reportExportQuerySchema = z.object({
  type: z.enum(EXPORT_TYPES, { error: 'Selecciona un tipo de exportación válido.' }),
  from: z
    .string()
    .trim()
    .refine(isValidDateOnly, 'Ingresa una fecha inicial válida (AAAA-MM-DD).')
    .optional(),
  to: z
    .string()
    .trim()
    .refine(isValidDateOnly, 'Ingresa una fecha final válida (AAAA-MM-DD).')
    .optional(),
  asOf: z
    .string()
    .trim()
    .refine(isValidDateOnly, 'Ingresa una fecha de corte válida (AAAA-MM-DD).')
    .optional(),
});

export function defaultMonthRange(today: string): { from: string; to: string } {
  return { from: `${today.slice(0, 8)}01`, to: today };
}

export { addDaysToDateOnly };

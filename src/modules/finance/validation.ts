import { z } from 'zod';
import { isUuid, isValidDateOnly } from '@/lib/validation';
import { MAX_AMOUNT_MINOR } from '@/modules/memberships/validation';

export const CHARGE_TYPES = [
  'membership',
  'class_tuition',
  'private_lesson',
  'facility_fee',
  'one_off',
  'registration',
] as const;
export type ChargeType = (typeof CHARGE_TYPES)[number];

export const CHARGE_STATUSES = ['open', 'invoiced', 'cancelled'] as const;
export type ChargeStatus = (typeof CHARGE_STATUSES)[number];

export const INVOICE_STATUSES = [
  'draft',
  'issued',
  'partially_paid',
  'paid',
  'overdue',
  'void',
] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const PAYMENT_METHODS = ['cash', 'bank_transfer', 'wompi'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const MANUAL_PAYMENT_METHODS = ['cash', 'bank_transfer'] as const;
export type ManualPaymentMethod = (typeof MANUAL_PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = ['pending', 'confirmed', 'failed', 'void'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

const emptyToNull = (value: unknown) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  return value;
};

function optionalText(max: number, message: string) {
  return z.preprocess(emptyToNull, z.string().max(max, message).nullable());
}

function requiredText(min: number, max: number, requiredMessage: string, maxMessage: string) {
  return z.string({ error: requiredMessage }).trim().min(min, requiredMessage).max(max, maxMessage);
}

function uuidField(message: string) {
  return z.string({ error: message }).trim().refine(isUuid, message);
}

function dateOnlyField(message: string) {
  return z.string({ error: message }).trim().refine(isValidDateOnly, message);
}

const amountField = (message: string) =>
  z
    .number({ error: message })
    .int('El monto debe expresarse en unidades menores enteras (centavos).')
    .min(0, 'El monto no puede ser negativo.')
    .max(MAX_AMOUNT_MINOR, 'El monto supera el máximo permitido.');

// ---------------------------------------------------------------------------
// Charges
// ---------------------------------------------------------------------------

export const createChargeSchema = z.object({
  memberId: uuidField('Selecciona un miembro válido.'),
  type: z.enum(CHARGE_TYPES, { error: 'Selecciona un tipo de cargo válido.' }),
  description: requiredText(
    2,
    300,
    'Ingresa una descripción del cargo.',
    'La descripción es demasiado larga.',
  ),
  amountCents: amountField('Ingresa un monto válido.').min(1, 'El monto debe ser mayor que cero.'),
  discountCents: amountField('Ingresa un descuento válido.').default(0),
  dueDate: dateOnlyField('Ingresa una fecha de vencimiento válida (AAAA-MM-DD).'),
  sourceType: optionalText(60, 'El origen es demasiado largo.').default(null),
  sourceId: z
    .preprocess(emptyToNull, uuidField('El identificador de origen no es válido.').nullable())
    .default(null),
  dedupeKey: optionalText(160, 'La clave de deduplicación es demasiado larga.').default(null),
});
export type CreateChargeInput = z.input<typeof createChargeSchema>;
export type CreateChargeData = z.output<typeof createChargeSchema>;

export const listChargesQuerySchema = z.object({
  memberId: uuidField('Selecciona un miembro válido.').optional(),
  status: z.enum(CHARGE_STATUSES).optional(),
  type: z.enum(CHARGE_TYPES).optional(),
});
export type ListChargesQuery = z.infer<typeof listChargesQuerySchema>;

export const listOpenChargesDueSchema = z.object({
  asOfDate: dateOnlyField('Ingresa una fecha válida (AAAA-MM-DD).').optional(),
});

// ---------------------------------------------------------------------------
// Invoices
// ---------------------------------------------------------------------------

export const createInvoiceSchema = z.object({
  memberId: uuidField('Selecciona un miembro válido.'),
  chargeIds: z
    .array(uuidField('Selecciona cargos válidos.'))
    .min(1, 'Selecciona al menos un cargo.')
    .max(200, 'Demasiados cargos en una sola factura.')
    .optional(),
  issueDate: dateOnlyField('Ingresa una fecha de emisión válida (AAAA-MM-DD).').optional(),
  dueDate: dateOnlyField('Ingresa una fecha de vencimiento válida (AAAA-MM-DD).').optional(),
  asDraft: z.boolean().optional(),
});
export type CreateInvoiceInput = z.input<typeof createInvoiceSchema>;
export type CreateInvoiceData = z.output<typeof createInvoiceSchema>;

export const listInvoicesQuerySchema = z.object({
  status: z.enum(INVOICE_STATUSES).optional(),
  memberId: uuidField('Selecciona un miembro válido.').optional(),
  q: z.string().trim().max(120).optional(),
});
export type ListInvoicesQuery = z.infer<typeof listInvoicesQuerySchema>;

export const voidInvoiceSchema = z.object({
  reason: requiredText(2, 300, 'Ingresa la razón de la anulación.', 'La razón es demasiado larga.'),
});
export type VoidInvoiceInput = z.input<typeof voidInvoiceSchema>;

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------

export const recordPaymentSchema = z
  .object({
    memberId: uuidField('Selecciona un miembro válido.').optional(),
    invoiceId: uuidField('Selecciona una factura válida.').optional(),
    amountCents: amountField('Ingresa un monto válido.').min(
      1,
      'El monto debe ser mayor que cero.',
    ),
    method: z.enum(MANUAL_PAYMENT_METHODS, {
      error: 'Selecciona un medio de pago válido (efectivo o transferencia).',
    }),
    reference: optionalText(120, 'La referencia es demasiado larga.').default(null),
    notes: optionalText(500, 'Las notas son demasiado largas.').default(null),
  })
  .superRefine((value, ctx) => {
    if (!value.memberId && !value.invoiceId) {
      ctx.addIssue({
        code: 'custom',
        path: ['memberId'],
        message: 'Selecciona un miembro o una factura.',
      });
    }
    if (value.method === 'bank_transfer' && (!value.reference || value.reference.length < 2)) {
      ctx.addIssue({
        code: 'custom',
        path: ['reference'],
        message: 'Ingresa la referencia de la transferencia.',
      });
    }
  });
export type RecordPaymentInput = z.input<typeof recordPaymentSchema>;
export type RecordPaymentData = z.output<typeof recordPaymentSchema>;

export const voidPaymentSchema = z.object({
  reason: optionalText(300, 'La razón es demasiado larga.').optional(),
});
export type VoidPaymentInput = z.input<typeof voidPaymentSchema>;

export const listPaymentsQuerySchema = z.object({
  status: z.enum(PAYMENT_STATUSES).optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
  memberId: uuidField('Selecciona un miembro válido.').optional(),
  invoiceId: uuidField('Selecciona una factura válida.').optional(),
  q: z.string().trim().max(120).optional(),
});
export type ListPaymentsQuery = z.infer<typeof listPaymentsQuerySchema>;

// ---------------------------------------------------------------------------
// Billing runs
// ---------------------------------------------------------------------------

export const billingRunSchema = z.object({
  asOfDate: dateOnlyField('Ingresa una fecha de corte válida (AAAA-MM-DD).').optional(),
});
export type BillingRunInput = z.input<typeof billingRunSchema>;

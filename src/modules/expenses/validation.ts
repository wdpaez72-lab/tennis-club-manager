import { z } from 'zod';
import { isUuid, isValidDateOnly } from '@/lib/validation';
import { MAX_AMOUNT_MINOR } from '@/modules/memberships/validation';

export const EXPENSE_CATEGORIES = [
  'facilities',
  'maintenance',
  'utilities',
  'equipment',
  'coaching',
  'marketing',
  'administration',
  'events',
  'other',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_PAYMENT_METHODS = ['cash', 'bank_transfer', 'card', 'other'] as const;
export type ExpensePaymentMethod = (typeof EXPENSE_PAYMENT_METHODS)[number];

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

function dateOnlyField(message: string) {
  return z.string({ error: message }).trim().refine(isValidDateOnly, message);
}

const optionalDateOnlyField = (message: string) =>
  z.preprocess(emptyToNull, dateOnlyField(message).nullable());

const uuidNullable = (message: string) =>
  z.preprocess(emptyToNull, z.string().trim().refine(isUuid, message).nullable());

const amountField = z
  .number({ error: 'Ingresa un monto válido.' })
  .int('El monto debe expresarse en unidades menores enteras (centavos).')
  .min(1, 'El monto debe ser mayor que cero.')
  .max(MAX_AMOUNT_MINOR, 'El monto supera el máximo permitido.');

const expenseFields = {
  category: z.enum(EXPENSE_CATEGORIES, { error: 'Selecciona una categoría válida.' }),
  vendor: requiredText(
    2,
    120,
    'Ingresa el proveedor o beneficiario.',
    'El proveedor es demasiado largo.',
  ),
  description: requiredText(
    2,
    300,
    'Ingresa una descripción del gasto.',
    'La descripción es demasiado larga.',
  ),
  amountCents: amountField,
  expenseDate: dateOnlyField('Ingresa una fecha válida (AAAA-MM-DD).'),
  paymentMethod: z.enum(EXPENSE_PAYMENT_METHODS, {
    error: 'Selecciona un medio de pago válido.',
  }),
  reference: optionalText(120, 'La referencia es demasiado larga.'),
  notes: optionalText(600, 'Las notas son demasiado largas.'),
  attachmentId: uuidNullable('El comprobante seleccionado no es válido.'),
};

export const createExpenseSchema = z.object({
  category: expenseFields.category.default('other'),
  vendor: expenseFields.vendor,
  description: expenseFields.description,
  amountCents: expenseFields.amountCents,
  expenseDate: expenseFields.expenseDate,
  paymentMethod: expenseFields.paymentMethod.default('cash'),
  reference: expenseFields.reference.default(null),
  notes: expenseFields.notes.default(null),
  attachmentId: expenseFields.attachmentId.default(null),
});
export type CreateExpenseInput = z.input<typeof createExpenseSchema>;
export type CreateExpenseData = z.output<typeof createExpenseSchema>;

export const updateExpenseSchema = z.object({
  category: expenseFields.category.optional(),
  vendor: expenseFields.vendor.optional(),
  description: expenseFields.description.optional(),
  amountCents: expenseFields.amountCents.optional(),
  expenseDate: expenseFields.expenseDate.optional(),
  paymentMethod: expenseFields.paymentMethod.optional(),
  reference: expenseFields.reference.optional(),
  notes: expenseFields.notes.optional(),
  attachmentId: expenseFields.attachmentId.optional(),
});
export type UpdateExpenseInput = z.input<typeof updateExpenseSchema>;
export type UpdateExpenseData = z.output<typeof updateExpenseSchema>;

export const listExpensesQuerySchema = z
  .object({
    from: optionalDateOnlyField('Ingresa una fecha inicial válida.'),
    to: optionalDateOnlyField('Ingresa una fecha final válida.'),
    category: z.enum(EXPENSE_CATEGORIES).optional(),
    paymentMethod: z.enum(EXPENSE_PAYMENT_METHODS).optional(),
    q: z.string().trim().max(120).optional(),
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
export type ListExpensesQuery = z.infer<typeof listExpensesQuerySchema>;

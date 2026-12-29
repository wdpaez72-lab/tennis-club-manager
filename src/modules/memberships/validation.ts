import { z } from 'zod';
import { isUuid, isValidDateOnly } from '@/lib/validation';

/** Largest amount accepted by PostgreSQL `integer` columns (minor units). */
export const MAX_AMOUNT_MINOR = 2_000_000_000;

export const BILLING_PERIODS = ['monthly', 'annual'] as const;
export type BillingPeriod = (typeof BILLING_PERIODS)[number];

export const SUBSCRIPTION_STATUSES = [
  'pending',
  'active',
  'grace',
  'suspended',
  'cancelled',
  'expired',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const DISCOUNT_TYPES = ['percentage', 'fixed'] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];

export const DISCOUNT_SCOPES = ['membership_plan', 'program', 'one_off'] as const;
export type DiscountScope = (typeof DISCOUNT_SCOPES)[number];

export const DISCOUNT_CATEGORIES = ['promo', 'scholarship', 'other'] as const;
export type DiscountCategory = (typeof DISCOUNT_CATEGORIES)[number];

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

const optionalDateOnlyField = (message: string) =>
  z.preprocess(emptyToNull, dateOnlyField(message).nullable());

const centsField = (message: string) =>
  z
    .number({ error: message })
    .int('El monto debe expresarse en unidades menores enteras (centavos).')
    .min(0, 'El monto no puede ser negativo.')
    .max(MAX_AMOUNT_MINOR, 'El monto supera el máximo permitido.');

const integerField = (message: string) => z.number({ error: message }).int(message);

// ---------------------------------------------------------------------------
// Membership plans
// ---------------------------------------------------------------------------

const planFields = {
  name: requiredText(2, 100, 'Ingresa el nombre del plan.', 'El nombre es demasiado largo.'),
  description: optionalText(600, 'La descripción es demasiado larga.'),
  priceCents: centsField('Ingresa un precio válido.'),
  billingPeriod: z.enum(BILLING_PERIODS, { error: 'Selecciona una periodicidad válida.' }),
  joiningFeeCents: centsField('Ingresa una cuota de inscripción válida.'),
  gracePeriodDays: z.preprocess(
    emptyToNull,
    integerField('Ingresa un número entero de días.')
      .min(0, 'Mínimo 0 días.')
      .max(90, 'Máximo 90 días.')
      .nullable(),
  ),
  active: z.boolean(),
};

export const createPlanSchema = z.object({
  name: planFields.name,
  description: planFields.description.default(null),
  priceCents: planFields.priceCents,
  billingPeriod: planFields.billingPeriod.default('monthly'),
  joiningFeeCents: planFields.joiningFeeCents.default(0),
  gracePeriodDays: planFields.gracePeriodDays.default(null),
  active: planFields.active.default(true),
});
export type CreatePlanInput = z.input<typeof createPlanSchema>;
export type CreatePlanData = z.output<typeof createPlanSchema>;

export const updatePlanSchema = z.object({
  name: planFields.name.optional(),
  description: planFields.description.optional(),
  priceCents: planFields.priceCents.optional(),
  billingPeriod: planFields.billingPeriod.optional(),
  joiningFeeCents: planFields.joiningFeeCents.optional(),
  gracePeriodDays: planFields.gracePeriodDays.optional(),
  active: planFields.active.optional(),
});
export type UpdatePlanInput = z.input<typeof updatePlanSchema>;
export type UpdatePlanData = z.output<typeof updatePlanSchema>;

export const PLAN_LIST_STATUSES = ['active', 'archived', 'all'] as const;
export type PlanListStatus = (typeof PLAN_LIST_STATUSES)[number];

export const listPlansQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(PLAN_LIST_STATUSES).optional(),
});
export type ListPlansQuery = z.infer<typeof listPlansQuerySchema>;

// ---------------------------------------------------------------------------
// Discounts
// ---------------------------------------------------------------------------

const discountFields = {
  name: requiredText(2, 100, 'Ingresa el nombre del descuento.', 'El nombre es demasiado largo.'),
  reason: requiredText(
    2,
    300,
    'Ingresa la razón o justificación del descuento.',
    'La razón es demasiado larga.',
  ),
  type: z.enum(DISCOUNT_TYPES, { error: 'Selecciona un tipo de descuento válido.' }),
  value: integerField('Ingresa un valor de descuento válido.').min(
    0,
    'El valor del descuento no puede ser negativo.',
  ),
  scope: z.enum(DISCOUNT_SCOPES, { error: 'Selecciona un alcance válido.' }),
  planId: z.preprocess(emptyToNull, uuidField('Selecciona un plan válido.').nullable()),
  category: z.enum(DISCOUNT_CATEGORIES, { error: 'Selecciona una categoría válida.' }),
  active: z.boolean(),
};

function refineDiscount(
  value: {
    type?: DiscountType;
    value?: number;
    scope?: DiscountScope;
    planId?: string | null;
  },
  ctx: z.RefinementCtx,
  partial: boolean,
): void {
  if (value.type === 'percentage' && value.value !== undefined && value.value > 10_000) {
    ctx.addIssue({
      code: 'custom',
      path: ['value'],
      message: 'Un descuento porcentual no puede superar el 100 %.',
    });
  }
  if (value.type === 'fixed' && value.value !== undefined && value.value > MAX_AMOUNT_MINOR) {
    ctx.addIssue({
      code: 'custom',
      path: ['value'],
      message: 'El valor del descuento supera el máximo permitido.',
    });
  }
  if (!partial && value.scope && value.scope !== 'membership_plan' && value.planId) {
    ctx.addIssue({
      code: 'custom',
      path: ['planId'],
      message: 'Solo los descuentos de membresía se asocian a un plan.',
    });
  }
}

export const createDiscountSchema = z
  .object({
    name: discountFields.name,
    reason: discountFields.reason,
    type: discountFields.type,
    value: discountFields.value,
    scope: discountFields.scope.default('membership_plan'),
    planId: discountFields.planId.default(null),
    category: discountFields.category.default('other'),
    active: discountFields.active.default(true),
  })
  .superRefine((value, ctx) => refineDiscount(value, ctx, false));
export type CreateDiscountInput = z.input<typeof createDiscountSchema>;
export type CreateDiscountData = z.output<typeof createDiscountSchema>;

export const updateDiscountSchema = z
  .object({
    name: discountFields.name.optional(),
    reason: discountFields.reason.optional(),
    type: discountFields.type.optional(),
    value: discountFields.value.optional(),
    scope: discountFields.scope.optional(),
    planId: discountFields.planId.optional(),
    category: discountFields.category.optional(),
    active: discountFields.active.optional(),
  })
  .superRefine((value, ctx) => refineDiscount(value, ctx, true));
export type UpdateDiscountInput = z.input<typeof updateDiscountSchema>;
export type UpdateDiscountData = z.output<typeof updateDiscountSchema>;

const LIST_STATUSES = ['active', 'archived', 'all'] as const;

export const listDiscountsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(LIST_STATUSES).optional(),
  scope: z.enum(DISCOUNT_SCOPES).optional(),
  category: z.enum(DISCOUNT_CATEGORIES).optional(),
});
export type ListDiscountsQuery = z.infer<typeof listDiscountsQuerySchema>;

// ---------------------------------------------------------------------------
// Subscriptions
// ---------------------------------------------------------------------------

const billingDayField = integerField('Ingresa un día de cobro válido.').min(
  1,
  'El día de cobro debe estar entre 1 y 31.',
);
// `.max(31)` keeps messages consistent.
const billingDayValidated = billingDayField.max(31, 'El día de cobro debe estar entre 1 y 31.');

const startDateField = dateOnlyField('Ingresa una fecha de inicio válida (AAAA-MM-DD).');
const endDateField = optionalDateOnlyField('Ingresa una fecha de fin válida (AAAA-MM-DD).');
const nextInvoiceDateField = dateOnlyField('Ingresa una fecha de facturación válida (AAAA-MM-DD).');

export const createSubscriptionSchema = z
  .object({
    memberId: uuidField('Selecciona un miembro válido.'),
    planId: uuidField('Selecciona un plan válido.'),
    startDate: startDateField,
    endDate: endDateField.default(null),
    billingDay: billingDayValidated.optional(),
    status: z.enum(SUBSCRIPTION_STATUSES).optional(),
    nextInvoiceDate: nextInvoiceDateField.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.endDate && value.endDate < value.startDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['endDate'],
        message: 'La fecha de fin no puede ser anterior a la fecha de inicio.',
      });
    }
  });
export type CreateSubscriptionInput = z.input<typeof createSubscriptionSchema>;
export type CreateSubscriptionData = z.output<typeof createSubscriptionSchema>;

export const updateSubscriptionSchema = z
  .object({
    planId: uuidField('Selecciona un plan válido.').optional(),
    startDate: startDateField.optional(),
    endDate: endDateField.optional(),
    billingDay: billingDayValidated.optional(),
    status: z.enum(SUBSCRIPTION_STATUSES).optional(),
    nextInvoiceDate: nextInvoiceDateField.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.startDate && value.endDate && value.endDate < value.startDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['endDate'],
        message: 'La fecha de fin no puede ser anterior a la fecha de inicio.',
      });
    }
  });
export type UpdateSubscriptionInput = z.input<typeof updateSubscriptionSchema>;
export type UpdateSubscriptionData = z.output<typeof updateSubscriptionSchema>;

export const listSubscriptionsQuerySchema = z.object({
  memberId: uuidField('Selecciona un miembro válido.').optional(),
  status: z.enum(SUBSCRIPTION_STATUSES).optional(),
});
export type ListSubscriptionsQuery = z.infer<typeof listSubscriptionsQuerySchema>;

export const attachDiscountSchema = z.object({
  discountId: uuidField('Selecciona un descuento válido.'),
});
export type AttachDiscountInput = z.input<typeof attachDiscountSchema>;

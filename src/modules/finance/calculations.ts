import type { InvoiceStatus } from './validation';

/**
 * Pure invoice/payment arithmetic shared by services, documents and unit tests.
 * Every amount is an integer in minor units (COP centavos).
 */

export interface InvoiceLineAmounts {
  quantity: number;
  unitAmountCents: number;
  discountCents: number;
}

export interface InvoiceTotals {
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
}

function assertNonNegativeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} debe ser un entero no negativo (recibido: ${value}).`);
  }
}

/** Totals for an invoice: subtotal before discounts, total discounts and net total. */
export function calculateInvoiceTotals(lines: readonly InvoiceLineAmounts[]): InvoiceTotals {
  let subtotalCents = 0;
  let discountCents = 0;
  let totalCents = 0;

  for (const line of lines) {
    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) {
      throw new RangeError(`Cantidad de línea inválida: ${line.quantity}.`);
    }
    assertNonNegativeInteger(line.unitAmountCents, 'unitAmountCents');
    assertNonNegativeInteger(line.discountCents, 'discountCents');
    const gross = line.quantity * line.unitAmountCents;
    if (line.discountCents > gross) {
      throw new RangeError('El descuento de una línea no puede superar su valor bruto.');
    }
    subtotalCents += gross;
    discountCents += line.discountCents;
    totalCents += gross - line.discountCents;
  }

  return { subtotalCents, discountCents, totalCents };
}

/** Remaining balance after confirmed allocations: never negative and never above total. */
export function calculateInvoiceBalance(totalCents: number, allocatedCents: number): number {
  assertNonNegativeInteger(totalCents, 'totalCents');
  assertNonNegativeInteger(allocatedCents, 'allocatedCents');
  return Math.max(0, totalCents - allocatedCents);
}

export interface OpenInvoiceBalance {
  id: string;
  balanceCents: number;
}

export interface PaymentAllocationPlan {
  allocations: Array<{ invoiceId: string; amountCents: number }>;
  /** Unallocated remainder kept as the member's account credit. */
  creditCents: number;
}

/**
 * Decide how a confirmed payment is applied:
 * - With `preferredInvoiceId`: only that invoice is paid; any excess becomes credit.
 * - Without it: `invoices` must already be ordered oldest-first; balances are
 *   paid in order and any excess becomes credit.
 */
export function planPaymentAllocations(input: {
  amountCents: number;
  invoices: readonly OpenInvoiceBalance[];
  preferredInvoiceId?: string | null;
}): PaymentAllocationPlan {
  assertNonNegativeInteger(input.amountCents, 'amountCents');
  let remaining = input.amountCents;
  const allocations: Array<{ invoiceId: string; amountCents: number }> = [];

  const candidates = input.preferredInvoiceId
    ? input.invoices.filter((invoice) => invoice.id === input.preferredInvoiceId)
    : input.invoices;

  for (const invoice of candidates) {
    if (remaining <= 0) break;
    assertNonNegativeInteger(invoice.balanceCents, 'balanceCents');
    const amount = Math.min(remaining, invoice.balanceCents);
    if (amount <= 0) continue;
    allocations.push({ invoiceId: invoice.id, amountCents: amount });
    remaining -= amount;
  }

  return { allocations, creditCents: remaining };
}

/**
 * Invoice status after totals/payments changed. Draft and void invoices keep
 * their status; fully covered invoices are paid; unpaid balances past due are
 * overdue; partially covered future invoices are partially_paid.
 */
export function deriveInvoiceStatus(input: {
  currentStatus: InvoiceStatus;
  totalCents: number;
  balanceCents: number;
  dueDate: string;
  today: string;
}): InvoiceStatus {
  if (input.currentStatus === 'draft') return 'draft';
  if (input.currentStatus === 'void') return 'void';
  if (input.balanceCents <= 0) return 'paid';
  if (input.dueDate < input.today) return 'overdue';
  if (input.balanceCents < input.totalCents) return 'partially_paid';
  return 'issued';
}

/** Member account balance = outstanding invoice balance minus available credit. */
export function memberAccountBalance(input: {
  outstandingInvoiceCents: number;
  creditCents: number;
}): number {
  assertNonNegativeInteger(input.outstandingInvoiceCents, 'outstandingInvoiceCents');
  assertNonNegativeInteger(input.creditCents, 'creditCents');
  return input.outstandingInvoiceCents - input.creditCents;
}

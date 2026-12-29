import type { ExpenseCategory, ExpensePaymentMethod } from '@/modules/expenses/validation';
import type { InvoiceStatus, PaymentMethod, PaymentStatus } from '@/modules/finance/validation';

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  draft: 'Borrador',
  issued: 'Emitida',
  partially_paid: 'Parcialmente pagada',
  paid: 'Pagada',
  overdue: 'Vencida',
  void: 'Anulada',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Efectivo',
  bank_transfer: 'Transferencia bancaria',
  wompi: 'Wompi',
};

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  pending: 'Pendiente',
  confirmed: 'Confirmado',
  failed: 'Fallido',
  void: 'Anulado',
};

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  facilities: 'Instalaciones',
  maintenance: 'Mantenimiento',
  utilities: 'Servicios públicos',
  equipment: 'Equipos y materiales',
  coaching: 'Entrenadores',
  marketing: 'Mercadeo',
  administration: 'Administración',
  events: 'Eventos',
  other: 'Otros',
};

export const EXPENSE_METHOD_LABELS: Record<ExpensePaymentMethod, string> = {
  cash: 'Efectivo',
  bank_transfer: 'Transferencia bancaria',
  card: 'Tarjeta',
  other: 'Otro',
};

export type AgingBucket = 'current' | '1_30' | '31_60' | 'over_60';

export const AGING_BUCKET_LABELS: Record<AgingBucket, string> = {
  current: 'Corriente',
  '1_30': '1 a 30 días',
  '31_60': '31 a 60 días',
  over_60: 'Más de 60 días',
};

export const CHARGE_TYPE_LABELS: Record<string, string> = {
  membership: 'Membresía',
  class_tuition: 'Clase grupal',
  private_lesson: 'Clase privada',
  facility_fee: 'Uso de instalaciones',
  one_off: 'Cargo puntual',
  registration: 'Inscripción',
};

export function chargeTypeLabel(type: string): string {
  return CHARGE_TYPE_LABELS[type] ?? type;
}

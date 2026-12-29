import { getServerEnv } from '@/lib/env';
import { DisabledGateway, MockGateway } from './mock-gateway';
import { WompiGateway } from './wompi-gateway';
import type { PaymentGateway } from './types';

let gatewayOverride: PaymentGateway | null = null;

/** Public application URL used for redirect links (Wompi return URL, mock checkout). */
export function getAppUrl(): string {
  const env = getServerEnv();
  return (env.APP_URL ?? env.BETTER_AUTH_URL).replace(/\/$/, '');
}

/**
 * Resolve the active payment gateway:
 * - `PAYMENT_GATEWAY=mock` → local simulated checkout (dev/E2E only).
 * - `PAYMENT_GATEWAY=wompi` or all Wompi keys present → Wompi Web Checkout.
 * - Otherwise a disabled adapter: online checkout is hidden/disabled while
 *   manual cash/transfer payments keep working.
 */
export function getPaymentGateway(): PaymentGateway {
  if (gatewayOverride) return gatewayOverride;
  const env = getServerEnv();
  if (env.PAYMENT_GATEWAY === 'mock') return new MockGateway(getAppUrl());
  const hasWompiKeys = Boolean(
    env.WOMPI_PUBLIC_KEY && env.WOMPI_INTEGRITY_SECRET && env.WOMPI_EVENTS_SECRET,
  );
  if (env.PAYMENT_GATEWAY === 'wompi' || hasWompiKeys) {
    return new WompiGateway({
      publicKey: env.WOMPI_PUBLIC_KEY!,
      integritySecret: env.WOMPI_INTEGRITY_SECRET!,
      eventsSecret: env.WOMPI_EVENTS_SECRET!,
      apiBase: env.WOMPI_API_BASE,
      checkoutUrl: env.WOMPI_CHECKOUT_URL,
    });
  }
  return new DisabledGateway();
}

export function isPaymentGatewayConfigured(): boolean {
  return getPaymentGateway().configured;
}

/** Integration tests inject a deterministic fake gateway here. */
export function setPaymentGatewayForTesting(gateway: PaymentGateway | null): void {
  gatewayOverride = gateway;
}

export { DisabledGateway, MockGateway, WompiGateway };
export { MOCK_EVENTS_SECRET, MOCK_INTEGRITY_SECRET } from './mock-gateway';
export * from './types';

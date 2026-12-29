import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServiceUnavailableError } from '@/lib/errors';
import {
  computeWompiEventChecksum,
  mapWompiStatus,
  MOCK_EVENTS_SECRET,
  MockGateway,
  parseWompiTransaction,
  WompiGateway,
  type WompiWebhookBody,
} from '@/modules/finance/gateways';

describe('Wompi checkout integrity signature', () => {
  it('matches the official documentation test vector', async () => {
    // docs.wompi.co/docs/colombia/widget-checkout-web: SHA-256 of reference + amount + currency + integrity secret.
    const gateway = new WompiGateway({
      publicKey: 'pub_test_public_key',
      integritySecret: 'prod_integrity_Z5mMke9x0k8gpErbDqwrJXMqsI6SFli6',
      eventsSecret: 'prod_events_secret',
      apiBase: 'https://sandbox.wompi.co/v1',
      checkoutUrl: 'https://checkout.wompi.co/p/',
    });
    const session = await gateway.createCheckout({
      reference: 'sk8-438k4-xmxm392-sn2m',
      amountCents: 2_490_000,
      currency: 'COP',
      redirectUrl: 'https://club.test/payments/result?reference=sk8-438k4-xmxm392-sn2m',
      customerEmail: 'lola@example.com',
    });
    const url = new URL(session.checkoutUrl);
    expect(`${url.origin}${url.pathname}`).toBe('https://checkout.wompi.co/p/');
    expect(url.searchParams.get('public-key')).toBe('pub_test_public_key');
    expect(url.searchParams.get('currency')).toBe('COP');
    expect(url.searchParams.get('amount-in-cents')).toBe('2490000');
    expect(url.searchParams.get('reference')).toBe('sk8-438k4-xmxm392-sn2m');
    expect(url.searchParams.get('signature:integrity')).toBe(
      '37c8407747e595535433ef8f6a811d853cd943046624a0ec04662b17bbf33bf5',
    );
    expect(url.searchParams.get('redirect-url')).toBe(
      'https://club.test/payments/result?reference=sk8-438k4-xmxm392-sn2m',
    );
    expect(url.searchParams.get('customer-data:email')).toBe('lola@example.com');
  });
});

const eventsSecret = 'prod_events_OcHnIzeBl5socpwByQ4hA52Em3USQ93Z';
// SHA-256 of the exact string documented in docs.wompi.co/docs/colombia/eventos
// ("1234-1610641025-49201" + "APPROVED" + "4490000" + "1530291411" + secret).
// (The checksum printed in the docs sample is from an older example payload.)
const DOCUMENTED_CHECKSUM = '5A18EC5E8FDB7DF463E9F94774CBA8F583BA21BD04A09CEFF2EA68A4BC0AEFBE';

function officialEvent(): WompiWebhookBody {
  return {
    event: 'transaction.updated',
    data: {
      transaction: {
        id: '1234-1610641025-49201',
        amount_in_cents: 4_490_000,
        reference: 'MZQ3X2DE2SMX',
        customer_email: 'juan.perez@gmail.com',
        currency: 'COP',
        payment_method_type: 'NEQUI',
        status: 'APPROVED',
      },
    },
    environment: 'prod',
    signature: {
      properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'],
      checksum: DOCUMENTED_CHECKSUM,
    },
    timestamp: 1530291411,
    sent_at: '2018-07-20T16:45:05.000Z',
  };
}

describe('Wompi webhook checksum verification', () => {
  const gateway = new WompiGateway({
    publicKey: 'pub_test_x',
    integritySecret: 'integrity',
    eventsSecret,
    apiBase: 'https://sandbox.wompi.co/v1',
    checkoutUrl: 'https://checkout.wompi.co/p/',
  });

  it('computes the documented concatenation (properties + timestamp + events secret)', () => {
    const result = computeWompiEventChecksum(officialEvent(), eventsSecret);
    expect(result.isValidStructure).toBe(true);
    expect(result.checksum?.toUpperCase()).toBe(DOCUMENTED_CHECKSUM);
  });

  it('verifies a valid event and maps the transaction', () => {
    const verification = gateway.verifyWebhook(JSON.stringify(officialEvent()));
    expect(verification.valid).toBe(true);
    expect(verification.eventType).toBe('transaction.updated');
    expect(verification.eventId).toBe(DOCUMENTED_CHECKSUM.toLowerCase());
    expect(verification.transaction).toMatchObject({
      id: '1234-1610641025-49201',
      reference: 'MZQ3X2DE2SMX',
      statusRaw: 'APPROVED',
      status: 'approved',
      amountCents: 4_490_000,
      currency: 'COP',
    });
  });

  it('rejects tampered amounts, wrong secrets and malformed payloads', () => {
    const tampered = officialEvent();
    (tampered.data!.transaction as Record<string, unknown>).amount_in_cents = 1_000;
    expect(gateway.verifyWebhook(JSON.stringify(tampered)).valid).toBe(false);

    const wrongSecretGateway = new WompiGateway({
      publicKey: 'pub_test_x',
      integritySecret: 'integrity',
      eventsSecret: 'other_secret',
      apiBase: 'https://sandbox.wompi.co/v1',
      checkoutUrl: 'https://checkout.wompi.co/p/',
    });
    expect(wrongSecretGateway.verifyWebhook(JSON.stringify(officialEvent())).valid).toBe(false);

    const missingSignature = { ...officialEvent(), signature: undefined };
    expect(gateway.verifyWebhook(JSON.stringify(missingSignature)).valid).toBe(false);
    expect(gateway.verifyWebhook('{not json').valid).toBe(false);
    expect(gateway.verifyWebhook('[]').valid).toBe(false);
  });

  it('accepts valid non-transaction events with a null transaction', () => {
    const event = officialEvent();
    event.event = 'nequi_token.updated';
    const computed = computeWompiEventChecksum(event, eventsSecret);
    event.signature!.checksum = computed.checksum!;
    const verification = gateway.verifyWebhook(JSON.stringify(event));
    expect(verification.valid).toBe(true);
    expect(verification.eventType).toBe('nequi_token.updated');
    expect(verification.transaction).toBeNull();
  });

  it('maps Wompi statuses and parses transactions defensively', () => {
    expect(mapWompiStatus('APPROVED')).toBe('approved');
    expect(mapWompiStatus('DECLINED')).toBe('declined');
    expect(mapWompiStatus('VOIDED')).toBe('voided');
    expect(mapWompiStatus('ERROR')).toBe('error');
    expect(mapWompiStatus('PENDING')).toBe('pending');
    expect(mapWompiStatus('CREATED')).toBe('pending');
    expect(parseWompiTransaction(null)).toBeNull();
    expect(parseWompiTransaction({ id: 'x' })).toBeNull();
    expect(
      parseWompiTransaction({
        id: 'x',
        reference: 'ref',
        status: 'DECLINED',
        amount_in_cents: '500',
        currency: 'cop',
      }),
    ).toMatchObject({ status: 'declined', amountCents: 500, currency: 'COP' });
  });
});

describe('Wompi transaction lookup & mock/disabled gateways', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fetches a transaction from the Wompi API with the public key', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            id: 'tx-1',
            reference: 'REF-1',
            status: 'APPROVED',
            amount_in_cents: 12_345_600,
            currency: 'COP',
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const gateway = new WompiGateway({
      publicKey: 'pub_test_key',
      integritySecret: 'integrity',
      eventsSecret,
      apiBase: 'https://sandbox.wompi.co/v1/',
      checkoutUrl: 'https://checkout.wompi.co/p/',
    });
    const tx = await gateway.fetchTransaction('tx-1');
    expect(tx).toMatchObject({ id: 'tx-1', status: 'approved', amountCents: 12_345_600 });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://sandbox.wompi.co/v1/transactions/tx-1');
    expect((init as RequestInit).headers).toMatchObject({
      Authorization: 'Bearer pub_test_key',
    });

    fetchMock.mockResolvedValueOnce(new Response('nope', { status: 404 }));
    await expect(gateway.fetchTransaction('missing')).rejects.toBeInstanceOf(
      ServiceUnavailableError,
    );
  });

  it('mock gateway signs events verifiable with the shared checksum helper', async () => {
    const gateway = new MockGateway('http://localhost:3000');
    const session = await gateway.createCheckout({
      reference: 'REF-MOCK',
      amountCents: 1_000_000,
      currency: 'COP',
      redirectUrl: 'http://localhost:3000/payments/result',
    });
    expect(session.checkoutUrl).toContain('/api/wompi/mock-checkout');
    expect(session.checkoutUrl).toContain('reference=REF-MOCK');

    const payload: WompiWebhookBody = {
      event: 'transaction.updated',
      data: {
        transaction: {
          id: 'mock-tx-1',
          reference: 'REF-MOCK',
          status: 'APPROVED',
          amount_in_cents: 1_000_000,
          currency: 'COP',
        },
      },
      signature: {
        properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'],
        checksum: '',
      },
      timestamp: 1_700_000_000,
    };
    payload.signature!.checksum = computeWompiEventChecksum(payload, MOCK_EVENTS_SECRET).checksum!;
    const verification = gateway.verifyWebhook(JSON.stringify(payload));
    expect(verification.valid).toBe(true);
    expect(verification.transaction?.status).toBe('approved');

    payload.signature!.checksum = 'deadbeef';
    expect(gateway.verifyWebhook(JSON.stringify(payload)).valid).toBe(false);
  });
});

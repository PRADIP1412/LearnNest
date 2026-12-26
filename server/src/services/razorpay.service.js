import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import { getEnv } from '../config/env.js';
import { AppError } from '../middlewares/errorHandler.js';

let clientOverride = null;

/** Test helper to inject a mock Razorpay client (null restores real SDK). */
export function setRazorpayClientOverride(mockClient) {
  clientOverride = mockClient;
}

/**
 * Ensures Razorpay is configured AND strictly running in TEST MODE (`rzp_test_`).
 * Never prints any key or secret.
 */
export function assertRazorpayTestMode({ envOverride } = {}) {
  const env = envOverride || getEnv();
  const keyId = env.RAZORPAY_KEY_ID;
  const keySecret = env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret || keyId.startsWith('<') || keySecret.startsWith('<')) {
    throw new AppError('Online payments are not configured on this server.', {
      statusCode: 503,
      code: 'RAZORPAY_NOT_CONFIGURED',
    });
  }
  if (!keyId.startsWith('rzp_test_')) {
    throw new AppError(
      'Only Razorpay test-mode keys (rzp_test_*) are permitted in this environment.',
      { statusCode: 403, code: 'RAZORPAY_TEST_MODE_ONLY' }
    );
  }
  return { keyId, keySecret };
}

export function getRazorpayClient() {
  if (clientOverride) return clientOverride;
  const { keyId, keySecret } = assertRazorpayTestMode();
  return new Razorpay({ key_id: keyId, key_secret: keySecret });
}

export function verifyCheckoutSignature({ orderId, paymentId, signature, secretOverride }) {
  const secret = secretOverride || assertRazorpayTestMode().keySecret;
  if (!orderId || !paymentId || !signature) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(signature), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function verifyWebhookSignature({ rawBodyBuffer, signature, secretOverride }) {
  const env = getEnv();
  const secret = secretOverride !== undefined ? secretOverride : env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret || secret.startsWith('<')) {
    throw new AppError('Razorpay webhook secret is not configured.', {
      statusCode: 503,
      code: 'WEBHOOK_NOT_CONFIGURED',
    });
  }
  if (!rawBodyBuffer || !signature) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBodyBuffer)
    .digest('hex');

  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(signature), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

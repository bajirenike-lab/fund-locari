const https = require('https');
const crypto = require('crypto');
const { MIN_AMOUNT_NAIRA, MAX_AMOUNT_NAIRA } = require('../config/campaignConfig');

function isDemoMode(secretKey = process.env.PAYSTACK_SECRET_KEY) {
  if (!secretKey || typeof secretKey !== 'string') {
    return true;
  }
  const trimmed = secretKey.trim();
  if (!trimmed) {
    return true;
  }
  const lower = trimmed.toLowerCase();
  return (
    lower.includes('your_secret_key') ||
    lower.includes('placeholder') ||
    lower === 'sk_test_...' ||
    lower === 'sk_live_...'
  );
}

function getPublicKey(publicKey = process.env.PAYSTACK_PUBLIC_KEY) {
  if (!publicKey || typeof publicKey !== 'string') {
    return null;
  }
  const trimmed = publicKey.trim();
  if (!trimmed || trimmed.toLowerCase().includes('your_public_key')) {
    return null;
  }
  return trimmed;
}

function generateReference(prefix = 'LOC-FUND') {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function paystackRequest(requestPath, method = 'GET', data = null, secretKey = process.env.PAYSTACK_SECRET_KEY) {
  return new Promise((resolve, reject) => {
    const payload = data ? JSON.stringify(data) : null;
    const req = https.request(
      {
        hostname: 'api.paystack.co',
        port: 443,
        path: requestPath,
        method,
        timeout: 15000,
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'application/json',
          ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {})
        }
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          try {
            const json = JSON.parse(body);
            resolve({ status: res.statusCode, data: json });
          } catch (err) {
            reject(new Error(`Failed to parse Paystack response: ${err.message}`));
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Paystack API request timed out.'));
    });

    req.on('error', reject);
    if (payload) {
      req.write(payload);
    }
    req.end();
  });
}

/**
 * Initializes a crowdfunding donation on Paystack (or Demo Mode when credentials are placeholders).
 */
async function initializeDonation({
  amountNaira,
  email,
  name = 'Kind Supporter',
  phone = null,
  city = null,
  message = '',
  isAnonymous = false,
  reference = null,
  callbackUrl = null,
  secretKey = undefined
}) {
  if (
    typeof amountNaira !== 'number' ||
    !Number.isInteger(amountNaira) ||
    amountNaira < MIN_AMOUNT_NAIRA ||
    amountNaira > MAX_AMOUNT_NAIRA
  ) {
    throw new Error(
      `Donation amount must be a whole number between ₦${MIN_AMOUNT_NAIRA.toLocaleString()} and ₦${MAX_AMOUNT_NAIRA.toLocaleString()}.`
    );
  }

  if (!email || typeof email !== 'string' || !email.includes('@')) {
    throw new Error('A valid email address is required to initialize payment.');
  }

  const amountKobo = amountNaira * 100;
  const activeSecretKey = secretKey !== undefined ? secretKey : process.env.PAYSTACK_SECRET_KEY;

  if (isDemoMode(activeSecretKey)) {
    const demoReference = reference || generateReference('LOC-DEMO');
    return {
      demoMode: true,
      reference: demoReference,
      amountNaira,
      amountKobo,
      authorizationUrl: null,
      accessCode: null
    };
  }

  const txReference = reference || generateReference('LOC-FUND');
  const payload = {
    amount: amountKobo,
    email,
    reference: txReference,
    currency: 'NGN',
    ...(callbackUrl ? { callback_url: callbackUrl } : {}),
    metadata: {
      campaign: 'fund.locari.africa',
      supporter_name: name || 'Kind Supporter',
      supporter_phone: phone || '',
      city: city || '',
      message: message || '',
      is_anonymous: Boolean(isAnonymous),
      custom_fields: [
        {
          display_name: 'Campaign',
          variable_name: 'campaign',
          value: 'fund.locari.africa'
        },
        {
          display_name: 'Supporter Name',
          variable_name: 'supporter_name',
          value: isAnonymous ? 'Kind Supporter (Anonymous)' : (name || 'Kind Supporter')
        },
        ...(city
          ? [{ display_name: 'City', variable_name: 'city', value: city }]
          : [])
      ]
    }
  };

  const response = await paystackRequest('/transaction/initialize', 'POST', payload, activeSecretKey);

  if (response.status !== 200 || !response.data || !response.data.status || !response.data.data) {
    throw new Error(
      (response.data && response.data.message) || 'Paystack transaction initialization failed.'
    );
  }

  return {
    demoMode: false,
    reference: txReference,
    amountNaira,
    amountKobo,
    authorizationUrl: response.data.data.authorization_url,
    accessCode: response.data.data.access_code
  };
}

/**
 * Verifies a Paystack transaction server-side.
 * Checks status === 'success', currency === 'NGN', and optional expectedAmountKobo.
 */
async function verifyTransaction(reference, expectedAmountKobo = null, secretKey = undefined) {
  if (!reference || typeof reference !== 'string') {
    throw new Error('Transaction reference is required for verification.');
  }

  const activeSecretKey = secretKey !== undefined ? secretKey : process.env.PAYSTACK_SECRET_KEY;
  if (isDemoMode(activeSecretKey)) {
    return {
      verified: false,
      status: 'demo_mode',
      message: 'Cannot perform live Paystack verification while running in Demo Mode.'
    };
  }

  const response = await paystackRequest(
    `/transaction/verify/${encodeURIComponent(reference)}`,
    'GET',
    null,
    activeSecretKey
  );

  if (response.status !== 200 || !response.data || !response.data.status || !response.data.data) {
    return {
      verified: false,
      status: 'failed',
      message: (response.data && response.data.message) || 'Verification failed on Paystack.'
    };
  }

  const txData = response.data.data;

  if (txData.status !== 'success') {
    return {
      verified: false,
      status: txData.status || 'failed',
      message: `Transaction status is "${txData.status}", not "success".`
    };
  }

  if (txData.currency !== 'NGN') {
    return {
      verified: false,
      status: 'currency_mismatch',
      message: `Expected NGN currency, received "${txData.currency}".`
    };
  }

  if (expectedAmountKobo !== null && txData.amount !== expectedAmountKobo) {
    return {
      verified: false,
      status: 'amount_mismatch',
      message: `Expected ${expectedAmountKobo} kobo, received ${txData.amount} kobo.`
    };
  }

  return {
    verified: true,
    status: 'success',
    reference: txData.reference,
    amountKobo: txData.amount,
    amountNaira: Math.round(txData.amount / 100),
    currency: txData.currency,
    paidAt: txData.paid_at || new Date().toISOString(),
    channel: txData.channel || 'paystack',
    gatewayResponse: txData.gateway_response || 'Successful',
    customerEmail: (txData.customer && txData.customer.email) || null,
    metadata: txData.metadata || {}
  };
}

/**
 * Validates Paystack HMAC SHA-512 webhook signature using constant-time comparison.
 */
function verifyWebhookSignature(rawBody, signatureHeader, secretKey = process.env.PAYSTACK_SECRET_KEY) {
  if (rawBody === null || rawBody === undefined) {
    return false;
  }
  if (!signatureHeader || typeof signatureHeader !== 'string') {
    return false;
  }
  if (!secretKey || typeof secretKey !== 'string') {
    return false;
  }

  const expectedHex = crypto
    .createHmac('sha512', secretKey)
    .update(rawBody)
    .digest('hex');

  const providedHex = signatureHeader.trim().toLowerCase();

  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  const providedBuf = Buffer.from(providedHex, 'utf8');

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

module.exports = {
  isDemoMode,
  getPublicKey,
  generateReference,
  initializeDonation,
  verifyTransaction,
  verifyWebhookSignature
};

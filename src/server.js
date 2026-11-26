const http = require('http');
const fs = require('fs');
const path = require('path');

const { getCampaignConfig } = require('./config/campaignConfig');
const { createCampaignStore, sanitizePublicDonation } = require('./services/campaignStore');
const paystackService = require('./services/paystackService');

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const REFERENCE_REGEX = /^[A-Za-z0-9_-]{4,120}$/;
const ALLOWED_PLEDGE_METHODS = new Set([
  'bank_transfer',
  'international_wire',
  'founder_call',
  'paystack',
  'corporate_invoice',
  'cheque',
  'other'
]);

function loadEnvFile(envFilePath = path.resolve(__dirname, '../.env')) {
  if (!fs.existsSync(envFilePath)) {
    return;
  }
  const content = fs.readFileSync(envFilePath, 'utf8');
  content.split(/\r?\n/).forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) {
      return;
    }
    const idx = trimmed.indexOf('=');
    const key = trimmed.substring(0, idx).trim();
    const val = trimmed.substring(idx + 1).trim();
    if (key && process.env[key] === undefined) {
      process.env[key] = val.replace(/^["']|["']$/g, '');
    }
  });
}

// Auto-load fund-locari/.env on startup
loadEnvFile();

function sanitizeText(value, maxLength = 200) {
  if (value === null || value === undefined) {
    return '';
  }
  return String(value)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function normalizePhone(rawPhone) {
  const cleaned = sanitizeText(rawPhone, 32);
  if (!cleaned) return { provided: false, valid: false, value: null, digits: '' };
  const digits = cleaned.replace(/\D/g, '');
  const valid = digits.length >= 7 && digits.length <= 15;
  return {
    provided: true,
    valid,
    value: cleaned,
    digits
  };
}

function normalizeEmail(rawEmail) {
  const cleaned = sanitizeText(rawEmail, 160).toLowerCase();
  if (!cleaned) return { provided: false, valid: false, value: null };
  return {
    provided: true,
    valid: EMAIL_REGEX.test(cleaned),
    value: cleaned
  };
}

function parseIntegerAmount(rawAmount) {
  if (typeof rawAmount === 'boolean' || rawAmount === null || rawAmount === undefined) {
    return null;
  }
  if (typeof rawAmount === 'string' && rawAmount.trim() === '') {
    return null;
  }
  const num = Number(rawAmount);
  if (!Number.isFinite(num) || !Number.isInteger(num)) {
    return null;
  }
  return num;
}

function readRawBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        const err = new Error('Request payload too large.');
        err.statusCode = 413;
        req.destroy();
        reject(err);
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });

    req.on('error', reject);
  });
}

function parseJsonBody(rawBody) {
  if (!rawBody || !rawBody.trim()) {
    return {};
  }
  try {
    const parsed = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      const err = new Error('Request body must be a JSON object.');
      err.statusCode = 400;
      throw err;
    }
    return parsed;
  } catch (err) {
    if (err.statusCode) throw err;
    const parseErr = new Error('Invalid JSON request body.');
    parseErr.statusCode = 400;
    throw parseErr;
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function serveStaticFile(req, res, publicDir, pathname) {
  if (pathname.includes('\0')) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch (_) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  const relativePath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
  const resolvedRoot = path.resolve(publicDir);
  const resolvedTarget = path.resolve(resolvedRoot, relativePath);

  // Strict path traversal guard
  const rootWithSep = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(rootWithSep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.stat(resolvedTarget, (err, stats) => {
    if (err || !stats || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(resolvedTarget).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const cacheControl = (ext === '.html' || ext === '.css' || ext === '.js')
      ? 'no-cache'
      : 'public, max-age=3600';

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': stats.size,
      'Cache-Control': cacheControl
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(resolvedTarget);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('Internal Server Error');
    });
    stream.pipe(res);
  });
}

function createAppServer(options = {}) {
  const env = options.env || process.env;
  const publicDir = options.publicDir || path.resolve(__dirname, '../public');
  const store = options.store || createCampaignStore(options.storePath);
  const paystack = options.paystack || paystackService;

  const getRuntimeContext = () => {
    const config = getCampaignConfig(env);
    const secretKey = env.PAYSTACK_SECRET_KEY;
    const publicKey = paystack.getPublicKey(env.PAYSTACK_PUBLIC_KEY);
    const demoMode = paystack.isDemoMode(secretKey);
    return { config, secretKey, publicKey, demoMode };
  };

  const server = http.createServer(async (req, res) => {
    // Baseline security headers
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    // CORS headers for API flexibility
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-paystack-signature');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    } catch (_) {
      return sendJson(res, 400, { error: 'Invalid request URL.' });
    }

    const pathname = parsedUrl.pathname;
    const method = req.method;

    try {
      // =====================================================================
      // 1. HEALTH CHECK
      // =====================================================================
      if (pathname === '/health' && method === 'GET') {
        const { demoMode } = getRuntimeContext();
        return sendJson(res, 200, {
          status: 'ok',
          service: 'fund-locari',
          mode: demoMode ? 'demo' : 'live',
          demoMode,
          timestamp: new Date().toISOString()
        });
      }

      // =====================================================================
      // 2. CAMPAIGN SUMMARY & LIVE PROGRESS
      // =====================================================================
      if (pathname === '/api/campaign' && method === 'GET') {
        const { config, demoMode, publicKey } = getRuntimeContext();
        const summary = store.getCampaignSummary(config);
        return sendJson(res, 200, {
          ...summary,
          demoMode,
          paystackPublicKey: demoMode ? null : publicKey
        });
      }

      // =====================================================================
      // 3. INITIALIZE DONATION (PAYSTACK OR DEMO MODE)
      // =====================================================================
      if (pathname === '/api/donations/initialize' && method === 'POST') {
        const { config, secretKey, publicKey, demoMode } = getRuntimeContext();
        const rawBody = await readRawBody(req);
        const body = parseJsonBody(rawBody);

        const amountNaira = parseIntegerAmount(body.amountNaira);
        if (
          amountNaira === null ||
          amountNaira < config.minAmountNaira ||
          amountNaira > config.maxAmountNaira
        ) {
          return sendJson(res, 400, {
            error: `Donation amount must be a whole number between ₦${config.minAmountNaira.toLocaleString()} and ₦${config.maxAmountNaira.toLocaleString()}.`
          });
        }

        const emailCheck = normalizeEmail(body.email);
        const phoneCheck = normalizePhone(body.phone);

        if (emailCheck.provided && !emailCheck.valid) {
          return sendJson(res, 400, { error: 'Please provide a valid email address.' });
        }
        if (phoneCheck.provided && !phoneCheck.valid) {
          return sendJson(res, 400, { error: 'Please provide a valid phone number.' });
        }
        if (!emailCheck.valid && !phoneCheck.valid) {
          return sendJson(res, 400, {
            error: 'Please provide either a valid email address or phone number.'
          });
        }

        const effectiveEmail = emailCheck.valid
          ? emailCheck.value
          : `${phoneCheck.digits}@supporter.locari.africa`;

        const isAnonymous = Boolean(body.isAnonymous);
        const name = sanitizeText(body.name, 100) || 'Kind Supporter';
        const city = sanitizeText(body.city, 60) || null;
        const message = sanitizeText(body.message, 500);

        const protocol = req.headers['x-forwarded-proto'] || 'http';
        const origin = req.headers.host ? `${protocol}://${req.headers.host}` : config.publicUrl;
        const callbackBase = config.publicUrl || origin;
        const callbackUrl = `${callbackBase}/?donation=callback`;

        const initResult = await paystack.initializeDonation({
          amountNaira,
          email: effectiveEmail,
          name,
          phone: phoneCheck.valid ? phoneCheck.value : null,
          city,
          message,
          isAnonymous,
          callbackUrl,
          secretKey
        });

        store.createPendingDonation({
          reference: initResult.reference,
          amountNaira,
          name,
          email: effectiveEmail,
          phone: phoneCheck.valid ? phoneCheck.value : null,
          city,
          message,
          isAnonymous,
          channel: initResult.demoMode ? 'demo' : 'paystack'
        });

        return sendJson(res, 200, {
          status: 'initialized',
          demoMode: initResult.demoMode,
          reference: initResult.reference,
          amountNaira: initResult.amountNaira,
          amountKobo: initResult.amountKobo,
          authorizationUrl: initResult.authorizationUrl,
          accessCode: initResult.accessCode,
          publicKey: initResult.demoMode ? null : publicKey
        });
      }

      // =====================================================================
      // 4. VERIFY DONATION (SERVER-SIDE PAYSTACK OR DEMO SIMULATION)
      // =====================================================================
      if (pathname === '/api/donations/verify' && method === 'POST') {
        const { config, secretKey, demoMode } = getRuntimeContext();
        const rawBody = await readRawBody(req);
        const body = parseJsonBody(rawBody);
        const reference = sanitizeText(
          body.reference || parsedUrl.searchParams.get('reference'),
          120
        );

        if (!reference || !REFERENCE_REGEX.test(reference)) {
          return sendJson(res, 400, {
            verified: false,
            error: 'A valid transaction reference is required.'
          });
        }

        const existingDonation = store.getDonationByReference(reference);

        // Demo Mode Verification Path
        if (demoMode && reference.startsWith('LOC-DEMO-')) {
          if (!existingDonation) {
            return sendJson(res, 404, {
              verified: false,
              error: 'Demo donation reference not found.'
            });
          }

          const { alreadyVerified, donation } = store.markDonationVerified(reference, {
            amountNaira: existingDonation.amountNaira,
            channel: 'demo',
            paidAt: new Date().toISOString(),
            gatewayResponse: 'Demo checkout simulated successfully',
            demoMode: true
          });

          return sendJson(res, 200, {
            verified: true,
            demoMode: true,
            alreadyVerified,
            donation: sanitizePublicDonation(donation),
            campaign: store.getCampaignSummary(config)
          });
        }

        if (demoMode) {
          return sendJson(res, 400, {
            verified: false,
            error: 'Live Paystack verification requires a configured PAYSTACK_SECRET_KEY.'
          });
        }

        // Real Paystack Server-Side Verification
        const expectedAmountKobo = existingDonation ? existingDonation.amountKobo : null;
        const verification = await paystack.verifyTransaction(
          reference,
          expectedAmountKobo,
          secretKey
        );

        if (!verification.verified) {
          return sendJson(res, 400, {
            verified: false,
            status: verification.status,
            error: verification.message || 'Transaction could not be verified.'
          });
        }

        const { alreadyVerified, donation } = store.markDonationVerified(reference, verification);

        return sendJson(res, 200, {
          verified: true,
          demoMode: false,
          alreadyVerified,
          donation: sanitizePublicDonation(donation),
          campaign: store.getCampaignSummary(config)
        });
      }

      // =====================================================================
      // 5. PAYSTACK WEBHOOK (HMAC SHA-512 VERIFIED & IDEMPOTENT)
      // =====================================================================
      if (pathname === '/webhook/paystack' && method === 'POST') {
        const { secretKey, demoMode } = getRuntimeContext();
        const rawBody = await readRawBody(req);
        const signatureHeader = req.headers['x-paystack-signature'];

        if (!demoMode) {
          const validSignature = paystack.verifyWebhookSignature(
            rawBody,
            signatureHeader,
            secretKey
          );
          if (!validSignature) {
            return sendJson(res, 401, { error: 'Invalid Paystack webhook signature.' });
          }
        }

        const payload = parseJsonBody(rawBody);
        const eventName = payload.event || 'unknown';
        const tx = payload.data || {};

        if (eventName === 'charge.success') {
          const reference = sanitizeText(tx.reference, 120);
          const amountKobo = Number(tx.amount);
          const currency = tx.currency || 'NGN';

          if (
            !reference ||
            !REFERENCE_REGEX.test(reference) ||
            tx.status !== 'success' ||
            currency !== 'NGN' ||
            !Number.isFinite(amountKobo) ||
            amountKobo <= 0
          ) {
            return sendJson(res, 400, {
              error: 'Invalid charge.success webhook payload.'
            });
          }

          const rawMeta = (tx.metadata && typeof tx.metadata === 'object') ? tx.metadata : {};
          const sanitizedMeta = {
            supporter_name: sanitizeText(rawMeta.supporter_name || rawMeta.name, 100),
            supporter_phone: sanitizeText(rawMeta.supporter_phone || rawMeta.phone, 32),
            city: sanitizeText(rawMeta.city, 60),
            message: sanitizeText(rawMeta.message, 500),
            is_anonymous: Boolean(rawMeta.is_anonymous)
          };

          const result = store.markDonationVerified(reference, {
            amountKobo,
            currency,
            paidAt: tx.paid_at || new Date().toISOString(),
            channel: sanitizeText(tx.channel, 40) || 'paystack',
            gatewayResponse: sanitizeText(tx.gateway_response, 120) || 'Successful',
            customerEmail: tx.customer && tx.customer.email
              ? sanitizeText(tx.customer.email, 160).toLowerCase()
              : null,
            metadata: sanitizedMeta,
            demoMode
          });

          store.recordWebhookEvent({
            event: eventName,
            reference,
            eventId: tx.id ? `charge.success:${tx.id}` : `charge.success:${reference}`,
            status: result.alreadyVerified ? 'duplicate' : 'processed'
          });

          return sendJson(res, 200, {
            received: true,
            processed: true,
            alreadyVerified: result.alreadyVerified,
            reference
          });
        }

        store.recordWebhookEvent({
          event: eventName,
          reference: tx.reference ? sanitizeText(tx.reference, 120) : null,
          status: 'ignored'
        });

        return sendJson(res, 200, {
          received: true,
          ignored: true,
          event: eventName
        });
      }

      // =====================================================================
      // 6. HIGH-VALUE PLEDGES & DIRECT BANK TRANSFERS
      // =====================================================================
      if (pathname === '/api/pledges' && method === 'POST') {
        const { config } = getRuntimeContext();
        const rawBody = await readRawBody(req);
        const body = parseJsonBody(rawBody);

        const name = sanitizeText(body.name, 100);
        if (!name || name.length < 2) {
          return sendJson(res, 400, { error: 'Please provide your full name (at least 2 characters).' });
        }

        const amountNaira = parseIntegerAmount(body.amountNaira);
        if (
          amountNaira === null ||
          amountNaira < config.minPledgeNaira ||
          amountNaira > config.maxAmountNaira
        ) {
          return sendJson(res, 400, {
            error: `Pledge amount must be a whole number between ₦${config.minPledgeNaira.toLocaleString()} and ₦${config.maxAmountNaira.toLocaleString()}.`
          });
        }

        const emailCheck = normalizeEmail(body.email);
        const phoneCheck = normalizePhone(body.phone);

        if (emailCheck.provided && !emailCheck.valid) {
          return sendJson(res, 400, { error: 'Please provide a valid email address.' });
        }
        if (phoneCheck.provided && !phoneCheck.valid) {
          return sendJson(res, 400, { error: 'Please provide a valid phone number.' });
        }
        if (!emailCheck.valid && !phoneCheck.valid) {
          return sendJson(res, 400, {
            error: 'Please provide either a valid email address or phone number so our team can follow up.'
          });
        }

        const organization = sanitizeText(body.organization, 120);
        const message = sanitizeText(body.message, 500);
        const rawMethod = sanitizeText(body.preferredMethod, 40).toLowerCase();
        const preferredMethod = ALLOWED_PLEDGE_METHODS.has(rawMethod) ? rawMethod : 'bank_transfer';

        const pledge = store.createPledge({
          name,
          email: emailCheck.valid ? emailCheck.value : null,
          phone: phoneCheck.valid ? phoneCheck.value : null,
          organization,
          amountNaira,
          message,
          preferredMethod
        });

        return sendJson(res, 201, {
          status: 'pledged',
          pledge: {
            id: pledge.id,
            reference: pledge.reference,
            name: pledge.name,
            organization: pledge.organization,
            amountNaira: pledge.amountNaira,
            currency: pledge.currency,
            preferredMethod: pledge.preferredMethod,
            status: pledge.status,
            createdAt: pledge.createdAt
          },
          directBank: config.directBank,
          campaign: store.getCampaignSummary(config)
        });
      }

      // =====================================================================
      // 7. UNKNOWN API ROUTES -> 404 JSON
      // =====================================================================
      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { error: 'API endpoint not found.' });
      }

      // =====================================================================
      // 8. STATIC PUBLIC ASSETS
      // =====================================================================
      if (method === 'GET' || method === 'HEAD') {
        return serveStaticFile(req, res, publicDir, pathname);
      }

      return sendJson(res, 405, { error: 'Method not allowed.' });
    } catch (err) {
      const statusCode = err && err.statusCode ? err.statusCode : 500;
      const message =
        statusCode >= 500
          ? 'An unexpected server error occurred. Please try again.'
          : err.message;
      if (statusCode >= 500 && env.NODE_ENV !== 'test') {
        console.error('[fund-locari] Server error:', err);
      }
      return sendJson(res, statusCode, { error: message });
    }
  });

  server.campaignStore = store;
  return server;
}

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 4000;
  const server = createAppServer();
  server.listen(PORT, () => {
    const mode = paystackService.isDemoMode(process.env.PAYSTACK_SECRET_KEY)
      ? 'DEMO MODE'
      : 'LIVE / PAYSTACK MODE';
    console.log(`[fund-locari] Server listening on http://localhost:${PORT} (${mode})`);
  });
}

module.exports = {
  createAppServer,
  loadEnvFile,
  sanitizeText
};

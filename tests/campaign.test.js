const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const campaignConfig = require('../src/config/campaignConfig');
const { createCampaignStore } = require('../src/services/campaignStore');
const paystackService = require('../src/services/paystackService');
const { createAppServer } = require('../src/server');

function makeTempDir(prefix = 'fund-locari-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function removeDirSafe(dirPath) {
  if (dirPath && fs.existsSync(dirPath)) {
    fs.rmSync(dirPath, { recursive: true, force: true });
  }
}

function httpRequest(port, { method = 'GET', path: reqPath = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const rawBody =
      body === null || body === undefined
        ? null
        : typeof body === 'string'
          ? body
          : JSON.stringify(body);

    const finalHeaders = {
      ...(rawBody !== null
        ? {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(rawBody)
          }
        : {}),
      ...headers
    };

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers: finalHeaders
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch (_) {
            // Non-JSON response
          }
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text,
            json
          });
        });
      }
    );

    req.on('error', reject);
    if (rawBody !== null) {
      req.write(rawBody);
    }
    req.end();
  });
}

function startServer(options = {}) {
  return new Promise((resolve, reject) => {
    const server = createAppServer(options);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, port });
    });
    server.on('error', reject);
  });
}

function stopServer(server) {
  return new Promise((resolve) => {
    if (!server) return resolve();
    server.close(() => resolve());
  });
}

// ============================================================================
// 1. CONFIGURATION INTEGRITY TESTS
// ============================================================================
describe('campaignConfig integrity', () => {
  it('has default target of ₦20,000,000, valid limits, and Lagos & Ibadan cities', () => {
    const cfg = campaignConfig.getCampaignConfig({});
    assert.equal(cfg.targetNaira, 20000000);
    assert.equal(cfg.minAmountNaira, 100);
    assert.equal(cfg.maxAmountNaira, 100000000);
    assert.deepEqual(cfg.cities, ['Lagos', 'Ibadan']);
  });

  it('allocations contain 5 items summing to exactly 100% and ₦20,000,000', () => {
    const cfg = campaignConfig.getCampaignConfig({});
    assert.equal(cfg.allocations.length, 5);

    const totalPercentage = cfg.allocations.reduce((sum, item) => sum + item.percentage, 0);
    const totalAmount = cfg.allocations.reduce((sum, item) => sum + item.amountNaira, 0);

    assert.equal(totalPercentage, 100);
    assert.equal(totalAmount, 20000000);

    const expectedLabels = [
      'Marketing & User Growth',
      'WhatsApp Chatbot Scaling',
      'Agent Onboarding & Operations',
      'Property Management',
      'Property Development'
    ];
    assert.deepEqual(
      cfg.allocations.map((a) => a.label),
      expectedLabels
    );
  });

  it('milestones contain 5 sorted tiers hitting ₦20,000,000 with titles and summaries', () => {
    const cfg = campaignConfig.getCampaignConfig({});
    assert.equal(cfg.milestones.length, 5);

    const targets = cfg.milestones.map((m) => m.targetNaira);
    assert.deepEqual(targets, [2000000, 5000000, 10000000, 15000000, 20000000]);

    for (let i = 1; i < targets.length; i++) {
      assert.ok(targets[i] > targets[i - 1], 'Milestones must be strictly ascending');
    }

    for (const milestone of cfg.milestones) {
      assert.ok(milestone.title && milestone.title.length > 5);
      assert.ok(milestone.summary && milestone.summary.length > 10);
    }
  });

  it('respects CAMPAIGN_TARGET_NAIRA environment override', () => {
    const cfg = campaignConfig.getCampaignConfig({ CAMPAIGN_TARGET_NAIRA: '25000000' });
    assert.equal(cfg.targetNaira, 25000000);
    const totalAmount = cfg.allocations.reduce((sum, a) => sum + a.amountNaira, 0);
    assert.equal(totalAmount, 25000000);
  });
});

// ============================================================================
// 2. STORE PERSISTENCE, IDEMPOTENCY & PRIVACY TESTS
// ============================================================================
describe('campaignStore persistence, idempotency, and privacy', () => {
  let tmpDir;
  let storePath;
  const cfg = campaignConfig.getCampaignConfig({});

  beforeEach(() => {
    tmpDir = makeTempDir();
    storePath = path.join(tmpDir, 'campaign-store.json');
  });

  afterEach(() => {
    removeDirSafe(tmpDir);
  });

  it('persists donations atomically across reloads and excludes pending from raisedNaira', () => {
    const store = createCampaignStore(storePath);
    store.createPendingDonation({
      reference: 'LOC-DEMO-001',
      amountNaira: 50000,
      name: 'Adaeze Okafor',
      email: 'adaeze@example.com',
      phone: '08012345678',
      city: 'Lagos',
      message: 'Excited for Locari!',
      isAnonymous: false,
      channel: 'demo'
    });

    assert.ok(fs.existsSync(storePath), 'Store JSON file should exist on disk');

    const reloadedStore = createCampaignStore(storePath);
    const pendingSummary = reloadedStore.getCampaignSummary(cfg);
    assert.equal(pendingSummary.raisedNaira, 0);
    assert.equal(pendingSummary.backerCount, 0);
    assert.equal(pendingSummary.recentSupporters.length, 0);

    const verify1 = reloadedStore.markDonationVerified('LOC-DEMO-001', {
      amountNaira: 50000,
      channel: 'demo'
    });
    assert.equal(verify1.alreadyVerified, false);

    // Idempotent repeat verification MUST NOT double-count
    const verify2 = reloadedStore.markDonationVerified('LOC-DEMO-001', {
      amountNaira: 50000,
      channel: 'demo'
    });
    assert.equal(verify2.alreadyVerified, true);

    const finalStore = createCampaignStore(storePath);
    const summary = finalStore.getCampaignSummary(cfg);
    assert.equal(summary.raisedNaira, 50000);
    assert.equal(summary.backerCount, 1);
    assert.equal(summary.recentSupporters.length, 1);
    assert.equal(summary.recentSupporters[0].name, 'Adaeze Okafor');

    // PII check: email and phone must NEVER appear in campaign summary
    const serialized = JSON.stringify(summary);
    assert.ok(!serialized.includes('adaeze@example.com'));
    assert.ok(!serialized.includes('08012345678'));
  });

  it('masks anonymous supporter names and supports webhook verification without prior pending record', () => {
    const store = createCampaignStore(storePath);

    const res1 = store.markDonationVerified('LOC-FUND-WEBHOOK-1', {
      amountKobo: 250000000, // ₦2,500,000 -> unlocks ₦2M milestone
      currency: 'NGN',
      customerEmail: 'secret.donor@example.com',
      channel: 'bank_transfer',
      metadata: {
        supporter_name: 'Chief Anonymous',
        supporter_phone: '+2348099999999',
        city: 'Ibadan',
        message: 'Keep building!',
        is_anonymous: true
      }
    });

    assert.equal(res1.alreadyVerified, false);
    assert.equal(res1.createdFromWebhook, true);

    // Repeat webhook must be strictly idempotent
    const res2 = store.markDonationVerified('LOC-FUND-WEBHOOK-1', {
      amountKobo: 250000000,
      currency: 'NGN'
    });
    assert.equal(res2.alreadyVerified, true);

    const summary = store.getCampaignSummary(cfg);
    assert.equal(summary.raisedNaira, 2500000);
    assert.equal(summary.backerCount, 1);
    assert.equal(summary.percentComplete, 12.5);
    assert.equal(summary.milestones[0].unlocked, true);
    assert.equal(summary.milestones[0].progressPercent, 100);
    assert.equal(summary.milestones[1].unlocked, false);
    assert.equal(summary.milestones[1].progressPercent, 50);

    // Anonymous name masking & PII stripping
    assert.equal(summary.recentSupporters[0].name, 'Kind Supporter');
    assert.equal(summary.recentSupporters[0].isAnonymous, true);
    const serialized = JSON.stringify(summary);
    assert.ok(!serialized.includes('Chief Anonymous'));
    assert.ok(!serialized.includes('secret.donor@example.com'));
    assert.ok(!serialized.includes('2348099999999'));
  });

  it('records pledges with LOC-PLG reference and updates pledgedNaira without exposing PII', () => {
    const store = createCampaignStore(storePath);
    const pledge = store.createPledge({
      name: 'Tunde Bakare',
      email: 'tunde@company.ng',
      phone: '08033334444',
      organization: 'Ibadan Ventures',
      amountNaira: 1000000,
      message: 'Happy to partner via bank transfer',
      preferredMethod: 'bank_transfer'
    });

    assert.ok(pledge.reference.startsWith('LOC-PLG-'));

    const reloaded = createCampaignStore(storePath);
    const summary = reloaded.getCampaignSummary(cfg);
    assert.equal(summary.pledgedNaira, 1000000);
    assert.equal(summary.pledgeCount, 1);
    assert.equal(summary.raisedNaira, 0);

    const serialized = JSON.stringify(summary);
    assert.ok(!serialized.includes('tunde@company.ng'));
    assert.ok(!serialized.includes('08033334444'));
  });
});

// ============================================================================
// 3. PAYSTACK SERVICE & HMAC SHA-512 TESTS
// ============================================================================
describe('paystackService demo mode and HMAC SHA-512 verification', () => {
  it('detects demo mode for missing or placeholder secret keys', () => {
    assert.equal(paystackService.isDemoMode(''), true);
    assert.equal(paystackService.isDemoMode(undefined), true);
    assert.equal(paystackService.isDemoMode('sk_test_your_secret_key_here'), true);
    assert.equal(paystackService.isDemoMode('sk_test_realkey_1234567890'), false);
    assert.equal(paystackService.isDemoMode('sk_live_realkey_1234567890'), false);
  });

  it('validates HMAC SHA-512 signatures using constant-time comparison', () => {
    const secret = 'sk_test_super_secret_webhook_key_12345';
    const rawPayload = JSON.stringify({
      event: 'charge.success',
      data: { reference: 'LOC-FUND-123', amount: 500000 }
    });
    const validSig = crypto.createHmac('sha512', secret).update(rawPayload).digest('hex');

    assert.equal(paystackService.verifyWebhookSignature(rawPayload, validSig, secret), true);
    assert.equal(
      paystackService.verifyWebhookSignature(rawPayload, validSig.toUpperCase(), secret),
      true
    );
    assert.equal(paystackService.verifyWebhookSignature(rawPayload, 'invalid_sig', secret), false);
    assert.equal(
      paystackService.verifyWebhookSignature(`${rawPayload} `, validSig, secret),
      false
    );
    assert.equal(paystackService.verifyWebhookSignature(rawPayload, '', secret), false);
    assert.equal(paystackService.verifyWebhookSignature(rawPayload, validSig, ''), false);
  });

  it('enforces donation amount boundaries in initializeDonation', async () => {
    await assert.rejects(
      () =>
        paystackService.initializeDonation({
          amountNaira: 50,
          email: 'user@example.com',
          secretKey: ''
        }),
      /whole number between/i
    );

    await assert.rejects(
      () =>
        paystackService.initializeDonation({
          amountNaira: 100000001,
          email: 'user@example.com',
          secretKey: ''
        }),
      /whole number between/i
    );

    const demoResult = await paystackService.initializeDonation({
      amountNaira: 15000,
      email: 'user@example.com',
      secretKey: 'sk_test_your_secret_key_here'
    });
    assert.equal(demoResult.demoMode, true);
    assert.ok(demoResult.reference.startsWith('LOC-DEMO-'));
    assert.equal(demoResult.amountNaira, 15000);
    assert.equal(demoResult.amountKobo, 1500000);
    assert.equal(demoResult.authorizationUrl, null);
  });
});

// ============================================================================
// 4. FULL HTTP LIFECYCLE TESTS (DEMO MODE, WEBHOOKS, PLEDGES, SECURITY)
// ============================================================================
describe('HTTP API lifecycle (Demo Mode + Webhooks + Pledges + Static Security)', () => {
  let tmpDir;
  let storePath;
  let publicDir;
  let demoServer;
  let demoPort;

  beforeEach(async () => {
    tmpDir = makeTempDir();
    storePath = path.join(tmpDir, 'campaign-store.json');
    publicDir = path.join(tmpDir, 'public');
    fs.mkdirSync(publicDir, { recursive: true });
    fs.writeFileSync(path.join(publicDir, 'index.html'), '<h1>Fund Locari Test Page</h1>', 'utf8');

    const started = await startServer({
      storePath,
      publicDir,
      env: {
        NODE_ENV: 'test',
        CAMPAIGN_TARGET_NAIRA: '20000000',
        PAYSTACK_SECRET_KEY: 'sk_test_your_secret_key_here',
        PAYSTACK_PUBLIC_KEY: 'pk_test_your_public_key_here',
        DIRECT_BANK_NAME: 'Test Bank',
        DIRECT_BANK_ACCOUNT_NAME: 'Locari Digital Services',
        DIRECT_BANK_ACCOUNT_NUMBER: '0123456789'
      }
    });
    demoServer = started.server;
    demoPort = started.port;
  });

  afterEach(async () => {
    await stopServer(demoServer);
    removeDirSafe(tmpDir);
  });

  it('serves /health, /api/campaign, static index.html, and blocks path traversal & unknown /api/*', async () => {
    const health = await httpRequest(demoPort, { path: '/health' });
    assert.equal(health.status, 200);
    assert.equal(health.json.status, 'ok');
    assert.equal(health.json.demoMode, true);

    const campaign = await httpRequest(demoPort, { path: '/api/campaign' });
    assert.equal(campaign.status, 200);
    assert.equal(campaign.json.targetNaira, 20000000);
    assert.equal(campaign.json.raisedNaira, 0);
    assert.equal(campaign.json.demoMode, true);
    assert.equal(campaign.json.allocations.length, 5);
    assert.equal(campaign.json.milestones.length, 5);

    const indexRes = await httpRequest(demoPort, { path: '/' });
    assert.equal(indexRes.status, 200);
    assert.ok(indexRes.text.includes('Fund Locari Test Page'));

    const traversal = await httpRequest(demoPort, { path: '/..%2F..%2Fpackage.json' });
    assert.ok(traversal.status === 403 || traversal.status === 404);
    assert.ok(!traversal.text.includes('"fund-locari"'));

    const unknownApi = await httpRequest(demoPort, { path: '/api/does-not-exist' });
    assert.equal(unknownApi.status, 404);
    assert.ok(unknownApi.json && unknownApi.json.error);
  });

  it('validates donation initialization inputs and completes full demo donation verification idempotently', async () => {
    // Reject < ₦100
    const tooLow = await httpRequest(demoPort, {
      method: 'POST',
      path: '/api/donations/initialize',
      body: { amountNaira: 50, email: 'low@example.com' }
    });
    assert.equal(tooLow.status, 400);

    // Reject > ₦100,000,000
    const tooHigh = await httpRequest(demoPort, {
      method: 'POST',
      path: '/api/donations/initialize',
      body: { amountNaira: 100000001, email: 'high@example.com' }
    });
    assert.equal(tooHigh.status, 400);

    // Reject missing both email and phone
    const noContact = await httpRequest(demoPort, {
      method: 'POST',
      path: '/api/donations/initialize',
      body: { amountNaira: 5000, name: 'No Contact' }
    });
    assert.equal(noContact.status, 400);

    // Valid demo initialization with phone-only (generates guest email cleanly)
    const initPhoneOnly = await httpRequest(demoPort, {
      method: 'POST',
      path: '/api/donations/initialize',
      body: {
        amountNaira: 25000,
        name: 'Chidi <script>alert(1)</script> Nwosu',
        phone: '+234 802 555 1212',
        city: 'Lagos',
        message: 'Proud to back verified housing!',
        isAnonymous: false
      }
    });
    assert.equal(initPhoneOnly.status, 200);
    assert.equal(initPhoneOnly.json.demoMode, true);
    assert.ok(initPhoneOnly.json.reference.startsWith('LOC-DEMO-'));

    // Verify demo donation
    const verify1 = await httpRequest(demoPort, {
      method: 'POST',
      path: '/api/donations/verify',
      body: { reference: initPhoneOnly.json.reference }
    });
    assert.equal(verify1.status, 200);
    assert.equal(verify1.json.verified, true);
    assert.equal(verify1.json.alreadyVerified, false);
    assert.equal(verify1.json.campaign.raisedNaira, 25000);
    assert.equal(verify1.json.campaign.backerCount, 1);
    assert.ok(!verify1.json.donation.name.includes('<script>'));

    // Re-verify same reference -> idempotent, no double counting
    const verify2 = await httpRequest(demoPort, {
      method: 'POST',
      path: '/api/donations/verify',
      body: { reference: initPhoneOnly.json.reference }
    });
    assert.equal(verify2.status, 200);
    assert.equal(verify2.json.alreadyVerified, true);
    assert.equal(verify2.json.campaign.raisedNaira, 25000);
    assert.equal(verify2.json.campaign.backerCount, 1);

    // Anonymous demo donation
    const initAnon = await httpRequest(demoPort, {
      method: 'POST',
      path: '/api/donations/initialize',
      body: {
        amountNaira: 75000,
        name: 'Hidden Benefactor',
        email: 'hidden@example.com',
        city: 'Ibadan',
        isAnonymous: true
      }
    });
    assert.equal(initAnon.status, 200);

    const verifyAnon = await httpRequest(demoPort, {
      method: 'POST',
      path: '/api/donations/verify',
      body: { reference: initAnon.json.reference }
    });
    assert.equal(verifyAnon.status, 200);
    assert.equal(verifyAnon.json.campaign.raisedNaira, 100000);
    assert.equal(verifyAnon.json.campaign.backerCount, 2);

    // Check /api/campaign leaks no PII and masks anonymous name
    const campaignRes = await httpRequest(demoPort, { path: '/api/campaign' });
    assert.equal(campaignRes.status, 200);
    assert.equal(campaignRes.json.raisedNaira, 100000);
    assert.equal(campaignRes.json.backerCount, 2);
    assert.ok(!campaignRes.text.includes('hidden@example.com'));
    assert.ok(!campaignRes.text.includes('Hidden Benefactor'));
    assert.ok(!campaignRes.text.includes('802 555 1212'));
    assert.ok(
      campaignRes.json.recentSupporters.some((s) => s.name === 'Kind Supporter' && s.isAnonymous)
    );
  });

  it('validates and records high-value pledges via POST /api/pledges', async () => {
    const tooSmallPledge = await httpRequest(demoPort, {
      method: 'POST',
      path: '/api/pledges',
      body: {
        name: 'Sola Adeyemi',
        email: 'sola@example.com',
        amountNaira: 50000
      }
    });
    assert.equal(tooSmallPledge.status, 400);

    const validPledge = await httpRequest(demoPort, {
      method: 'POST',
      path: '/api/pledges',
      body: {
        name: 'Sola Adeyemi',
        email: 'sola@example.com',
        phone: '08077778888',
        organization: 'Lagos PropTech Angels',
        amountNaira: 500000,
        message: 'Wiring on Monday',
        preferredMethod: 'bank_transfer'
      }
    });
    assert.equal(validPledge.status, 201);
    assert.equal(validPledge.json.status, 'pledged');
    assert.ok(validPledge.json.pledge.reference.startsWith('LOC-PLG-'));
    assert.equal(validPledge.json.directBank.accountNumber, '0123456789');
    assert.equal(validPledge.json.campaign.pledgedNaira, 500000);
    assert.equal(validPledge.json.campaign.pledgeCount, 1);

    const campaignRes = await httpRequest(demoPort, { path: '/api/campaign' });
    assert.ok(!campaignRes.text.includes('sola@example.com'));
    assert.ok(!campaignRes.text.includes('08077778888'));
  });

  it('enforces HMAC SHA-512 on /webhook/paystack when live/test secret key is configured and processes idempotently', async () => {
    const liveSecret = 'sk_test_configured_real_secret_key_999';
    const liveStorePath = path.join(tmpDir, 'live-store.json');
    const { server: liveServer, port: livePort } = await startServer({
      storePath: liveStorePath,
      publicDir,
      env: {
        NODE_ENV: 'test',
        CAMPAIGN_TARGET_NAIRA: '20000000',
        PAYSTACK_SECRET_KEY: liveSecret,
        PAYSTACK_PUBLIC_KEY: 'pk_test_configured_public_key_999'
      }
    });

    try {
      const payload = {
        event: 'charge.success',
        data: {
          id: 987654321,
          status: 'success',
          reference: 'LOC-FUND-LIVE-001',
          amount: 10000000, // ₦100,000 in kobo
          currency: 'NGN',
          channel: 'card',
          gateway_response: 'Approved',
          paid_at: '2026-11-26T15:30:00.000Z',
          customer: { email: 'livebacker@example.com' },
          metadata: {
            supporter_name: 'Ngozi Eze',
            city: 'Lagos',
            message: 'Go Locari!',
            is_anonymous: false
          }
        }
      };
      const rawPayload = JSON.stringify(payload);

      // 1. Missing signature -> 401
      const noSig = await httpRequest(livePort, {
        method: 'POST',
        path: '/webhook/paystack',
        body: rawPayload
      });
      assert.equal(noSig.status, 401);

      // 2. Invalid signature -> 401
      const badSig = await httpRequest(livePort, {
        method: 'POST',
        path: '/webhook/paystack',
        headers: { 'x-paystack-signature': 'deadbeef1234567890' },
        body: rawPayload
      });
      assert.equal(badSig.status, 401);

      // 3. Valid HMAC SHA-512 signature -> 200 and credits campaign
      const validSig = crypto.createHmac('sha512', liveSecret).update(rawPayload).digest('hex');
      const ok1 = await httpRequest(livePort, {
        method: 'POST',
        path: '/webhook/paystack',
        headers: { 'x-paystack-signature': validSig },
        body: rawPayload
      });
      assert.equal(ok1.status, 200);
      assert.equal(ok1.json.processed, true);
      assert.equal(ok1.json.alreadyVerified, false);

      // 4. Duplicate webhook with same valid signature -> 200 & idempotent (never double-counted)
      const ok2 = await httpRequest(livePort, {
        method: 'POST',
        path: '/webhook/paystack',
        headers: { 'x-paystack-signature': validSig },
        body: rawPayload
      });
      assert.equal(ok2.status, 200);
      assert.equal(ok2.json.alreadyVerified, true);

      const campaign = await httpRequest(livePort, { path: '/api/campaign' });
      assert.equal(campaign.status, 200);
      assert.equal(campaign.json.demoMode, false);
      assert.equal(campaign.json.paystackPublicKey, 'pk_test_configured_public_key_999');
      assert.equal(campaign.json.raisedNaira, 100000);
      assert.equal(campaign.json.backerCount, 1);
      assert.equal(campaign.json.recentSupporters[0].name, 'Ngozi Eze');
      assert.ok(!campaign.text.includes('livebacker@example.com'));

      // 5. Ignored event with valid signature returns 200
      const ignoredBody = JSON.stringify({ event: 'charge.failed', data: { reference: 'LOC-FAIL-1' } });
      const ignoredSig = crypto.createHmac('sha512', liveSecret).update(ignoredBody).digest('hex');
      const ignoredRes = await httpRequest(livePort, {
        method: 'POST',
        path: '/webhook/paystack',
        headers: { 'x-paystack-signature': ignoredSig },
        body: ignoredBody
      });
      assert.equal(ignoredRes.status, 200);
      assert.equal(ignoredRes.json.ignored, true);
    } finally {
      await stopServer(liveServer);
    }
  });
});

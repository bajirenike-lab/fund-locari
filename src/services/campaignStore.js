const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_STORE_PATH = path.resolve(__dirname, '../../data/campaign-store.json');
const MAX_RECENT_SUPPORTERS = 30;
const MAX_WEBHOOK_EVENTS = 500;

function createEmptyState() {
  return {
    donations: [],
    pledges: [],
    webhookEvents: [],
    updatedAt: null
  };
}

function sanitizePublicDonation(donation) {
  if (!donation) return null;
  const isAnonymous = Boolean(donation.isAnonymous);
  return {
    id: donation.id,
    reference: donation.reference,
    name: isAnonymous ? 'Kind Supporter' : (donation.name || 'Kind Supporter'),
    isAnonymous,
    amountNaira: donation.amountNaira,
    currency: donation.currency || 'NGN',
    city: donation.city || null,
    message: donation.message || '',
    channel: donation.paystackChannel || donation.channel || 'paystack',
    status: donation.status,
    demoMode: Boolean(donation.demoMode),
    paidAt: donation.paidAt || donation.verifiedAt || donation.createdAt
  };
}

class CampaignStore {
  constructor(filePath = DEFAULT_STORE_PATH) {
    this.filePath = path.resolve(filePath);
    this.state = this._loadFromDisk();
  }

  _ensureDirectory() {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  _loadFromDisk() {
    try {
      if (!fs.existsSync(this.filePath)) {
        return createEmptyState();
      }
      const raw = fs.readFileSync(this.filePath, 'utf8');
      if (!raw || !raw.trim()) {
        return createEmptyState();
      }
      const parsed = JSON.parse(raw);
      return {
        donations: Array.isArray(parsed.donations) ? parsed.donations : [],
        pledges: Array.isArray(parsed.pledges) ? parsed.pledges : [],
        webhookEvents: Array.isArray(parsed.webhookEvents) ? parsed.webhookEvents : [],
        updatedAt: parsed.updatedAt || null
      };
    } catch (err) {
      throw new Error(`Failed to load campaign store at ${this.filePath}: ${err.message}`);
    }
  }

  _persistAtomic() {
    this._ensureDirectory();
    this.state.updatedAt = new Date().toISOString();
    const serialized = JSON.stringify(this.state, null, 2);
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;

    try {
      fs.writeFileSync(tmpPath, serialized, 'utf8');
      fs.renameSync(tmpPath, this.filePath);
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) {
          fs.unlinkSync(tmpPath);
        }
      } catch (_) {
        // Ignore cleanup errors
      }
      throw err;
    }
  }

  reload() {
    this.state = this._loadFromDisk();
    return this.state;
  }

  getDonationByReference(reference) {
    if (!reference) return null;
    return this.state.donations.find((d) => d.reference === reference) || null;
  }

  createPendingDonation({
    reference,
    amountNaira,
    name = 'Kind Supporter',
    email = null,
    phone = null,
    city = null,
    message = '',
    isAnonymous = false,
    channel = 'paystack'
  }) {
    if (!reference || typeof reference !== 'string') {
      throw new Error('Donation reference is required.');
    }

    const existing = this.getDonationByReference(reference);
    if (existing) {
      return existing;
    }

    const numericAmount = Math.round(Number(amountNaira));
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      throw new Error('Donation amountNaira must be a positive number.');
    }

    const now = new Date().toISOString();
    const donation = {
      id: `don_${crypto.randomBytes(6).toString('hex')}`,
      reference,
      amountNaira: numericAmount,
      amountKobo: numericAmount * 100,
      currency: 'NGN',
      name: (name && String(name).trim()) || 'Kind Supporter',
      email: email || null,
      phone: phone || null,
      city: city || null,
      message: message || '',
      isAnonymous: Boolean(isAnonymous),
      channel: channel || 'paystack',
      paystackChannel: null,
      status: 'pending',
      demoMode: channel === 'demo' || reference.startsWith('LOC-DEMO-'),
      gatewayResponse: null,
      createdAt: now,
      verifiedAt: null,
      paidAt: null
    };

    this.state.donations.push(donation);
    this._persistAtomic();
    return donation;
  }

  markDonationVerified(reference, verificationData = {}) {
    if (!reference || typeof reference !== 'string') {
      throw new Error('Transaction reference is required to verify a donation.');
    }

    const existing = this.getDonationByReference(reference);
    if (existing && existing.status === 'verified') {
      return {
        alreadyVerified: true,
        donation: existing
      };
    }

    const now = new Date().toISOString();
    const metadata = (verificationData && verificationData.metadata) || {};

    let verifiedAmountNaira = null;
    if (
      verificationData.amountNaira !== undefined &&
      verificationData.amountNaira !== null &&
      Number.isFinite(Number(verificationData.amountNaira)) &&
      Number(verificationData.amountNaira) > 0
    ) {
      verifiedAmountNaira = Math.round(Number(verificationData.amountNaira));
    } else if (
      verificationData.amountKobo !== undefined &&
      verificationData.amountKobo !== null &&
      Number.isFinite(Number(verificationData.amountKobo)) &&
      Number(verificationData.amountKobo) > 0
    ) {
      verifiedAmountNaira = Math.round(Number(verificationData.amountKobo) / 100);
    }

    if (existing) {
      existing.status = 'verified';
      existing.verifiedAt = now;
      existing.paidAt = verificationData.paidAt || now;
      existing.paystackChannel = verificationData.channel || existing.paystackChannel || existing.channel;
      existing.gatewayResponse = verificationData.gatewayResponse || existing.gatewayResponse || 'Approved';

      if (verifiedAmountNaira !== null) {
        existing.amountNaira = verifiedAmountNaira;
        existing.amountKobo = verifiedAmountNaira * 100;
      }

      if (!existing.email && verificationData.customerEmail) {
        existing.email = verificationData.customerEmail;
      }

      this._persistAtomic();
      return {
        alreadyVerified: false,
        donation: existing
      };
    }

    if (verifiedAmountNaira === null) {
      throw new Error('Verified donation amount is required when creating a donation from webhook.');
    }

    const isAnonymous = Boolean(
      verificationData.isAnonymous !== undefined
        ? verificationData.isAnonymous
        : metadata.is_anonymous
    );

    const supporterName =
      verificationData.name ||
      metadata.supporter_name ||
      metadata.name ||
      'Kind Supporter';

    const newDonation = {
      id: `don_${crypto.randomBytes(6).toString('hex')}`,
      reference,
      amountNaira: verifiedAmountNaira,
      amountKobo: verifiedAmountNaira * 100,
      currency: verificationData.currency || 'NGN',
      name: String(supporterName).trim() || 'Kind Supporter',
      email: verificationData.customerEmail || verificationData.email || null,
      phone: verificationData.phone || metadata.supporter_phone || null,
      city: verificationData.city || metadata.city || null,
      message: verificationData.message || metadata.message || '',
      isAnonymous,
      channel: verificationData.channel || 'paystack_webhook',
      paystackChannel: verificationData.channel || 'paystack',
      status: 'verified',
      demoMode: Boolean(verificationData.demoMode || reference.startsWith('LOC-DEMO-')),
      gatewayResponse: verificationData.gatewayResponse || 'Approved via webhook',
      createdAt: now,
      verifiedAt: now,
      paidAt: verificationData.paidAt || now
    };

    this.state.donations.push(newDonation);
    this._persistAtomic();

    return {
      alreadyVerified: false,
      createdFromWebhook: true,
      donation: newDonation
    };
  }

  recordWebhookEvent({ event, reference = null, eventId = null, status = 'processed' }) {
    const key = eventId || `${event || 'unknown'}:${reference || 'none'}`;
    const alreadyLogged = this.state.webhookEvents.some((e) => e.key === key);
    if (alreadyLogged) {
      return { duplicate: true };
    }

    const entry = {
      key,
      event: event || 'unknown',
      reference,
      status,
      receivedAt: new Date().toISOString()
    };

    this.state.webhookEvents.push(entry);
    if (this.state.webhookEvents.length > MAX_WEBHOOK_EVENTS) {
      this.state.webhookEvents = this.state.webhookEvents.slice(-MAX_WEBHOOK_EVENTS);
    }

    this._persistAtomic();
    return { duplicate: false, entry };
  }

  createPledge({
    name,
    email = null,
    phone = null,
    organization = '',
    amountNaira,
    message = '',
    preferredMethod = 'bank_transfer'
  }) {
    const numericAmount = Math.round(Number(amountNaira));
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      throw new Error('Pledge amountNaira must be a positive number.');
    }

    const reference = `LOC-PLG-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const now = new Date().toISOString();

    const pledge = {
      id: `plg_${crypto.randomBytes(6).toString('hex')}`,
      reference,
      name: String(name || '').trim(),
      email: email || null,
      phone: phone || null,
      organization: organization ? String(organization).trim() : '',
      amountNaira: numericAmount,
      currency: 'NGN',
      message: message ? String(message).trim() : '',
      preferredMethod: preferredMethod || 'bank_transfer',
      status: 'pledged',
      createdAt: now
    };

    this.state.pledges.push(pledge);
    this._persistAtomic();
    return pledge;
  }

  getCampaignSummary(config) {
    const verifiedDonations = this.state.donations.filter((d) => d.status === 'verified');
    const raisedNaira = verifiedDonations.reduce((sum, d) => sum + Number(d.amountNaira || 0), 0);
    const pledgedNaira = this.state.pledges.reduce((sum, p) => sum + Number(p.amountNaira || 0), 0);
    const backerCount = verifiedDonations.length;
    const pledgeCount = this.state.pledges.length;
    const targetNaira = Number(config.targetNaira) || 20000000;
    const remainingNaira = Math.max(0, targetNaira - raisedNaira);
    const rawPercent = targetNaira > 0 ? (raisedNaira / targetNaira) * 100 : 0;
    const percentComplete = Number(Math.min(100, rawPercent).toFixed(2));
    const fundedPercent = Number(rawPercent.toFixed(2));

    const milestones = (config.milestones || []).map((m) => {
      const mTarget = Number(m.targetNaira) || 1;
      const progressPercent = Number(Math.min(100, (raisedNaira / mTarget) * 100).toFixed(2));
      return {
        ...m,
        unlocked: raisedNaira >= mTarget,
        progressPercent
      };
    });

    const recentSupporters = [...verifiedDonations]
      .sort((a, b) => {
        const timeA = Date.parse(a.verifiedAt || a.paidAt || a.createdAt || 0) || 0;
        const timeB = Date.parse(b.verifiedAt || b.paidAt || b.createdAt || 0) || 0;
        return timeB - timeA;
      })
      .slice(0, MAX_RECENT_SUPPORTERS)
      .map(sanitizePublicDonation);

    return {
      campaignTitle: config.campaignTitle,
      campaignTagline: config.campaignTagline,
      publicUrl: config.publicUrl,
      currency: config.currency || 'NGN',
      currencySymbol: config.currencySymbol || '₦',
      targetNaira,
      raisedNaira,
      pledgedNaira,
      combinedCommittedNaira: raisedNaira + pledgedNaira,
      remainingNaira,
      backerCount,
      pledgeCount,
      percentComplete,
      fundedPercent,
      minAmountNaira: config.minAmountNaira,
      maxAmountNaira: config.maxAmountNaira,
      minPledgeNaira: config.minPledgeNaira,
      presetAmountsNaira: config.presetAmountsNaira,
      cities: config.cities,
      allocations: config.allocations,
      milestones,
      recentSupporters,
      directBank: config.directBank,
      founderContact: config.founderContact,
      updatedAt: this.state.updatedAt
    };
  }
}

function createCampaignStore(filePath = DEFAULT_STORE_PATH) {
  return new CampaignStore(filePath);
}

module.exports = {
  CampaignStore,
  createCampaignStore,
  sanitizePublicDonation,
  DEFAULT_STORE_PATH
};

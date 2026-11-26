/* ==========================================================================
   fund.locari.africa — Interactive Client Controller
   ========================================================================== */

(function () {
  'use strict';

  const SHARE_URL = 'https://fund.locari.africa';

  const ALLOCATION_COLORS = ['#09090B', '#FAAB05', '#D97706', '#16A34A', '#3F3F46'];

  const TIER_MICRO_COPY = [
    { min: 100000000, text: 'Foundational Partner: Anchors Locari affordable housing projects and nationwide access across Nigeria.' },
    { min: 5000000, text: 'Housing Access Partner: Co-funds expansion into new cities and direct management of quality rentals.' },
    { min: 1000000, text: 'City-Builder Partner: Powers verified listings, roommate matching, and local agent onboarding across a full cluster.' },
    { min: 100000, text: 'Helps verify listings across an entire neighbourhood so hundreds of renters stop wasting inspection fees.' },
    { min: 10000, text: 'Helps onboard and train one trusted local partner agent in Lagos or Ibadan.' },
    { min: 2000, text: 'Helps verify a real apartment on our map with honest details and upfront pricing.' },
    { min: 1000, text: 'Helps fund a live video inspection so nobody wastes transport chasing a fake or taken apartment.' },
    { min: 500, text: 'Powers instant WhatsApp housing searches and map alerts for 10 active renters.' },
    { min: 100, text: 'Every ₦100 counts. When everyday people back this together, we fix housing access for good.' }
  ];

  const WHATSAPP_SCENARIOS = {
    renter: [
      {
        from: 'user',
        time: '10:14 AM',
        html: 'Hi Locari, I need a clean self-contain around Bodija or UI in Ibadan. My budget is around ₦200k. I am also fine splitting a 2-bedroom with a neat roommate.'
      },
      {
        from: 'bot',
        time: '10:14 AM',
        html: 'We have 2 verified options live on the map right now:<br><br><strong>1. Self-contain, Old Bodija</strong>: ₦190k/yr rent (plus standard agent &amp; agreement fees shown upfront). The current tenant is moving out next month.<br><strong>2. 2-Bed Share, Ashi</strong>: ₦165k each, matched with Tosin (26, remote designer).<br><br>Reply <strong>1</strong> or <strong>2</strong> for the map pin or a live video tour.'
      },
      {
        from: 'user',
        time: '10:15 AM',
        html: '1 please! I am still in Lagos till Friday. Can I inspect it on live video today?'
      },
      {
        from: 'bot',
        time: '10:15 AM',
        html: 'Yes! Verified partner agent <strong>Mr. Kehinde</strong> is available at <strong>4:00 PM today</strong> for a live video walkthrough. You can ask him to turn on the taps, check the walls, and show you the street outside without leaving Lagos.'
      }
    ],
    movingout: [
      {
        from: 'user',
        time: '2:08 PM',
        html: 'Hi Locari, I am moving out of my 1-bedroom flat in Akobo, Ibadan next month. My landlord is good and the house is clean. I want to help someone else get it easily.'
      },
      {
        from: 'bot',
        time: '2:08 PM',
        html: 'Thank you for helping another renter avoid the usual stress! Send your street pin and 3 quick photos here, and we will verify with your landlord or agent so the next tenant sees honest details upfront.'
      },
      {
        from: 'user',
        time: '2:10 PM',
        html: 'Sent! Rent is ₦200k/yr, steady water, and good light in the area.'
      },
      {
        from: 'bot',
        time: '2:11 PM',
        html: 'Verified and live on the map! <strong>14 people</strong> searching Akobo right now have been alerted so the right tenant can inspect it smoothly before you move out.'
      }
    ],
    roomie: [
      {
        from: 'user',
        time: '6:22 PM',
        html: 'Rent in Yaba, Lagos is heavy alone. Can Locari help me split a verified 2-bedroom flat with someone neat and respectful?'
      },
      {
        from: 'bot',
        time: '6:22 PM',
        html: 'Yes! We matched you with <strong>2 verified roommates</strong> in your budget (₦350k to ₦450k each), non-smoking, remote/hybrid work:<br><br>• <strong>Damilola (27, Product Analyst)</strong> already spotted a verified 2-bed near Sabo.<br>• <strong>Kelechi (25, Software Engineer)</strong> is ready to inspect this weekend.'
      },
      {
        from: 'user',
        time: '6:23 PM',
        html: 'Can we do a quick live video call with Damilola and see the flat together before paying?'
      },
      {
        from: 'bot',
        time: '6:23 PM',
        html: 'Sure! We will schedule a 3-way live video inspection with Damilola and our partner agent tomorrow at 11:00 AM. Everything stays clear before anyone pays.'
      }
    ]
  };

  let campaignState = null;
  let pendingDemoDonation = null;

  function formatNaira(amount) {
    const num = Number(amount) || 0;
    return '₦' + Math.round(num).toLocaleString('en-NG');
  }

  function formatShortNaira(amount) {
    const num = Number(amount) || 0;
    if (num >= 1000000) {
      const m = num / 1000000;
      return '₦' + (Number.isInteger(m) ? m : m.toFixed(1)) + 'M';
    }
    if (num >= 1000) {
      const k = num / 1000;
      return '₦' + (Number.isInteger(k) ? k : k.toFixed(1)) + 'k';
    }
    return formatNaira(num);
  }

  function getImpactCopy(amount) {
    const val = Number(amount) || 0;
    for (const tier of TIER_MICRO_COPY) {
      if (val >= tier.min) return tier.text;
    }
    return TIER_MICRO_COPY[TIER_MICRO_COPY.length - 1].text;
  }

  function escapeText(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : String(str);
    return div.innerHTML;
  }

  function timeAgo(isoDate) {
    if (!isoDate) return 'Just now';
    const diffSec = Math.max(0, Math.floor((Date.now() - new Date(isoDate).getTime()) / 1000));
    if (diffSec < 60) return 'Just now';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    return `${Math.floor(diffSec / 86400)}d ago`;
  }

  async function loadCampaign() {
    try {
      const res = await fetch('/api/campaign', { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('Failed to load campaign');
      const data = await res.json();
      campaignState = data;
      renderCampaign(data);
    } catch (err) {
      console.error('[LocariFund] Campaign fetch error:', err);
    }
  }

  function renderCampaign(data) {
    const target = data.targetNaira || 20000000;
    const raised = data.raisedNaira || 0;
    const pledged = data.pledgedNaira || 0;
    const backers = data.backerCount || 0;
    const pct = Math.min(100, Number(data.percentComplete || 0));

    const elRaised = document.getElementById('hero-raised');
    const elTarget = document.getElementById('hero-target');
    const elPct = document.getElementById('hero-percent');
    const elBackers = document.getElementById('hero-backers');
    const elBar = document.getElementById('hero-progress-fill');
    const elBarWrap = document.getElementById('hero-progress-bar-wrap');
    const elMobileRaised = document.getElementById('mobile-raised');
    const elPledgedWrap = document.getElementById('hero-pledged-wrap');
    const elPledged = document.getElementById('hero-pledged');

    if (elRaised) elRaised.textContent = formatNaira(raised);
    if (elTarget) elTarget.textContent = formatNaira(target);
    if (elPct) elPct.textContent = `${pct < 1 && pct > 0 ? pct.toFixed(1) : Math.round(pct)}%`;
    if (elBackers) elBackers.textContent = backers.toLocaleString('en-NG');
    if (elBar) elBar.style.width = `${Math.max(pct, raised > 0 ? 2 : 0)}%`;
    if (elBarWrap) elBarWrap.setAttribute('aria-valuenow', String(Math.round(pct)));
    if (elMobileRaised) elMobileRaised.textContent = formatNaira(raised);

    if (elPledgedWrap && elPledged) {
      if (pledged > 0) {
        elPledged.textContent = formatNaira(pledged);
        elPledgedWrap.hidden = false;
      } else {
        elPledgedWrap.hidden = true;
      }
    }

    const demoBanner = document.getElementById('demo-mode-banner');
    if (demoBanner) {
      demoBanner.hidden = !(data.demoMode || data.isDemoMode);
    }

    renderAllocations(data.allocations || []);
    renderMilestones(data.milestones || [], raised);
    renderSupporters(data.recentSupporters || []);
  }

  function renderAllocations(allocations) {
    const barEl = document.getElementById('allocation-stacked-bar');
    const legendEl = document.getElementById('allocation-legend');
    const gridEl = document.getElementById('allocation-grid');
    if (!barEl || !legendEl || !gridEl) return;

    barEl.innerHTML = '';
    legendEl.innerHTML = '';
    gridEl.innerHTML = '';

    allocations.forEach((item, idx) => {
      const color = ALLOCATION_COLORS[idx % ALLOCATION_COLORS.length];
      const pct = item.percentage ?? item.percent ?? 0;

      const seg = document.createElement('div');
      seg.className = 'alloc-segment';
      seg.style.width = `${pct}%`;
      seg.style.background = color;
      seg.title = `${item.label}: ${formatNaira(item.amountNaira)} (${pct}%)`;
      barEl.appendChild(seg);

      const leg = document.createElement('div');
      leg.className = 'legend-item';
      leg.innerHTML = `<span class="legend-swatch" style="background:${color}"></span><span>${escapeText(item.label)} (${pct}%)</span>`;
      legendEl.appendChild(leg);

      const card = document.createElement('article');
      card.className = 'alloc-card';
      card.innerHTML = `
        <div class="alloc-card-top">
          <div class="alloc-amount">${formatNaira(item.amountNaira)}</div>
          <span class="alloc-percent" style="border-left: 4px solid ${color}">${pct}%</span>
        </div>
        <h3 class="alloc-title font-headline">${escapeText(item.label)}</h3>
        <p class="alloc-desc">${escapeText(item.description)}</p>
      `;
      gridEl.appendChild(card);
    });
  }

  function renderMilestones(milestones, raisedNaira) {
    const wrap = document.getElementById('milestones-timeline');
    if (!wrap) return;
    wrap.innerHTML = '';

    let foundActive = false;

    milestones.forEach((m, index) => {
      const unlocked = Boolean(m.unlocked) || raisedNaira >= m.targetNaira;
      let statusLabel = 'Upcoming';
      let statusClass = 'status-upcoming';

      if (unlocked) {
        statusLabel = 'Unlocked ✓';
        statusClass = 'status-unlocked';
      } else if (!foundActive) {
        foundActive = true;
        statusLabel = 'Next Goal';
        statusClass = 'status-active';
      }

      const progressPct = Math.min(100, Math.round((raisedNaira / m.targetNaira) * 100));

      const card = document.createElement('article');
      card.className = `milestone-card${unlocked ? ' unlocked' : ''}`;
      card.innerHTML = `
        <div class="milestone-target-col">
          <div class="milestone-amount">${formatShortNaira(m.targetNaira)}</div>
          <span class="milestone-status ${statusClass}">${statusLabel}</span>
        </div>
        <div class="milestone-body">
          <h3 class="font-headline">Milestone ${index + 1}: ${escapeText(m.title)}</h3>
          <p>${escapeText(m.summary)}</p>
          <div class="milestone-mini-bar" aria-hidden="true">
            <div class="milestone-mini-fill" style="width:${progressPct}%"></div>
          </div>
        </div>
      `;
      wrap.appendChild(card);
    });
  }

  function renderSupporters(supporters) {
    const list = document.getElementById('supporter-list');
    if (!list) return;

    if (!supporters.length) {
      list.innerHTML = `
        <div class="supporter-empty">
          <strong>Be among our first founding backers.</strong>
          Every contribution, starting from ₦100, appears here once Paystack verifies it.
        </div>
      `;
      return;
    }

    list.innerHTML = '';
    supporters.slice(0, 12).forEach((s) => {
      const displayName = s.name || 'Kind Supporter';
      const initial = displayName.trim().charAt(0).toUpperCase() || 'L';
      const cityPart = s.city ? `${escapeText(s.city)} • ` : '';

      const item = document.createElement('div');
      item.className = 'supporter-item';
      item.innerHTML = `
        <div class="supporter-left">
          <div class="supporter-avatar" aria-hidden="true">${escapeText(initial)}</div>
          <div class="supporter-info">
            <div class="supporter-name">${escapeText(displayName)}</div>
            <div class="supporter-meta">${cityPart}${escapeText(timeAgo(s.paidAt || s.verifiedAt || s.createdAt))}</div>
            ${s.message ? `<p class="supporter-msg">“${escapeText(s.message)}”</p>` : ''}
          </div>
        </div>
        <div class="supporter-amount">${formatNaira(s.amountNaira)}</div>
      `;
      list.appendChild(item);
    });
  }

  function initComparisonToggle() {
    const buttons = document.querySelectorAll('[data-compare-view]');
    const grid = document.getElementById('comparison-cards');
    const usualCard = document.querySelector('[data-card="usual"]');
    const locariCard = document.querySelector('[data-card="locari"]');
    if (!grid || !usualCard || !locariCard) return;

    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        buttons.forEach((b) => {
          b.classList.remove('active');
          b.setAttribute('aria-selected', 'false');
        });
        btn.classList.add('active');
        btn.setAttribute('aria-selected', 'true');

        const mode = btn.getAttribute('data-compare-view');
        if (mode === 'side-by-side') {
          grid.classList.remove('single-view');
          usualCard.hidden = false;
          locariCard.hidden = false;
        } else if (mode === 'usual') {
          grid.classList.add('single-view');
          usualCard.hidden = false;
          locariCard.hidden = true;
        } else {
          grid.classList.add('single-view');
          usualCard.hidden = true;
          locariCard.hidden = false;
        }
      });
    });
  }

  function renderWhatsAppScenario(key) {
    const body = document.getElementById('wa-chat-body');
    if (!body) return;
    const messages = WHATSAPP_SCENARIOS[key] || WHATSAPP_SCENARIOS.renter;
    body.innerHTML = '';
    messages.forEach((msg, idx) => {
      const bubble = document.createElement('div');
      bubble.className = `wa-bubble ${msg.from}`;
      bubble.style.animationDelay = `${idx * 70}ms`;
      bubble.innerHTML = `${msg.html}<span class="wa-time">${msg.time}</span>`;
      body.appendChild(bubble);
    });
  }

  function initWhatsAppDemo() {
    const tabs = document.querySelectorAll('[data-scenario]');
    tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        tabs.forEach((t) => {
          t.classList.remove('active');
          t.setAttribute('aria-selected', 'false');
        });
        tab.classList.add('active');
        tab.setAttribute('aria-selected', 'true');
        renderWhatsAppScenario(tab.getAttribute('data-scenario'));
      });
    });
    renderWhatsAppScenario('renter');
  }

  function initGivingHub() {
    const modeTabs = document.querySelectorAll('[data-mode]');
    const donationForm = document.getElementById('donation-form');
    const pledgeForm = document.getElementById('pledge-form');

    modeTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        modeTabs.forEach((t) => {
          t.classList.remove('active');
          t.setAttribute('aria-selected', 'false');
        });
        tab.classList.add('active');
        tab.setAttribute('aria-selected', 'true');
        const mode = tab.getAttribute('data-mode');
        if (donationForm) donationForm.hidden = mode !== 'community';
        if (pledgeForm) pledgeForm.hidden = mode !== 'partner';
      });
    });

    const amountInput = document.getElementById('donation-amount');
    const impactText = document.getElementById('tier-impact-text');
    const submitBtn = document.getElementById('donation-submit-btn');
    const presetButtons = document.querySelectorAll('#community-presets [data-amount]');

    function syncDonationAmount(val) {
      const num = Math.max(0, parseInt(val, 10) || 0);
      if (impactText) impactText.textContent = getImpactCopy(num || 100);
      if (submitBtn) {
        submitBtn.textContent = num >= 100
          ? `Give ${formatNaira(num)} via Paystack`
          : 'Give via Paystack';
      }
      presetButtons.forEach((b) => {
        b.classList.toggle('active', Number(b.getAttribute('data-amount')) === num);
      });
    }

    presetButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.getAttribute('data-amount');
        if (amountInput) amountInput.value = val;
        syncDonationAmount(val);
      });
    });

    if (amountInput) {
      amountInput.addEventListener('input', () => syncDonationAmount(amountInput.value));
      syncDonationAmount(amountInput.value);
    }

    const pledgeAmountInput = document.getElementById('pledge-amount');
    const partnerImpactText = document.getElementById('partner-impact-text');
    const pledgeSubmitBtn = document.getElementById('pledge-submit-btn');
    const partnerPresets = document.querySelectorAll('#partner-presets [data-partner-amount]');

    function syncPartnerAmount(val) {
      const num = Math.max(0, parseInt(val, 10) || 0);
      if (partnerImpactText) partnerImpactText.textContent = getImpactCopy(num || 100000);
      if (pledgeSubmitBtn) {
        pledgeSubmitBtn.textContent = num >= 100000
          ? `Register ${formatNaira(num)} Pledge`
          : 'Register Partner Pledge';
      }
      partnerPresets.forEach((b) => {
        b.classList.toggle('active', Number(b.getAttribute('data-partner-amount')) === num);
      });
    }

    partnerPresets.forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.getAttribute('data-partner-amount');
        if (pledgeAmountInput) pledgeAmountInput.value = val;
        syncPartnerAmount(val);
      });
    });

    if (pledgeAmountInput) {
      pledgeAmountInput.addEventListener('input', () => syncPartnerAmount(pledgeAmountInput.value));
      syncPartnerAmount(pledgeAmountInput.value);
    }

    if (donationForm) {
      donationForm.addEventListener('submit', handleDonationSubmit);
    }
    if (pledgeForm) {
      pledgeForm.addEventListener('submit', handlePledgeSubmit);
    }
  }

  function showError(id, msg) {
    const el = document.getElementById(id);
    if (!el) return;
    if (!msg) {
      el.hidden = true;
      el.textContent = '';
    } else {
      el.textContent = msg;
      el.hidden = false;
    }
  }

  async function handleDonationSubmit(e) {
    e.preventDefault();
    showError('donation-error', '');

    const amountNaira = parseInt(document.getElementById('donation-amount').value, 10);
    const name = document.getElementById('donor-name').value.trim();
    const city = document.getElementById('donor-city').value.trim();
    const email = document.getElementById('donor-email').value.trim();
    const phone = document.getElementById('donor-phone').value.trim();
    const message = document.getElementById('donor-message').value.trim();
    const isAnonymous = document.getElementById('donor-anonymous').checked;

    if (!amountNaira || amountNaira < 100 || amountNaira > 100000000) {
      return showError('donation-error', 'Please enter an amount between ₦100 and ₦100,000,000.');
    }
    if (!name && !isAnonymous) {
      return showError('donation-error', 'Please enter your name, or check "Hide my name publicly".');
    }
    if (!email && !phone) {
      return showError('donation-error', 'Please provide an email address or phone number for your receipt.');
    }

    const btn = document.getElementById('donation-submit-btn');
    const originalText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Connecting to Paystack...';

    try {
      const res = await fetch('/api/donations/initialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amountNaira,
          name: name || 'Kind Supporter',
          city,
          email,
          phone,
          message,
          isAnonymous
        })
      });
      const data = await res.json();
      if (!res.ok || (data.status !== 'initialized' && !data.success)) {
        throw new Error(data.error || 'Could not initialize payment. Please try again.');
      }

      if (data.demoMode) {
        pendingDemoDonation = {
          reference: data.reference,
          amountNaira: data.amountNaira,
          name: isAnonymous ? 'Kind Supporter' : (name || 'Kind Supporter')
        };
        openDemoCheckoutModal(pendingDemoDonation);
      } else if (data.authorizationUrl) {
        window.location.href = data.authorizationUrl;
      } else {
        throw new Error('Paystack checkout URL was not returned.');
      }
    } catch (err) {
      showError('donation-error', err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = originalText;
    }
  }

  async function handlePledgeSubmit(e) {
    e.preventDefault();
    showError('pledge-error', '');

    const amountNaira = parseInt(document.getElementById('pledge-amount').value, 10);
    const name = document.getElementById('pledge-name').value.trim();
    const organization = document.getElementById('pledge-org').value.trim();
    const email = document.getElementById('pledge-email').value.trim();
    const phone = document.getElementById('pledge-phone').value.trim();
    const preferredMethod = document.getElementById('pledge-method').value;
    const message = document.getElementById('pledge-message').value.trim();

    if (!amountNaira || amountNaira < 100000 || amountNaira > 100000000) {
      return showError('pledge-error', 'Partner pledges range from ₦100,000 to ₦100,000,000.');
    }
    if (!name || (!email && !phone)) {
      return showError('pledge-error', 'Please enter your name and email or WhatsApp number so our founder can reach out.');
    }

    const btn = document.getElementById('pledge-submit-btn');
    const originalText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Registering Pledge...';

    try {
      const res = await fetch('/api/pledges', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amountNaira,
          name,
          organization,
          email,
          phone,
          preferredMethod,
          message
        })
      });
      const data = await res.json();
      if (!res.ok || (data.status !== 'pledged' && !data.success)) {
        throw new Error(data.error || 'Could not register pledge. Please try again.');
      }

      if (data.campaign) {
        campaignState = data.campaign;
        renderCampaign(data.campaign);
      }

      const bank = data.directBank || data.directTransferInfo;
      const bankSummary = bank
        ? `${bank.accountName} • ${bank.bankName} (${bank.accountNumber})`
        : 'Our founder will send direct transfer details shortly.';

      openReceiptModal({
        title: 'Partner Pledge Registered!',
        subtitle: 'Thank you for stepping up as a major backer of Locari. Our founder will reach out directly to coordinate with you.',
        name: organization ? `${name} (${organization})` : name,
        amountNaira: data.pledge.amountNaira,
        reference: data.pledge.reference,
        bankDetails: bankSummary
      });

      e.target.reset();
      document.getElementById('pledge-amount').value = '1000000';
    } catch (err) {
      showError('pledge-error', err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = originalText;
    }
  }

  function openDemoCheckoutModal(info) {
    document.getElementById('demo-pay-amount').textContent = formatNaira(info.amountNaira);
    document.getElementById('demo-pay-ref').textContent = info.reference;
    document.getElementById('demo-pay-donor').textContent = info.name;
    document.getElementById('demo-checkout-modal').hidden = false;
  }

  function openReceiptModal({ title, subtitle, name, amountNaira, reference, bankDetails = null }) {
    document.getElementById('receipt-modal-title').textContent = title || 'You officially backed Locari!';
    document.getElementById('receipt-subtitle').textContent =
      subtitle || 'Your contribution has been verified and added to our live ₦20,000,000 tracker.';
    document.getElementById('receipt-name').textContent = name || 'Kind Supporter';
    document.getElementById('receipt-amount').textContent = formatNaira(amountNaira);
    document.getElementById('receipt-ref').textContent = reference;

    const bankRow = document.getElementById('receipt-bank-row');
    const bankEl = document.getElementById('receipt-bank-details');
    if (bankDetails && bankRow && bankEl) {
      bankEl.textContent = bankDetails;
      bankRow.hidden = false;
    } else if (bankRow) {
      bankRow.hidden = true;
    }

    document.getElementById('receipt-modal').hidden = false;
  }

  async function verifyReference(reference) {
    const res = await fetch('/api/donations/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reference })
    });
    const data = await res.json();
    if (!res.ok || !data.verified) {
      throw new Error(data.message || data.error || 'Could not verify transaction.');
    }
    if (data.campaign) {
      campaignState = data.campaign;
      renderCampaign(data.campaign);
    } else {
      await loadCampaign();
    }
    return data;
  }

  function initModals() {
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-close-modal');
        const modal = document.getElementById(id);
        if (modal) modal.hidden = true;
      });
    });

    const confirmDemoBtn = document.getElementById('confirm-demo-pay-btn');
    if (confirmDemoBtn) {
      confirmDemoBtn.addEventListener('click', async () => {
        if (!pendingDemoDonation) return;
        confirmDemoBtn.disabled = true;
        confirmDemoBtn.textContent = 'Verifying Payment...';
        try {
          const result = await verifyReference(pendingDemoDonation.reference);
          document.getElementById('demo-checkout-modal').hidden = true;
          openReceiptModal({
            title: 'You officially backed Locari!',
            name: result.donation?.isAnonymous ? 'Kind Supporter' : (result.donation?.name || pendingDemoDonation.name),
            amountNaira: result.donation?.amountNaira || pendingDemoDonation.amountNaira,
            reference: pendingDemoDonation.reference
          });
          const form = document.getElementById('donation-form');
          if (form) form.reset();
          document.getElementById('donation-amount').value = '1000';
          pendingDemoDonation = null;
        } catch (err) {
          alert(err.message);
        } finally {
          confirmDemoBtn.disabled = false;
          confirmDemoBtn.textContent = 'Complete Test Payment';
        }
      });
    }
  }

  async function checkPaystackRedirectCallback() {
    const params = new URLSearchParams(window.location.search);
    const ref = params.get('reference') || params.get('trxref');
    if (!ref) return;

    try {
      const result = await verifyReference(ref);
      openReceiptModal({
        title: 'Payment Verified. Thank You!',
        name: result.donation?.isAnonymous ? 'Kind Supporter' : (result.donation?.name || 'Kind Supporter'),
        amountNaira: result.donation?.amountNaira || 0,
        reference: ref
      });
      const cleanUrl = window.location.origin + window.location.pathname;
      window.history.replaceState({}, document.title, cleanUrl);
    } catch (err) {
      console.warn('[LocariFund] Callback verification issue:', err.message);
    }
  }

  function initSharing() {
    const waBroadcast =
      'If you have ever looked for a house in Nigeria, you know the stress: weeks under the sun, wasted inspection fees, lies, and paying far more than you planned.\n\n' +
      'Locari\'s founder spent 3 months searching and ended up paying for an apartment he had never even seen inside, just to end the stress.\n\n' +
      'That is why they built Locari (live in Lagos and Ibadan). Right inside WhatsApp, you can see verified homes on a map, do a live video inspection from anywhere, split rent with a roommate, or help someone else get your place when moving out.\n\n' +
      'They are raising ₦20,000,000 to reach more people across Nigeria, and you can support them from ₦100:\n' +
      SHARE_URL;

    const waPostDonation =
      'I just backed Locari because nobody in Nigeria should have to rent an apartment they have never seen inside, or waste transport travelling across cities for a house that is already gone.\n\n' +
      'They are making house-hunting easier inside WhatsApp (already live in Lagos and Ibadan), and even ₦100 helps. Join me here:\n' +
      SHARE_URL;

    const tweetText =
      'Renting a house in Nigeria shouldn\'t mean 3 months in the sun, wasted inspection fees, and lies. Locari is fixing house-hunting inside WhatsApp, starting in Lagos and Ibadan. Back them from ₦100: ' +
      SHARE_URL;

    document.querySelectorAll('[data-share]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const type = btn.getAttribute('data-share');
        if (type === 'whatsapp') {
          window.open(`https://wa.me/?text=${encodeURIComponent(waBroadcast)}`, '_blank', 'noopener');
        } else if (type === 'post-donation') {
          window.open(`https://wa.me/?text=${encodeURIComponent(waPostDonation)}`, '_blank', 'noopener');
        } else if (type === 'twitter') {
          window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(tweetText)}`, '_blank', 'noopener');
        } else if (type === 'copy') {
          try {
            await navigator.clipboard.writeText(SHARE_URL);
          } catch (_) {
            const ta = document.createElement('textarea');
            ta.value = SHARE_URL;
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            document.body.removeChild(ta);
          }
          const toast = document.getElementById('copy-toast');
          if (toast) {
            toast.hidden = false;
            setTimeout(() => { toast.hidden = true; }, 3200);
          }
        }
      });
    });
  }

  function initMobileStickyBar() {
    const bar = document.getElementById('mobile-sticky-cta');
    if (!bar) return;
    const toggle = () => {
      bar.classList.toggle('visible', window.scrollY > 460);
    };
    window.addEventListener('scroll', toggle, { passive: true });
    toggle();
  }

  document.addEventListener('DOMContentLoaded', () => {
    initComparisonToggle();
    initWhatsAppDemo();
    initGivingHub();
    initModals();
    initSharing();
    initMobileStickyBar();
    loadCampaign().then(checkPaystackRedirectCallback);
  });
})();

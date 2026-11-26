const DEFAULT_TARGET_NAIRA = 20000000;
const MIN_AMOUNT_NAIRA = 100;
const MAX_AMOUNT_NAIRA = 100000000;
const MIN_PLEDGE_NAIRA = 100000;

const CITIES = ['Lagos', 'Ibadan'];

const PRESET_AMOUNTS_NAIRA = [2500, 5000, 10000, 25000, 50000, 100000];

const ALLOCATION_BLUEPRINT = [
  {
    id: 'marketing-user-growth',
    label: 'Marketing & User Growth',
    percentage: 20,
    amountNaira: 4000000,
    description:
      'Reaching renters, NYSC corps members, students, and young workers in Lagos, Ibadan, and new cities, plus rewards for tenants who list their apartments before moving out.'
  },
  {
    id: 'whatsapp-chatbot-scaling',
    label: 'WhatsApp Chatbot Scaling',
    percentage: 18,
    amountNaira: 3600000,
    description:
      'Upgrading the Locari WhatsApp Assistant, Meta API capacity, live video-tour booking, verified map servers, and faster roommate matching for thousands of daily searches.'
  },
  {
    id: 'agent-onboarding-operations',
    label: 'Agent Onboarding & Operations',
    percentage: 22,
    amountNaira: 4400000,
    description:
      'Vetting, training, and supporting trusted local partner agents across Lagos and Ibadan, checking availability regularly so taken houses come down fast, and running daily renter support.'
  },
  {
    id: 'property-management',
    label: 'Property Management',
    percentage: 15,
    amountNaira: 3000000,
    description:
      'Working directly with landlords to provide clear leases, upfront pricing, reliable maintenance, and smooth move-in and move-out handovers.'
  },
  {
    id: 'property-development',
    label: 'Property Development',
    percentage: 25,
    amountNaira: 5000000,
    description:
      'Partnering to renovate and build affordable, move-in-ready starter apartments and shared spaces in high-demand Ibadan and Lagos areas to increase quality housing supply.'
  }
];

const MILESTONE_BLUEPRINT = [
  {
    id: 'milestone-2m',
    targetNaira: 2000000,
    title: 'Faster WhatsApp Assistant & 100 Verified Partner Agents',
    summary:
      'Improve WhatsApp response speed and map accuracy, and onboard 100 trusted partner agents across key Lagos and Ibadan neighbourhoods with clear upfront pricing.'
  },
  {
    id: 'milestone-5m',
    targetNaira: 5000000,
    title: '1,500+ Verified Homes & Moving-Out Tenant Program',
    summary:
      'Grow verified map listings past 1,500 homes in Lagos and Ibadan, and launch our outgoing-tenant program so people moving out can easily help the next renter find their apartment.'
  },
  {
    id: 'milestone-10m',
    targetNaira: 10000000,
    title: 'Live Video Tours at Scale, Roommate Matching & Managed Homes',
    summary:
      'Expand live video inspections across all active areas so people stop paying for blind trips, grow verified roommate matching, and begin managing our first group of landlord properties.'
  },
  {
    id: 'milestone-15m',
    targetNaira: 15000000,
    title: 'Expanding Beyond Lagos & Ibadan',
    summary:
      'Launch verified agent networks and live video tours in Abuja and Port Harcourt so people relocating between cities can inspect real homes before booking a bus or flight.'
  },
  {
    id: 'milestone-20m',
    targetNaira: 20000000,
    title: 'First Locari Affordable Units & 50,000+ Renters Served',
    summary:
      'Start renovating and developing our first affordable, move-in-ready Locari housing units in high-demand areas and serve over 50,000 Nigerians searching on WhatsApp.'
  }
];

function resolveTargetNaira(env = process.env) {
  const raw = env && env.CAMPAIGN_TARGET_NAIRA;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return DEFAULT_TARGET_NAIRA;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < MIN_AMOUNT_NAIRA) {
    return DEFAULT_TARGET_NAIRA;
  }
  return parsed;
}

function buildAllocations(targetNaira) {
  return ALLOCATION_BLUEPRINT.map((item) => ({
    ...item,
    amountNaira:
      targetNaira === DEFAULT_TARGET_NAIRA
        ? item.amountNaira
        : Math.round((targetNaira * item.percentage) / 100)
  }));
}

function getCampaignConfig(env = process.env) {
  const targetNaira = resolveTargetNaira(env);
  const publicUrl = ((env && env.PUBLIC_URL) || 'https://fund.locari.africa').replace(/\/+$/, '');

  return {
    campaignTitle: 'Fund Locari: Stress-Free, Verified Housing for Lagos & Ibadan',
    campaignTagline:
      'Help scale Locari’s verified WhatsApp housing platform, agent network, property management, and development across Lagos and Ibadan.',
    publicUrl,
    currency: 'NGN',
    currencySymbol: '₦',
    targetNaira,
    minAmountNaira: MIN_AMOUNT_NAIRA,
    maxAmountNaira: MAX_AMOUNT_NAIRA,
    minPledgeNaira: MIN_PLEDGE_NAIRA,
    presetAmountsNaira: [...PRESET_AMOUNTS_NAIRA],
    cities: [...CITIES],
    allocations: buildAllocations(targetNaira),
    milestones: MILESTONE_BLUEPRINT.map((m) => ({ ...m })),
    directBank: {
      bankName: (env && env.DIRECT_BANK_NAME) || 'To be configured (Locari Digital Services)',
      accountName: (env && env.DIRECT_BANK_ACCOUNT_NAME) || 'Locari Digital Services',
      accountNumber: (env && env.DIRECT_BANK_ACCOUNT_NUMBER) || 'Configure in .env'
    },
    founderContact: {
      email: (env && env.FOUNDER_EMAIL) || 'support@locari.africa',
      whatsapp: (env && env.FOUNDER_WHATSAPP) || ''
    }
  };
}

const defaultConfig = getCampaignConfig();

module.exports = {
  ...defaultConfig,
  DEFAULT_TARGET_NAIRA,
  MIN_AMOUNT_NAIRA,
  MAX_AMOUNT_NAIRA,
  MIN_PLEDGE_NAIRA,
  CITIES,
  PRESET_AMOUNTS_NAIRA,
  ALLOCATION_BLUEPRINT,
  MILESTONE_BLUEPRINT,
  getCampaignConfig
};

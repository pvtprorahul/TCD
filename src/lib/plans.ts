export type PlanId = 'monthly_99' | 'quarterly_249' | 'annual_699' | 'vip_999';
export type CheckoutItemId = PlanId | 'movie_999';

export interface SubscriptionPlan {
  id: PlanId;
  name: string;
  nameHi: string;
  priceInr: number;
  amountPaise: number;
  billingLabel: string;
  billingLabelHi: string;
  durationDays: number | null; // null = lifetime
  badge?: string;
  badgeHi?: string;
  summary: string;
  summaryHi: string;
  features: string[];
  featuresHi: string[];
  includesExclusive999: boolean;
  devices: number;
  maxQuality: string;
}

export const EXCLUSIVE_MOVIE_PRICE_INR = 999;
export const EXCLUSIVE_MOVIE_PRICE_PAISE = 99900;

export const PREMIUM_PLANS: SubscriptionPlan[] = [
  {
    id: 'monthly_99',
    name: 'Monthly Pass',
    nameHi: 'मंथली पास',
    priceInr: 99,
    amountPaise: 9900,
    billingLabel: '/ month',
    billingLabelHi: '/ माह',
    durationDays: 30,
    summary: 'Fast HD streaming for everyday movies and series.',
    summaryHi: 'रोज़ाना की फ़िल्मों और सीरीज़ के लिए तेज़ HD स्ट्रीमिंग।',
    features: [
      'All Standard & Premium movies',
      'Full HD (1080p) smooth playback',
      'Hindi & English audio',
      '1 device at a time',
    ],
    featuresHi: [
      'सभी स्टैंडर्ड और प्रीमियम फ़िल्में',
      'फुल HD (1080p) स्मूथ प्लेबैक',
      'हिंदी और अंग्रेज़ी ऑडियो',
      'एक समय में 1 डिवाइस',
    ],
    includesExclusive999: false,
    devices: 1,
    maxQuality: 'HD 1080p',
  },
  {
    id: 'quarterly_249',
    name: 'Quarterly Pass',
    nameHi: 'क्वार्टरली पास',
    priceInr: 249,
    amountPaise: 24900,
    billingLabel: '/ 3 months',
    billingLabelHi: '/ 3 माह',
    durationDays: 90,
    badge: 'Most Popular',
    badgeHi: 'सबसे लोकप्रिय',
    summary: 'Save 16% vs monthly with dual-device access.',
    summaryHi: 'मंथली की तुलना में 16% बचत और 2 डिवाइस सपोर्ट।',
    features: [
      'All Standard & Premium movies',
      'Full HD & select 4K streaming',
      'Hindi & English audio',
      '2 devices at a time',
    ],
    featuresHi: [
      'सभी स्टैंडर्ड और प्रीमियम फ़िल्में',
      'फुल HD और चुनिंदा 4K स्ट्रीमिंग',
      'हिंदी और अंग्रेज़ी ऑडियो',
      'एक समय में 2 डिवाइस',
    ],
    includesExclusive999: false,
    devices: 2,
    maxQuality: 'Full HD+',
  },
  {
    id: 'annual_699',
    name: 'Annual Pro',
    nameHi: 'एनुअल प्रो',
    priceInr: 699,
    amountPaise: 69900,
    billingLabel: '/ year',
    billingLabelHi: '/ वर्ष',
    durationDays: 365,
    badge: 'Save 41%',
    badgeHi: '41% बचत',
    summary: 'A full year of cinema, web series, and anime in 4K.',
    summaryHi: 'पूरे साल 4K में सिनेमा, वेब सीरीज़ और एनीमे।',
    features: [
      'All Premium movies, series & anime',
      '4K Ultra HD streaming',
      'Early access to new drops',
      '4 devices at a time',
    ],
    featuresHi: [
      'सभी प्रीमियम फ़िल्में, सीरीज़ और एनीमे',
      '4K अल्ट्रा HD स्ट्रीमिंग',
      'नई रिलीज़ का पहले एक्सेस',
      'एक समय में 4 डिवाइस',
    ],
    includesExclusive999: false,
    devices: 4,
    maxQuality: '4K UHD',
  },
  {
    id: 'vip_999',
    name: 'Ultimate VIP',
    nameHi: 'अल्टीमेट VIP',
    priceInr: 999,
    amountPaise: 99900,
    billingLabel: 'one-time',
    billingLabelHi: 'एक बार',
    durationDays: null,
    badge: 'Best Value',
    badgeHi: 'बेस्ट वैल्यू',
    summary: 'Unlocks every ₹999 Exclusive blockbuster plus full Premium library forever.',
    summaryHi: 'हर ₹999 एक्सक्लूसिव फ़िल्म और पूरा प्रीमियम कैटलॉग हमेशा के लिए अनलॉक।',
    features: [
      'Includes ALL ₹999 Exclusive movies',
      'Lifetime Premium catalog access',
      '4K Ultra HD · priority embeds',
      '4 devices · permanent VIP status',
    ],
    featuresHi: [
      'सभी ₹999 एक्सक्लूसिव फ़िल्में शामिल',
      'लाइफ़टाइम प्रीमियम कैटलॉग एक्सेस',
      '4K अल्ट्रा HD · प्रायोरिटी एम्बेड',
      '4 डिवाइस · स्थायी VIP स्टेटस',
    ],
    includesExclusive999: true,
    devices: 4,
    maxQuality: '4K VIP',
  },
];

export function findPlanById(id: string): SubscriptionPlan | undefined {
  return PREMIUM_PLANS.find((plan) => plan.id === id);
}

export function formatInr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN')}`;
}

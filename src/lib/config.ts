
export function filterValidSectionIcons(rawIcons: any): Record<string, string> {
  const cleanIcons: Record<string, string> = {};
  if (!rawIcons || typeof rawIcons !== 'object' || Array.isArray(rawIcons)) {
    return cleanIcons;
  }
  for (const [k, v] of Object.entries(rawIcons)) {
    if (/^\d+$/.test(k)) continue;
    if (typeof v === 'string' && v.trim().length > 0) {
      cleanIcons[k] = v;
    }
  }
  if (cleanIcons.bap && !cleanIcons.bill_pay) {
    cleanIcons.bill_pay = cleanIcons.bap;
  }
  if (!cleanIcons.samity) {
    cleanIcons.samity = "/samity_logo.svg";
  }
  return cleanIcons;
}

export function stripHeavyConfigFields(configObj: any): any {
  if (!configObj || typeof configObj !== 'object') return configObj;
  const { customGridIcons, sectionIcons, mandatoryNoticeResponses, noticeResponses, ...clean } = configObj;
  
  const preservedKeys = new Set(['logoUrl', 'ambToBNBIconUrl', 'maintenanceLogoUrl', 'maintenanceBgUrl', 'maintenanceAnimationUrl']);
  const result: Record<string, any> = {};
  for (const [key, value] of Object.entries(clean)) {
    if (!preservedKeys.has(key) && typeof value === 'string' && value.length > 50000 && value.startsWith('data:')) {
      continue;
    }
    result[key] = value;
  }
  return result;
}

import { db } from './firebase';
import { doc, getDoc, setDoc, updateDoc, deleteField } from 'firebase/firestore';
import { AppConfig } from '../types';

export const DEFAULT_QARD_CONFIG = {
  rulesTitle: "কল্যাণমুখী করজে হাসানা (সুদমুক্ত ঋণ) নীতিমালা",
  rulesSubtitle: "করযে হাসানা শর্তাবলি (সংক্ষেপে)",
  rulesList: [
    { id: '1', icon: '🤝', title: 'সম্পূর্ণ বিনা সুদে', description: 'সম্পূর্ণ বিনা সুদে করজে হাসানা (ঋণ) প্রদান করা হবে।' },
    { id: '2', icon: '📅', title: 'সক্রিয়তার শর্ত', description: 'আবেদনকারীকে আমাদের অ্যাপে সর্বনিম্ন ২ মাস সক্রিয় থাকতে হবে এবং এই সময়ে কমপক্ষে BNB টু BNB ২০,০০০ টাকার লেনদেন থাকতে হবে।' },
    { id: '3', icon: '🔍', title: 'এজেন্ট ভেরিফিকেশন', description: 'এরপর আমাদের এজেন্ট যাচাই-বাছাই করে আবেদনকারীর জন্য ঋণের পরিমাণ নির্ধারণ করবেন। কাউকে খালি হাতে ফেরানো হবে না।' }
  ],
  verificationNotice: {
    title: "এডমিন ভেরিফিকেশন নোটিশঃ",
    body: "আবেদনের পর সচল WhatsApp নম্বরে তথ্য যাচাই করা হতে পারে। সঠিক তথ্য প্রদান করুন।",
    warningNote: "⚠️ WhatsApp নম্বর সচল রাখুন।"
  },
  eligibilityConfig: {
    requiredActiveDays: 60,
    requiredAmbTxVolume: 20000,
    requiredBNBTxVolume: 20000,
    trackerTitle: "যোগ্যতা ট্র্যাকার",
    trackerSubtitle: "আবেদনের পূর্বশর্তসমূহঃ"
  },
  minLoanAmount: 1,
  maxLoanAmount: 2000,
  maxDurationMonths: 1,
  coopInstantLoanConfig: {
    enabled: true,
    percentage: 50,
    maxDurationMonths: 1,
    cooldownDays: 60,
    takeStartDay: 1,
    takeEndDay: 31,
    autoDeductStartDay: 1,
    autoDeductEndDay: 31,
    month1Ratio: 100,
    month2Ratio: 0,
    month3Ratio: 0,
    title: "⚡ সমবায় ইনস্ট্যান্ট অটো-ঋণ (২৪/৭ অটোমেটিক)",
    description: "শুধুমাত্র সমবায় সমিতির একাউন্টধারীদের জন্য এডমিন অনুমতি ছাড়া ২৪/৭ অটোমেটিক। অনার ৭০%, শেয়ারহোল্ডার ৬০%, ইনভেস্টর ৫০%। সর্বোচ্চ মেয়াদ ১ মাস (৩০ দিন) — পূর্বের ৩ মাস মেয়াদ বাতিল। ১ মাসের মধ্যে টাকা ফেরত না দিলে আজীবনের জন্য ব্লক করা হবে (আর কখনোই ঋণ নিতে পারবে না)।"
  },
  goldLoanConfig: {
    enabled: true,
    protectionMonths: 1,
    protectionDays: 30,
    equalMarketPrice: true,
    extraBenefit: 0,
    noticeTitle: "স্বর্ণ রেখে জরুরি টাকা নীতিমালা",
    noticeSubtitle: "সর্বোচ্চ ১ মাস (৩০ দিন) সুদমুক্ত সেবা",
    rates: {
      k24: 125000,
      k22: 115000,
      k21: 110000,
      k18: 95000,
      traditional: 80000
    },
    guidelines: [
      { id: '1', icon: '👑', title: 'সর্বোচ্চ ১ মাস (৩০ দিন) মেয়াদ', description: 'সর্বোচ্চ ১ মাসের জন্য সুদমুক্ত টাকা নিতে পারবেন।' },
      { id: '2', icon: '⚠️', title: 'বিলম্ব ফি (জরিমানা)', description: '৩০ দিন পর বিলম্ব হলে প্রতি ১,০০০ (এক হাজার) টাকায় প্রতিদিন ১০ টাকা জরিমানা (বিলম্ব ফি)।' },
      { id: '3', icon: '🔒', title: 'অক্ষত স্বর্ণ ফেরত', description: 'মূল টাকা পরিশোধ করে অক্ষত অবস্থায় স্বর্ণ ফেরত নিন।' }
    ]
  }
};

export const DEFAULT_MANDATORY_NOTICE: import('../types').MandatoryNoticeConsent = {
  id: 'notice_rule_v1',
  active: false,
  type: 'rules_consent',
  categoryBadge: 'নতুন নিয়ম',
  title: 'নতুন নিয়মে আপনার অনুমতি প্রয়োজন',
  introText: 'আমাদের সেবার মান উন্নয়ন এবং সদস্যদের নিরাপত্তা নিশ্চিত করতে কিছু নতুন নিয়ম ও আপডেট আনা হয়েছে। অনুমতি দেওয়ার আগে অনুগ্রহ করে সম্পূর্ণ পড়ুন।',
  startButtonText: 'চলুন দেখি',
  startCaption: 'আপনি না বলা পর্যন্ত এটি বারবার আসবে',
  slides: [
    {
      id: 'slide_1',
      badge: 'নতুন নিয়ম',
      iconType: 'security',
      title: '১. একাউন্ট নিরাপত্তা',
      description: 'আপনার একাউন্ট আরও নিরাপদ রাখতে এখন থেকে দুই-ধাপ যাচাইকরণ (2FA) বাধ্যতামূলক করা হয়েছে।\n\nএতে আপনার একাউন্ট সুরক্ষিত থাকবে।',
      bulletPoints: [
        'অননুমোদিত ডিভাইস থেকে প্রবেশ রোধ',
        'নিরাপদ পিন ও নিরাপত্তা সুরক্ষা'
      ]
    },
    {
      id: 'slide_2',
      badge: 'নতুন নিয়ম',
      iconType: 'limits',
      title: '২. লেনদেন সীমা আপডেট',
      description: 'সদস্যদের সুবিধার জন্য দৈনিক লেনদেন সীমা আপডেট করা হয়েছে।',
      bulletPoints: [
        'সাধারণ সদস্য: ৳ ৫০,০০০',
        'ভেরিফাইড সদস্য: ৳ ১০০,০০০'
      ]
    },
    {
      id: 'slide_3',
      badge: 'নতুন নিয়ম',
      iconType: 'handshake',
      title: '৩. আমাদের প্রত্যাশা',
      description: 'সবাই নিয়ম মেনে চললে আমাদের কমিউনিটি আরও শক্তিশালী হবে। আপনার সহযোগিতা আমাদের জন্য গুরুত্বপূর্ণ।',
      footerNote: 'আপনার মূল্যবান মতামত আমাদের সেবাকে আরো গতিশীল করবে'
    }
  ],
  finalQuestion: 'আপনি কি উপরোক্ত নতুন নিয়ম ও শর্তাবলী মেনে নিতে সম্মত?',
  agreeButtonText: 'হ্যাঁ, আমি সম্মত',
  disagreeButtonText: 'না, আমি সম্মত নই',
  allowFeedbackComment: false,
  successTitle: 'ধন্যবাদ!',
  successMessage: 'আপনি নতুন নিয়মে সম্মতি দিয়েছেন।\nএখন থেকে আপনি আমাদের সকল সেবা উপভোগ করতে পারবেন।',
  disagreeTitle: 'আপনি সম্মত হননি',
  disagreeMessage: 'আপনি নতুন নিয়মে সম্মতি না দেওয়ায় কিছু সেবা সীমিত থাকতে পারে।\n\nআপনি চাইলে পরে প্রোফাইল থেকে নিয়মগুলো পড়ে সম্মতি দিতে পারবেন।',
  version: 1
};

export const DEFAULT_REAL_PAYMENT_BANKS: NonNullable<AppConfig['paymentBanks']> = [
  {
    id: "DBBL (ডাচ-বাংলা ব্যাংক)",
    name: "Dutch-Bangla Bank PLC. (DBBL)",
    acronym: "DBBL",
    branch: "হেমায়েতপুর শাখা",
    routingNum: "090261545",
    holder: "MD SUJON MIA",
    accNum: "2441580395850",
    visaNum: "4840 6100 1036 9801",
    active: true,
    isInternational: false,
    isMobileBank: false,
    bgClass: "bg-blue-50 hover:bg-blue-100/70 border-blue-200",
    textClass: "text-blue-700",
    logoBgClass: "bg-blue-100"
  },
  {
    id: "Bank Asia PLC",
    name: "Bank Asia PLC",
    acronym: "BA",
    branch: "COMPANIGONJ BRANCH",
    routingNum: "070271545",
    holder: "MD SUJON MIA",
    accNum: "03934005821",
    visaNum: "",
    active: true,
    isInternational: false,
    isMobileBank: false,
    bgClass: "bg-emerald-50 hover:bg-emerald-100/70 border-emerald-200",
    textClass: "text-emerald-700",
    logoBgClass: "bg-emerald-100"
  },
  {
    id: "Cellfin (Islami Bank)",
    name: "Cellfin",
    acronym: "IBBL",
    branch: "প্রধান শাখা / অনলাইন",
    routingNum: "125271545",
    holder: "MD SUJON MIA",
    accNum: "205021302008955",
    visaNum: "",
    active: true,
    isInternational: false,
    isMobileBank: false,
    bgClass: "bg-teal-50 hover:bg-teal-100/70 border-teal-200",
    textClass: "text-teal-700",
    logoBgClass: "bg-teal-100"
  },
  {
    id: "SNB (সৌদি ব্যাংক)",
    name: "SAUDI NATIONAL BANK (SNB ALAHLI)",
    acronym: "SNB",
    branch: "Riyadh Main Branch",
    routingNum: "NCBKSA21",
    holder: "BUSINESS NETWORK BANGLADESH",
    accNum: "640000010006087881869",
    iban: "SA50 8000 0640 6080 1788 1869",
    visaNum: "",
    active: true,
    isInternational: true,
    isMobileBank: false,
    bgClass: "bg-indigo-50 hover:bg-indigo-100/70 border-indigo-200",
    textClass: "text-indigo-800",
    logoBgClass: "bg-indigo-200"
  },
  {
    id: "ENBD (দুবাই ব্যাংক)",
    name: "EMIRATES NBD BANK (DUBAI)",
    acronym: "ENBD",
    branch: "Deira Branch, Dubai",
    routingNum: "EBILAE2X",
    holder: "BUSINESS NETWORK BANGLADESH",
    accNum: "120220000987456321458",
    iban: "AE12 0220 0009 8745 6321 458",
    visaNum: "",
    active: true,
    isInternational: true,
    isMobileBank: false,
    bgClass: "bg-indigo-50 hover:bg-indigo-100/70 border-indigo-200",
    textClass: "text-indigo-800",
    logoBgClass: "bg-indigo-200"
  }
];

export const DEFAULT_CONFIG: AppConfig = {
  mandatoryNotice: DEFAULT_MANDATORY_NOTICE,
  mandatoryNoticeResponses: {},
  phoneChangeConfig: {
    enabled: true,
    freeDaysAfterRegistration: 5,
    freeAttempts: 1,
    feeIncrement: 10,
    maxFee: 50
  },
  historyRetentionDays: 365,
  sectionNotices: {
    samity: "BNB ম্যানেজমেন্ট কোম্পানি ইনভেস্টর সেকশন নোটিশ: কোম্পানির শেয়ার ও সঞ্চয় জমার ক্ষেত্রে সবসময় অফিসিয়াল নম্বর ব্যবহার করুন।",
    bank: "MY BNB লেনদেন সেকশন নোটিশ: সরাসরি আপনার একাউন্ট থেকে রেমিট্যান্স এবং অভ্যন্তরীণ ফান্ড ক্যাশ ইন/আউট করুন।",
    safedeals: "BNB নিরাপদ লেনদেন সেকশন নোটিশ: পাইকারি ডিল বুকিং করার আগে সেলার বিবরণী ও পণ্যের সঠিক বিবরণ যাচাই করে নিন।",
    telecom: "BNB টেলিকম সেকশন নোটিশ: অটোমেটিক রিচার্জ ও ড্রাইভ প্যাক ফাস্ট ডেলিভারির জন্য ১০ সেকেন্ড থেকে ৫ মিনিট অপেক্ষা করুন।",
    qard: "BNB কর্জে হাসানা সেকশন নোটিশ: সুদমুক্ত ঋণ আবেদন করতে নিয়মাবলী অনুসরণ করুন। দান করে কল্যাণ ফান্ডকে সমৃদ্ধ করুন।",
    ration: "BNB রেশন কার্ড সেকশন নোটিশ: ডিজিটাল রেশন কার্ডের সহায়তায় কম দামে সেরা মানসম্মত রেশন সামগ্রী সংগ্রহ করুন।",
    safi: "safi সাফি ইন-হাউস ব্র্যান্ড সেকশন নোটিশ: শতভাগ ভেজালমুক্ত ও বিশুদ্ধ অর্গানিক পণ্যসামগ্রী অর্ডারে আকর্ষনীয় ছাড় রয়েছে।",
    hisab: "BNB হিসাব খাতা সেকশন নোটিশ: আপনার প্রতিদিনের ব্যক্তিগত ও ব্যবসায়িক আয়ের-ব্যয়ের নিখুঁত হিসাব রাখুন নিরাপদ ডিজিটাল খাতায়।",
    agent: "BNB এজেন্ট পোর্টাল সেকশন নোটিশ: এজেন্ট ও ক্যারিয়ার প্রতিনিধি হিসেবে আপনার কমিশন এবং মেম্বার সুবিধা তদারকি করুন।",
    bap: "BNB এডমিন প্যানেল সেকশন নোটিশ: জাতীয় গেটওয়ে থেকে অ্যাপের বিভিন্ন সিকিউরিটি এবং ভেরিফিকেশন স্টেটাস চেক করুন।",
    about: "BNB লক্ষ্যমাত্রা সেকশন নোটিশ: প্রতিষ্ঠানের কর্পোরেট লক্ষ্য, ভিশন, আগামী দিনের পরিকল্পনা এবং নিয়মনীতি বিস্তারিত পড়ুন।",
    courier: "BNB কুরিয়ার সেকশন নোটিশ: সারাদেশে সুপার ফাস্ট পার্সেল ও লজিস্টিকস ডেলিভারি বুকিং সহজেই গ্রহণ করুন।"
  },
  appName: "BNB BUSINESS network Bangladesh",
  personalMfsNumber: "01865911728",
  personalBankCard: "4840610010369801",
  supportPhone: "01865911728",
  mfsBkashNumber: "01865911728",
  mfsBkashActive: true,
  mfsNagadNumber: "01865911728",
  mfsNagadActive: true,
  mfsRocketNumber: "01865911728",
  mfsRocketActive: true,
  mfsUpayNumber: "01865911728",
  mfsUpayActive: true,
  paymentBanks: DEFAULT_REAL_PAYMENT_BANKS,

  samityTerms: "BNB ম্যানেজমেন্ট কোম্পানি ইনভেস্টর মেম্বারশিপ ফি ৫০০ টাকা নগদ বা রকেট এর মাধ্যমে জমা করে আবেদন সম্পন্ন করুন। আপনার পেমেন্ট ভেরিফাই হয়ে গেলেই সকল প্রিভিলেজ আনলক হবে।",
  autoFineEnabled: true,
  lateFineEnabled: true,
  lateFineAmount: 1,
  fineDeadlineDay: 15,
  fineStartDay: 16,
  tickerText: "BNB ম্যানেজমেন্ট কোম্পানি ইনভেস্টর সাধারণ ফান্ডে স্বাগতম। আপনি এখান থেকে সঞ্চয় জমা দিতে পারেন, ঋণ আবেদন এবং মুনাফার শেয়ার তুলতে পারেন।",
  samityTicker: "BNB ম্যানেজমেন্ট কোম্পানি ইনভেস্টর সাধারণ ফান্ডে স্বাগতম। আপনি এখান থেকে সঞ্চয় জমা দিতে পারেন, ঋণ আবেদন এবং মুনাফার শেয়ার তুলতে পারেন।",
  qardTicker: "সুদমুক্ত করযে হাসানা কল্যাণ তহবিলে আপনাকে স্বাগতম। আপনার সামর্থ্য অনুযায়ী দান করে ফান্ড সমৃদ্ধ করুন অথবা প্রয়োজনের সময়ে সুদমুক্ত করযে স্বস্তির নিঃশ্বাস ফেলুন।",
  qardConfig: DEFAULT_QARD_CONFIG,
  telecomTicker: "টেলিকম ফ্লেক্সিলোড ও সুপার ফাস্ট ড্রাইভ অফার গাইডঃ সব অপারেটরের ইনস্ট্যান্ট ক্যাশব্যাক ও বেস্ট ডিসকাউন্টেড অফার ড্রাইভ প্যাকেজ সমূহ সচল রয়েছে। অটোমেটেড রিচার্জ ১০ সেকেন্ড থেকে ৫ মিনিটের মধ্যে সচলভাবে সম্পন্ন হয়।",
  safiTicker: "প্রিমিয়াম Safi ব্র্যান্ডের শতভাগ খাঁটি পণ্য সম্ভার! আমাদের নিজস্ব তত্ত্বাবধানে প্রস্তুতকৃত ভেজালমুক্ত প্রিমিয়াম পণ্যসমূহ সরাসরি মেইন ব্যালেন্স থেকে সহজেই ক্রয় করুন।",
  escrowTicker: "BNB নিরাপদ লেনদেনঃ যেকোনো প্রোডাক্ট কুরিয়ার কন্ডিশনে ক্রয়ের পূর্বে এসক্রো ডিল বুকিং করে আপনার মেইন ব্যালেন্সের পেমেন্ট নিরাপদ করুন।",
  safeDealsConfig: {
    enabled: true,
    feeMode: 'free',
    feePercent: 0,
    feeFixed: 0,
    feeBearer: 'buyer',
    minAmount: 100,
    maxAmount: 500000,
    supportWhatsapp: '01865911728',
    allowBuyerSend: true,
    allowSellerCancel: true,
    allowBuyerDispute: true,
    rulesSummary: 'নিরাপদ লেনদেন এসক্রো সেবার মাধ্যমে ক্রেতা ও বিক্রেতার টাকা সুরক্ষিত থাকে। পণ্য হাতে পেয়ে ক্রেতা নিশ্চিত করলে বিক্রেতার ওয়ালেটে টাকা জমা হয়।'
  },
  rationTicker: "কো-অপারেটিভ ডিজিটাল রেশন কার্ড সেবাঃ ভর্তুকি মূল্যে নিত্যপ্রয়োজনীয় চাল, ডাল, তেল ও অন্যান্য পণ্যসামগ্রী ক্রয়ের সুবিধা উপভোগ করুন।",
  exchangeRatePerThousand: 1150,
  mobileRechargePercent: 2.0,
  alaapRechargePercent: 1.0,
  brilliantRechargePercent: 1.0,
  coopLoanInterestRate: 5,
  remittanceFeePercent: 1.5,
  remittanceTransferFee: 15,
  shopCategories: [
    { id: 'honey', label: '🍯 মধু ও মৌচাক' },
    { id: 'oil_ghee', label: '🍶 খাঁটি তেল ও ঘি' },
    { id: 'dates', label: '🧆 মিষ্টি খেজুর' },
    { id: 'spices', label: '🌶️ খাঁটি মসলা' },
    { id: 'nuts_seeds', label: '🥜 বাদাম ও বীজ' }
  ],
  telecomCategories: [
    { id: 'Grameenphone', label: 'Grameenphone' },
    { id: 'Robi', label: 'Robi' },
    { id: 'Airtel', label: 'Airtel' },
    { id: 'Banglalink', label: 'Banglalink' },
    { id: 'Teletalk', label: 'Teletalk' },
    { id: 'Alaap', label: 'Alaap' },
    { id: 'Brilliant', label: 'Brilliant' }
  ],
  globalTexts: {
    homeWelcomeTitle: "সমবায় ডিজিটাল লেনদেন নেটওয়ার্ক",
    homeWelcomeSub: "আপনার সঞ্চয় ও ভবিষ্যৎ আর্থিক নিরাপত্তা নিশ্চিতে শতভাগ বিশ্বস্ত সমবায় প্ল্যাটফর্ম।",
    contactUsLabel: "হেল্প ডেস্ক যোগাযোগ",
    supportDeskInfo: "যেকোনো সাহায্য বা তথ্যের জন্য সরাসরি আমাদের হেল্প ডেস্কে কল করুন।",
    loanApplyBtnText: "কিল্যাণ ঋণ আবেদন",
    rationApplyBtnText: "ডিজিটাল রেশন কার্ডের আবেদন",
    sectionAllServicesTitle: "সকল সার্ভিস ও হিসাব খাতা",
    sectionAllServicesBadge: "১২টি লাইভ সেবা ও প্যানেল",
    footerLiveDbNotice: "*এই ড্যাশবোর্ডটি সরাসরি লাইভ ডাটাবেজ দ্বারা পরিচালিত হচ্ছে।",
    
    // Grid Cards
    cardSamityBadge: "কোম্পানি পোর্টাল",
    cardSamityTitle: "BNB ম্যানেজমেন্ট কোম্পানি ইনভেস্টর",
    cardSamityDesc: "ডিপোজিট ও সঞ্চয়",

    cardSafeDealsBadge: "গ্রুপ বাই ডিল",
    cardSafeDealsTitle: "BNB নিরাপদ লেনদেন",
    cardSafeDealsDesc: "ভেরিফাইড পাইকারি",

    cardQardBadge: "সুদমুক্ত ঋণ",
    cardQardTitle: "BNB কর্জে হাসানা",
    cardQardDesc: "কল্যাণ ঋণ তহবিল",

    cardBankBadge: "রেমিট্যান্স লাইভ",
    cardBankTitle: "MY BNB লেনদেন",
    cardBankDesc: "প্রবাস থেকে পাঠান",

    cardSafiBadge: "ইন-হাউস ব্র্যান্ড",
    cardSafiTitle: "safi সাফি",
    cardSafiDesc: "খাঁটি পণ্য সম্ভার",

    cardTelecomBadge: "রিচার্জ প্যাক",
    cardTelecomTitle: "BNB টেলিকম",
    cardTelecomDesc: "ফ্লেক্সিলোড ও অফার",

    cardShopBadge: "পণ্য অর্ডার",
    cardShopTitle: "BNB সুপার শপ",
    cardShopDesc: "আমানত দিয়ে ক্রয়",

    cardRationBadge: "কার্ড হোল্ডার",
    cardRationTitle: "BNB রেশন কার্ড",
    cardRationDesc: "পাইকারি সুবিধা ও ছাড়",

    cardCourierBadge: "ইন্সট্যান্ট ফার্স্ট ⚡",
    cardCourierTitle: "BNB কুরিয়ার",
    cardCourierDesc: "পার্সেল ও লজিস্টিকস",

    cardAgentBadge: "এজেন্ট পোর্টাল",
    cardAgentTitle: "BNB এজেন্ট",
    cardAgentDesc: "লাভজনক ক্যারিয়ার",

    cardAboutBadge: "পরিচিতি ও গাইড",
    cardAboutTitle: "BNB লক্ষ্যমাত্রা",
    cardAboutDesc: "কোম্পানি প্রোফাইল",

    cardBapBadge: "ন্যাশনাল গেটওয়ে",
    cardBapTitle: "BNB বাংলাদেশ এডমিন প্যানেল",
    cardBapDesc: "ভেরিফিকেশন ও তথ্য সেবা"
  },
  serviceStatus: {
    samity: true,
    bank: true,
    telecom: true,
    shop: true,
    qard: true,
    safedeals: true,
    safi: true,
    ration: true,
    chat: true,
    agent: true,
    about: true,
    bap: true
  },
  admobConfig: {
    enabled: true,
    grossRewardPerAd: 1.0,
    companyCommissionRate: 0.20,
    interstitialDailyCap: 3,
    usdToBdtRate: 120,
    minWithdrawUsd: 1
  },
  maintenanceMode: false,
  maintenanceTitle: "আমরা আপডেট করছি",
  maintenanceDescription: "আপনাদের জন্য আরও উন্নত, দ্রুত ও নিরাপদ সেবা নিশ্চিত করতে আমাদের সিস্টেম বর্তমানে আপডেট করা হচ্ছে।",
  maintenanceEstimatedTime: "৩০ - ৬০ মিনিট",
  maintenanceAnimationUrl: "https://lottie.host/e2c079f4-0544-463f-9177-3e0a0d9bdf11/1qLzO2S2gN.json", // standard gear/maintenance lottie
  maintenanceLogoUrl: "",
  maintenanceBgUrl: "",
  forceUpdateActive: false,
  emailMigrationPopupEnabled: true,
  minAppVersion: "2.0",
  latestAppVersion: "2.0",
  downloadLink: "https://play.google.com/store/apps/details?id=com.bnb.business",
  updateTitle: "নতুন সংস্করণ উপলব্ধ!",
  updateDescription: "BNB BUSINESS Network Bangladesh-এর নতুন আপডেট প্রকাশিত হয়েছে। অ্যাপ ব্যবহার চালিয়ে যেতে হলে নতুন ভার্সন ইনস্টল করা বাধ্যতামূলক।",
  telecomDefaultSlabs: [
    { amount: 20, cashback: 0 },
    { amount: 50, cashback: 5 },
    { amount: 100, cashback: 0 },
    { amount: 500, cashback: 0 }
  ],
  oneSignalAppId: "",
  oneSignalRestApiKey: "",
  sectionIcons: {
    samity: "/samity_logo.svg"
  },
  corporateGuide: {
    rules: `১. ১০০% সততা ও নিয়মানুবর্তিতা বজায় রাখতে হবে।
২. আমাদের সকল সেবামূলক কার্যক্রম ও সুদমুক্ত করযে হাসানা ফান্ড শুধুমাত্র নিবন্ধিত মেম্বারদের জন্য প্রযোজ্য।
৩. হিসাব খাতার সকল হিসাব সঠিক ও স্বচ্ছভাবে পরিচালনা করতে হবে।
৪. অ্যাপের কোনো প্রকার অপব্যবহার বা নিয়ম অমান্য করলে মেম্বারশিপ বাতিল হতে পারে।`,
    futurePlans: `১. অতি শীঘ্রই আমাদের গ্রাহকদের জন্য সুদমুক্ত ক্ষুদ্র ব্যবসা ঋণ সুবিধা চালু করা হবে।
২. সারা বাংলাদেশে উপজেলাভিত্তিক এজেন্ট ও প্রতিনিধি নিয়োগ প্রক্রিয়া সম্পন্ন করা।
৩. সাফি প্রিমিয়াম ইন-হাউস ব্রান্ডের নিজস্ব আউটলেট চালু করা।
৪. আন্তর্জাতিক রেমিট্যান্স ক্যাশ পোর্টালের গতি আরও উন্নত করা।`,
    mission: `আমাদের মূল লক্ষ্য হল প্রযুক্তির সঠিক ব্যবহারের মাধ্যমে একটি সুদমুক্ত, বৈষম্যহীন ও স্বনির্ভর অর্থনৈতিক সমাজ বিনির্মাণ করা। গ্রামীণ ও সুবিধাবঞ্চিত ক্ষুদ্র ব্যবসায়ী এবং প্রবাসী ভাই-বোনদের সঞ্চয় একত্রিত করে বড় আকারের লাভজনক যৌথ উদ্যোগে রূপান্তরের মাধ্যমে সবার সামাজিক সমৃদ্ধি অর্জন করা।`,
    feedback: `আমাদের সেবা ও অ্যাপের মান আরও উন্নত করার জন্য আপনার যেকোনো মূল্যবান মতামত, অভিযোগ অথবা পরামর্শ আমাদের কাছে অত্যন্ত গুরুত্বপূর্ণ। সরাসরি কল করুন আমাদের হেল্প ডেস্কে অথবা ইমেইল করুন networkbangladeshambbusiness@gmail.com ঠিকানায়।`
  }
};

export const DEFAULT_SAMITY_INVESTMENTS: import('../types').SamityInvestment[] = [];

export async function loadAppConfig(): Promise<AppConfig> {
  let cachedLocal: Partial<AppConfig> = {};
  try {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('amb_app_config');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') {
          cachedLocal = parsed;
        }
      }
    }
  } catch (e) {}

  try {
    const configRef = doc(db, 'system_settings', 'app_config');
    const mainConfigRef = doc(db, 'app_config', 'main');
    const iconsRef = doc(db, 'system_settings', 'section_icons');

    const [docSnap, mainSnap, iconsSnap] = await Promise.all([
      getDoc(configRef).catch(() => null),
      getDoc(mainConfigRef).catch(() => null),
      getDoc(iconsRef).catch(() => null)
    ]);

    if (!docSnap && !mainSnap && !iconsSnap) {
      return { ...DEFAULT_CONFIG, ...cachedLocal } as AppConfig;
    }

    const mainData = (mainSnap && mainSnap.exists()) ? (mainSnap.data() as any) : {};
    const sysData = (docSnap && docSnap.exists()) ? (docSnap.data() as any) : {};

    let data: any = { ...mainData, ...sysData };
    if (mainData.logoUrl && !data.logoUrl) data.logoUrl = mainData.logoUrl;
    if (mainData.dashboardBanners?.length && (!data.dashboardBanners || data.dashboardBanners.length === 0)) {
      data.dashboardBanners = mainData.dashboardBanners;
    }
    if (mainData.bottomBanners?.length && (!data.bottomBanners || data.bottomBanners.length === 0)) {
      data.bottomBanners = mainData.bottomBanners;
    }

    let rawIcons: Record<string, any> = {
      ...(cachedLocal.customGridIcons || {}),
      ...(cachedLocal.sectionIcons || {}),
      ...(mainData.customGridIcons || {}),
      ...(mainData.sectionIcons || {}),
      ...(sysData.customGridIcons || {}),
      ...(sysData.sectionIcons || {})
    };
    if (iconsSnap && iconsSnap.exists()) {
      rawIcons = { ...rawIcons, ...(iconsSnap.data() || {}) };
    }

    const iconsData = filterValidSectionIcons(rawIcons);

    // Safely strip heavy fields from local data object
    delete data.customGridIcons;
    delete data.sectionIcons;
    delete data.mandatoryNoticeResponses;

    data.sectionIcons = iconsData;
    data.customGridIcons = iconsData;

    if (!data.globalTexts) {
      data.globalTexts = {};
    }
    if (data.globalTexts.cardSafeDealsTitle === "BNB নিরাপদ ডিল" || !data.globalTexts.cardSafeDealsTitle) {
      data.globalTexts.cardSafeDealsTitle = "BNB নিরাপদ লেনদেন";
    }
    if (data.globalTexts.cardBankTitle === "BNB লেনদেন" || !data.globalTexts.cardBankTitle) {
      data.globalTexts.cardBankTitle = "MY BNB লেনদেন";
    }
    if (data.escrowTicker === "BNB নিরাপদ ডিলঃ যেকোনো প্রোডাক্ট কুরিয়ার কন্ডিশনে ক্রয়ের পূর্বে এসক্রো ডিল বুকিং করে আপনার মেইন ব্যালেন্সের পেমেন্ট নিরাপদ করুন।" || !data.escrowTicker) {
      data.escrowTicker = "BNB নিরাপদ লেনদেনঃ যেকোনো প্রোডাক্ট কুরিয়ার কন্ডিশনে ক্রয়ের পূর্বে এসক্রো ডিল বুকিং করে আপনার মেইন ব্যালেন্সের পেমেন্ট নিরাপদ করুন।";
    }

    if (!data.safeDealsConfig) {
      data.safeDealsConfig = { ...(DEFAULT_CONFIG.safeDealsConfig as any) };
    } else {
      data.safeDealsConfig = { ...(DEFAULT_CONFIG.safeDealsConfig as any), ...data.safeDealsConfig };
    }

    if (!data.admobConfig) {
      data.admobConfig = { ...(DEFAULT_CONFIG.admobConfig as any) };
    } else {
      data.admobConfig = { ...(DEFAULT_CONFIG.admobConfig as any), ...data.admobConfig };
    }

    // Strictly respect Admin's saved paymentBanks from Firestore (even if empty [])
    const hasFirestorePaymentBanks =
      Array.isArray(sysData.paymentBanks) ||
      sysData.paymentBanksCustomized === true ||
      Array.isArray(mainData.paymentBanks) ||
      mainData.paymentBanksCustomized === true;

    const resolvedPaymentBanks = Array.isArray(sysData.paymentBanks)
      ? sysData.paymentBanks
      : sysData.paymentBanksCustomized === true
      ? []
      : Array.isArray(mainData.paymentBanks)
      ? mainData.paymentBanks
      : mainData.paymentBanksCustomized === true
      ? []
      : Array.isArray(cachedLocal.paymentBanks)
      ? cachedLocal.paymentBanks
      : DEFAULT_CONFIG.paymentBanks;

    return {
      ...DEFAULT_CONFIG,
      ...cachedLocal,
      ...data,
      paymentBanks: resolvedPaymentBanks,
      paymentBanksCustomized: hasFirestorePaymentBanks || Boolean(cachedLocal.paymentBanksCustomized),
      sectionIcons: iconsData,
      customGridIcons: iconsData
    } as AppConfig;
  } catch (err) {
    console.warn("Failed to load DB config, using cached/default values:", err);
    return { ...DEFAULT_CONFIG, ...cachedLocal } as AppConfig;
  }
}

export function computeSafeDealsFee(
  amount: number,
  cfg?: AppConfig['safeDealsConfig'] | null
): number {
  const amt = Math.max(0, Number(amount) || 0);
  if (!cfg || cfg.feeMode === 'free' || amt <= 0) return 0;
  const pct = Math.max(0, Number(cfg.feePercent) || 0);
  const fix = Math.max(0, Number(cfg.feeFixed) || 0);
  if (cfg.feeMode === 'percent') {
    return Math.round(((amt * pct) / 100) * 100) / 100;
  }
  if (cfg.feeMode === 'fixed') {
    return Math.round(fix * 100) / 100;
  }
  // 'both'
  return Math.round((((amt * pct) / 100) + fix) * 100) / 100;
}

export function sanitizeConfig(obj: any): any {
  if (obj === undefined) return null;
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) {
    return obj.map(item => sanitizeConfig(item));
  }
  const result: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      result[key] = sanitizeConfig(value);
    }
  }
  return result;
}

export async function saveAppConfig(newConfig: AppConfig): Promise<void> {
  try {
    const configRef = doc(db, 'system_settings', 'app_config');
    const mainConfigRef = doc(db, 'app_config', 'main');
    const iconsRef = doc(db, 'system_settings', 'section_icons');
    
    const sanitized = sanitizeConfig(newConfig);
    
    // Save heavy icon maps to dedicated system_settings/section_icons document
    const iconsData = filterValidSectionIcons({ ...(sanitized.sectionIcons || {}), ...(sanitized.customGridIcons || {}) });
    if (Object.keys(iconsData).length > 0) {
      await setDoc(iconsRef, iconsData, { merge: true }).catch(() => null);
    }

    // Strip heavy fields before writing to app_config to guarantee document size stays < 20 KB
    const lightConfig = stripHeavyConfigFields(sanitized);

    await Promise.all([
      setDoc(configRef, lightConfig, { merge: true }),
      setDoc(mainConfigRef, lightConfig, { merge: true }).catch(() => null)
    ]);

    try {
      localStorage.setItem('amb_app_config', JSON.stringify({ ...DEFAULT_CONFIG, ...sanitized, sectionIcons: iconsData, customGridIcons: iconsData }));
    } catch (e) {}
  } catch (err) {
    console.error("Failed to save DB config:", err);
    throw err;
  }
}

export async function saveSectionIcon(sectionKey: string, iconDataUrl: string): Promise<void> {
  try {
    const iconsRef = doc(db, 'system_settings', 'section_icons');
    if (!iconDataUrl || iconDataUrl.trim() === '') {
      if (sectionKey === 'samity') {
        await setDoc(iconsRef, { samity: "/samity_logo.svg" }, { merge: true });
      } else {
        await updateDoc(iconsRef, {
          [sectionKey]: deleteField()
        });
      }
    } else {
      await setDoc(iconsRef, {
        [sectionKey]: iconDataUrl
      }, { merge: true });
    }

    // Remove from app_config if legacy key still exists to keep app_config slim
    try {
      const configRef = doc(db, 'system_settings', 'app_config');
      await updateDoc(configRef, {
        [`sectionIcons.${sectionKey}`]: deleteField(),
        sectionIcons: deleteField()
      });
    } catch (e) {
      // Ignored if key doesn't exist
    }
    
    try {
      const cached = localStorage.getItem('amb_app_config');
      if (cached) {
        const parsed = JSON.parse(cached);
        parsed.sectionIcons = parsed.sectionIcons || {};
        if (!iconDataUrl) {
          if (sectionKey === 'samity') {
            parsed.sectionIcons.samity = "/samity_logo.svg";
          } else {
            delete parsed.sectionIcons[sectionKey];
          }
        } else {
          parsed.sectionIcons[sectionKey] = iconDataUrl;
        }
        localStorage.setItem('amb_app_config', JSON.stringify(parsed));
      }
    } catch (e) {}
  } catch (err) {
    console.error("Failed to update section icon in Firestore:", err);
    throw err;
  }
}


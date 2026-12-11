import { useState, useEffect } from 'react';
import { translateBnbText } from './bnbTranslator';

export type Language = 'bn' | 'en';

const BANGLA_DIGIT_MAP: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9'
};

/**
 * Normalizes any Bangla digits (০-৯) to standard English digits (0-9).
 * System rule: All digits across the entire app must always render as 0-9.
 */
export function toEnglishDigits(input: string | number | null | undefined): string {
  if (input === null || input === undefined) return '';
  return String(input).replace(/[০-৯]/g, (d) => BANGLA_DIGIT_MAP[d] ?? d);
}

export function formatEnglishNumber(
  value: number | string | null | undefined,
  options?: Intl.NumberFormatOptions
): string {
  const num = typeof value === 'number' ? value : Number(toEnglishDigits(value ?? 0));
  if (!Number.isFinite(num)) return '0';
  return toEnglishDigits(num.toLocaleString('en-US', options));
}

export function formatDateTimeEnglishDigits(
  dateInput: Date | string | number = new Date(),
  lang: Language = getStoredLanguage()
): string {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(date.getTime())) return '';
  const formatted = date.toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
  return toEnglishDigits(formatted);
}

export const translations: Record<Language, Record<string, string>> = {
  bn: {
    // Top Bar & General App
    appTitle: 'বিজনেস নেটওয়ার্ক বাংলাদেশ (BNB)',
    appSubtitle: 'মাল্টিপারপাস কো-অপারেটিভ সোসাইটি লিমিটেড',
    home: 'হোম',
    balance: 'ব্যালেন্স',
    sendMoney: 'সেন্ড মানি',
    transactions: 'লেনদেন',
    investment: 'বিনিয়োগ',
    profile: 'প্রোফাইল',
    settings: 'সেটিংস',
    notifications: 'নোটিফিকেশন',
    deposit: 'টাকা জমা',
    withdraw: 'টাকা উত্তোলন',
    failed: 'ব্যর্থ',
    navHome: 'হোম',
    navSendMoney: 'সেন্ড মানি',
    navAutoAddMoney: 'অটো এড মানি',
    navTransactions: 'লেনদেন',
    navProfile: 'প্রোফাইল',
    dashboard: 'ড্যাশবোর্ড',
    adminPanel: 'এডমিন প্যানেল',
    userView: 'ইউজার ভিউ',
    active: 'সক্রিয়',
    inactive: 'নিষ্ক্রিয়',
    pending: 'অপেক্ষমাণ',
    approved: 'অনুমোদিত',
    rejected: 'বাতিলকৃত',
    success: 'সফল',
    error: 'ত্রুটি',
    warning: 'সতর্কতা',
    back: 'ফিরে যান',
    close: 'বন্ধ করুন',
    save: 'সংরক্ষণ করুন',
    cancel: 'বাতিল',
    confirm: 'নিশ্চিত করুন',
    delete: 'মুছে ফেলুন',
    edit: 'সম্পাদনা',
    update: 'আপডেট করুন',
    submit: 'দাখিল করুন',
    search: 'খুঁজুন',
    filter: 'ফিল্টার',
    refresh: 'রিফ্রেশ',
    copy: 'কপি করুন',
    copied: 'কপি হয়েছে',
    loading: 'লোড হচ্ছে...',
    noData: 'কোনো তথ্য পাওয়া যায়নি',
    announcement: 'ঘোষণা',
    enabled: 'চালু',
    disabled: 'বন্ধ',
    on: 'চালু',
    off: 'বন্ধ',
    muted: 'মিউট',
    unmuted: 'আনমিউট',

    // User Profile & Balances
    memberId: 'সদস্য আইডি',
    role: 'পদবী',
    generalMember: 'সাধারণ সদস্য',
    owner: 'মালিক',
    shareholder: 'শেয়ার হোল্ডার',
    investor: 'ইনভেস্টর',
    supporter: 'সাপোর্টার',
    mainBalance: 'মেইন ব্যালেন্স',
    samitySavings: 'সমিতি সঞ্চয়',
    telecomBalance: 'রিচার্জ ব্যালেন্স',
    superShopBalance: 'মেইন ওয়ালেট',
    dueLoan: 'বকেয়া ঋণ',
    lockedBalance: 'লকড ব্যালেন্স',
    pendingBalance: 'অপেক্ষমাণ ব্যালেন্স',
    totalSavings: 'মোট সঞ্চয়',

    // Main Actions
    addMoney: 'টাকা জমা',
    withdrawMoney: 'টাকা উত্তোলন',
    ourInvestments: 'আমাদের বিনিয়োগ',
    investmentsAndPolicies: 'বিনিয়োগ ও নীতিমালা',
    tapToViewBalance: 'ব্যালেন্স দেখতে ট্যাপ করুন',
    notificationCenter: 'নোটিফিকেশন সেন্টার',
    defaultTickerText: 'ব্যবসা নেটওয়ার্ক বাংলাদেশ সমবায় ও রিচার্জ পোর্টাল-এ আপনাকে স্বাগতম। আমাদের সাথে আপনার ব্যবসায়িক লেনদেন নিরাপদ ও 100% বিশ্বস্ত।',

    // Home 12 Service Card Titles
    cardSamityTitle: 'BNB কোম্পানি ইনভেস্টর',
    cardSafeDealsTitle: 'BNB নিরাপদ লেনদেন',
    cardQardTitle: 'BNB কর্জে হাসানা',
    cardBankTitle: 'MY BNB লেনদেন',
    cardTelecomTitle: 'BNB টেলিকম',
    cardRationTitle: 'BNB রেশন কার্ড',
    cardSalaryTitle: 'BNB অটো সেলারি পে',
    cardSafiTitle: 'safi সাফি',
    cardAutoRechargeTitle: 'BNB অটো রিচার্জ',
    cardBillPayTitle: 'BNB বিল পে',
    cardAgentTitle: 'BNB এজেন্ট',
    cardTargetTitle: 'BNB লক্ষ্যমাত্রা',

    // Profile Menu (Pure Bangla — Zero Mixed English)
    profileAndAccount: 'প্রোফাইল ও অ্যাকাউন্ট',
    profileMenuTitle: 'প্রোফাইল ও সেটিংস',
    viewFullProfile: 'সম্পূর্ণ প্রোফাইল দেখুন',
    menuSecurity: 'নিরাপত্তা',
    menuSecurityDesc: 'পিন পরিবর্তন, বায়োমেট্রিক, টু-স্টেপ ও ডিভাইস সুরক্ষা',
    menuSettings: 'সেটিংস',
    menuSettingsDesc: 'থিম মোড, নোটিফিকেশন অ্যালার্ট ও ভাষা পরিবর্তন',
    menuInformation: 'তথ্য',
    menuInformationDesc: 'ব্যবহারের নিয়ম, শর্তাবলী, গোপনীয়তা ও সুরক্ষা নীতি',
    menuAbout: 'আমাদের সম্পর্কে',
    menuAboutDesc: 'প্রতিষ্ঠান পরিচিতি, যোগাযোগ ও অ্যাপ সংস্করণ',
    menuLogout: 'লগআউট',
    menuLogoutDesc: 'অ্যাকাউন্ট থেকে নিরাপদভাবে প্রস্থান করুন',

    // Security Sub-page
    securityTitle: 'নিরাপত্তা',
    securitySubtitle: 'আপনার অ্যাকাউন্টের নিরাপত্তা ব্যবস্থা পরিচালনা করুন',
    changePin: 'পিন পরিবর্তন',
    changePinDesc: 'আপনার 4 সংখ্যার গোপন পিন পরিবর্তন করুন',
    currentPinLabel: 'বর্তমান 4 সংখ্যার পিন',
    newPinLabel: 'নতুন 4 সংখ্যার পিন',
    confirmNewPinLabel: 'নতুন পিন পুনরায় দিন',
    changePinInstantNote: 'সঠিক বর্তমান পিন দিলে তাৎক্ষণিকভাবে নতুন পিন কার্যকর হবে।',
    pinChangedSuccess: 'আপনার 4 সংখ্যার পিন সফলভাবে পরিবর্তন হয়েছে।',
    pinMismatchError: 'নতুন দুইবার দেওয়া পিন মেলেনি।',
    pinLengthError: 'অনুগ্রহ করে সঠিক 4 সংখ্যার পিন লিখুন।',
    pinSameError: 'নতুন পিন বর্তমান পিনের থেকে আলাদা হতে হবে।',

    biometricTitle: 'ফিঙ্গারপ্রিন্ট ও বায়োমেট্রিক',
    biometricDesc: 'ডিভাইসের আসল ফিঙ্গারপ্রিন্ট সেন্সর দিয়ে নিরাপদ যাচাই',
    biometricActive: 'সক্রিয় রয়েছে',
    biometricInactive: 'চালু করা নেই',
    biometricEnableBtn: 'ফিঙ্গারপ্রিন্ট সেট ও চালু করুন',
    biometricTestBtn: 'ফিঙ্গারপ্রিন্ট যাচাই পরীক্ষা করুন',
    biometricDisableBtn: 'বায়োমেট্রিক বন্ধ করুন',
    biometricSupportedNote: 'এই ডিভাইসে আসল বায়োমেট্রিক সেন্সর পাওয়া গেছে।',
    biometricUnsupportedNote: 'এই ডিভাইস বা ব্রাউজার পরিবেশে বায়োমেট্রিক সেন্সর সমর্থিত নয়।',

    twoStepTitle: 'টু-স্টেপ ভেরিফিকেশন',
    twoStepDesc: 'লগইন এবং লগআউটের সময় অতিরিক্ত 6 সংখ্যার নিরাপত্তা কোড',
    twoStepRuleNote: 'এই 6 সংখ্যার পাসকোড শুধুমাত্র লগইন ও লগআউটের সময় একবার করে চাইবে। অ্যাপ ব্যবহারের সময় নিয়মিত 4 সংখ্যার পিনই যথেষ্ট।',
    twoStepEnableBtn: 'টু-স্টেপ ভেরিফিকেশন চালু করুন',
    twoStepChangeBtn: '6 সংখ্যার কোড পরিবর্তন করুন',
    twoStepDisableBtn: 'টু-স্টেপ ভেরিফিকেশন বন্ধ করুন',
    twoStepEnter6Digit: '6 সংখ্যার পাসকোড লিখুন',
    twoStepConfirm6Digit: '6 সংখ্যার পাসকোড পুনরায় লিখুন',
    twoStepCurrent6Digit: 'বর্তমান 6 সংখ্যার পাসকোড লিখুন',

    logoutAllTitle: 'সব ডিভাইস থেকে লগআউট',
    logoutAllDesc: 'কোন কোন ফোনে লগইন আছে দেখুন, রেখে দিন বা লগআউট করুন',
    logoutAllWarning: 'এতে নিশ্চিত করলে আপনার অ্যাকাউন্টে লগইন থাকা সব অন্য ডিভাইস সাথে সাথে লগআউট হয়ে যাবে এবং এই ডিভাইস থেকেও প্রস্থান করা হবে।',
    logoutAllBtn: 'সব ডিভাইস থেকে লগআউট করুন',
    activeDevicesCountLabel: 'বর্তমানে লগইনকৃত ডিভাইস',
    devicesUnit: 'টি ফোন / ডিভাইস',
    phoneNameLabel: 'ফোনের নাম',
    modelNumberLabel: 'মডেল নাম্বার',
    thisDeviceLabel: 'এই ডিভাইস',
    otherDeviceLabel: 'অন্য ডিভাইস',
    keepDeviceBtn: 'রেখে দিন',
    deviceKeptStatus: 'রেখে দেওয়া হয়েছে',
    deviceKeptMsg: 'ডিভাইসটি লগইন অবস্থায় রেখে দেওয়া হয়েছে।',
    logoutThisDeviceBtn: 'লগআউট করুন',
    confirmLogoutDeviceMsg: 'এই ডিভাইসটি লগআউট করতে চান?',
    confirmLogoutAllMsg: 'সব ডিভাইস থেকে এখনই লগআউট করতে চান?',
    noActiveDevicesMsg: 'এই মুহূর্তে কোনো সক্রিয় ডিভাইস পাওয়া যায়নি।',
    loadingDevicesMsg: 'লগইনকৃত ডিভাইসের তালিকা লোড হচ্ছে...',
    deviceLoggedOutSuccess: 'নির্বাচিত ডিভাইসটি সফলভাবে লগআউট করা হয়েছে।',

    deleteAccountTitle: 'অ্যাকাউন্ট স্থায়ীভাবে মুছুন',
    deleteAccountDesc: 'অ্যাকাউন্ট নিষ্ক্রিয় ও ব্যক্তিগত তথ্য স্থায়ীভাবে অপসারণ করুন',
    deleteAccountLegalNotice: 'আইন ও প্রাতিষ্ঠানিক নীতিমালা অনুযায়ী আপনার সকল আর্থিক লেনদেনের ইতিহাস ও হিসাবের রেকর্ড সংরক্ষিত থাকবে। অ্যাকাউন্ট মুছে ফেললে পুনরায় এই অ্যাকাউন্ট দিয়ে লগইন করা যাবে না।',
    deleteAccountCheckbox: 'আমি বুঝেছি যে অ্যাকাউন্ট স্থায়ীভাবে বন্ধ হবে এবং আর্থিক লেনদেনের রেকর্ড আইন অনুযায়ী সংরক্ষিত থাকবে।',
    deleteAccountBtn: 'স্থায়ীভাবে অ্যাকাউন্ট মুছুন',

    // Settings Sub-page
    settingsTitle: 'সেটিংস',
    settingsSubtitle: 'অ্যাপের প্রদর্শন, শব্দ ও ভাষা পছন্দ নির্ধারণ করুন',
    themeSettingTitle: 'থিম মোড',
    themeLight: 'লাইট মোড',
    themeDark: 'ডার্ক মোড',
    themeSettingDesc: 'দিনের আলো বা রাতের ব্যবহারের জন্য স্ক্রিন থিম পরিবর্তন করুন',
    notificationSettingTitle: 'নোটিফিকেশন',
    notificationSettingDesc: 'জরুরি লেনদেন ও ঘোষণা সংক্রান্ত পপ-আপ নোটিফিকেশন চালু বা বন্ধ করুন',
    notificationMuteTitle: 'নোটিফিকেশন সাউন্ড',
    notificationMuteDesc: 'নোটিফিকেশন আসার শব্দ চালু বা নিঃশব্দ করুন',
    languageSettingTitle: 'অ্যাপের ভাষা',
    languageSettingDesc: 'সম্পূর্ণ অ্যাপের ভাষা বাংলা অথবা ইংরেজিতে পরিবর্তন করুন (সংখ্যা সর্বদা 0-9 থাকবে)',
    banglaLangName: 'বাংলা',
    englishLangName: 'English',

    // Information & About Sub-pages
    infoTitle: 'তথ্য',
    infoSubtitle: 'ব্যবহার নির্দেশিকা, নিয়মাবলী ও গোপনীয়তা নীতি',
    aboutTitle: 'আমাদের সম্পর্কে',
    aboutSubtitle: 'বিজনেস নেটওয়ার্ক বাংলাদেশ পরিচিতি ও যোগাযোগ',

    // Logout Modal
    confirmLogoutTitle: 'অ্যাকাউন্ট থেকে লগআউট',
    confirmLogout: 'আপনি কি নিশ্চিত যে আপনার অ্যাকাউন্ট থেকে লগআউট করতে চান?',
    confirmLogoutTwoStepHint: 'নিরাপত্তার জন্য আপনার 6 সংখ্যার টু-স্টেপ পাসকোড দিয়ে লগআউট নিশ্চিত করুন।',
    logoutNowBtn: 'হ্যাঁ, লগআউট করুন',

    // Location & GPS System
    locationTurnOnTitle: 'আপনার লোকেশন চালু করুন',
    locationTurnOnSubtitle: 'নিরাপদ লেনদেন এবং নিকটস্থ এজেন্ট ও কুরিয়ার সেবা পেতে ফোনের লোকেশন চালু করুন।',
    locationTurnOnBtn: 'লোকেশন চালু করুন',
    locationOpenSettingsBtn: 'লোকেশন সেটিংস খুলুন',
    locationOpenAppSettingsBtn: 'অ্যাপ সেটিংস খুলুন',
    locationLaterBtn: 'পরে করবো',
    locationRetryBtn: 'আবার চেষ্টা করুন',
    locationSuccessMsg: 'আপনার বর্তমান অবস্থান সফলভাবে শনাক্ত করা হয়েছে।',
    locationGpsDisabledError: 'আপনার ফোনের GPS / লোকেশন সার্ভিস বন্ধ রয়েছে। নিচের বাটনে চাপ দিয়ে লোকেশন সেটিংস থেকে এটি চালু করুন।',
    locationPermissionDeniedError: 'লোকেশন ব্যবহারের অনুমতি দেওয়া হয়নি। অনুগ্রহ করে অ্যাপটিকে লোকেশন অনুমতি দিন।',
    locationUnavailableError: 'এই মুহূর্তে আপনার অবস্থান নির্ণয় করা যাচ্ছে না। অনুগ্রহ করে খোলা জায়গায় দাঁড়িয়ে বা হাই অ্যাকুরেসি মোডে চেষ্টা করুন।',
    locationNetworkError: 'ইন্টারনেট সংযোগ না থাকায় ঠিকানা লোড করা যায়নি, তবে জিপিএস স্থানাঙ্ক সংরক্ষণ করা হচ্ছে।',
    locationTimeoutError: 'জিপিএস সিগন্যাল পেতে সময় বেশি লাগছে। অনুগ্রহ করে আবার চেষ্টা করুন।',

    // 12 Core Sections
    sec1Name: 'BNB সমবায় / কোম্পানি পোর্টাল',
    sec1Desc: 'সঞ্চয় কিস্তি, ডিভিডেন্ড ও কোম্পানি পোর্টাল',
    sec2Name: 'BNB নিরাপদ লেনদেন / গ্রুপ বাই',
    sec2Desc: 'নিরাপদ এসক্রো ও যৌথ ক্রয়ের সুবিধা',
    sec3Name: 'BNB কর্জে হাসানা / সুদমুক্ত ঋণ',
    sec3Desc: 'জরুরি প্রয়োজনে সুদমুক্ত সমবায় হাওলাত',
    sec4Name: 'BNB লেনদেন / রেমিট্যান্স লাইভ',
    sec4Desc: 'রিয়েলটাইম ব্যালেন্স স্টেটমেন্ট ও ট্রানজেকশন',
    sec5Name: 'safi সাফি / ইন-হাউস ব্র্যান্ড',
    sec5Desc: 'ভেজালমুক্ত প্রিমিয়াম ব্র্যান্ড ও কেনাকাটা',
    sec6Name: 'BNB টেলিকম / রিচার্জ ও অফার',
    sec6Desc: 'মোবাইল রিচার্জ ও অটো ড্রাইভ প্যাক',
    sec7Name: 'BNB সুপার শপ / শপ অর্ডার',
    sec7Desc: 'অর্গানিক ফুড ও নিত্যপ্রয়োজনীয় বাজার',
    sec8Name: 'BNB রেশন কার্ড / ভর্তুকি মডিউল',
    sec8Desc: 'বিশেষ ভর্তুকিযুক্ত ডিজিটাল রেশন সুবিধা',
    sec9Name: 'BNB কুরিয়ার / পার্সেল লজিস্টিকস',
    sec9Desc: 'ইনস্ট্যান্ট পার্সেল ডেলিভারি ও রাইডার',
    sec10Name: 'BNB এজেন্ট / ক্যারিয়ার পোর্টাল',
    sec10Desc: 'সারাদেশে অনুমোদিত এজেন্ট ডিরেক্টরি',
    sec11Name: 'BNB লক্ষ্যমাত্রা / কোম্পানি প্রোফাইল',
    sec11Desc: 'আমাদের মিশন, ভিশন ও করপোরেট গাইড',
    sec12Name: 'BNB বাংলাদেশ এডমিন প্যানেল',
    sec12Desc: 'মাস্টার এডমিন কন্ট্রোল ও অটোমেশন',

    // Common Messages & States
    enterPin: '4 সংখ্যার পিন কোড দিন',
    wrongPin: 'ভুল পিন কোড! পুনরায় চেষ্টা করুন।',
    actionSuccess: 'কার্যক্রম সফলভাবে সম্পন্ন হয়েছে।',
    networkError: 'ইন্টারনেট সংযোগ নেই। সংরক্ষিত তথ্য দেখানো হচ্ছে।'
  },
  en: {
    // Top Bar & General App
    appTitle: 'Business Network Bangladesh (BNB)',
    appSubtitle: 'Multipurpose Co-Operative Society Ltd.',
    home: 'Home',
    balance: 'Balance',
    sendMoney: 'Send Money',
    transactions: 'Transactions',
    investment: 'Investment',
    profile: 'Profile',
    settings: 'Settings',
    notifications: 'Notifications',
    deposit: 'Deposit',
    withdraw: 'Withdraw',
    failed: 'Failed',
    navHome: 'Home',
    navSendMoney: 'Send Money',
    navAutoAddMoney: 'Auto Add Money',
    navTransactions: 'Transactions',
    navProfile: 'Profile',
    dashboard: 'Dashboard',
    adminPanel: 'Admin Panel',
    userView: 'User View',
    active: 'Active',
    inactive: 'Inactive',
    pending: 'Pending',
    approved: 'Approved',
    rejected: 'Rejected',
    success: 'Success',
    error: 'Error',
    warning: 'Warning',
    back: 'Back',
    close: 'Close',
    save: 'Save Changes',
    cancel: 'Cancel',
    confirm: 'Confirm',
    delete: 'Delete',
    edit: 'Edit',
    update: 'Update',
    submit: 'Submit',
    search: 'Search',
    filter: 'Filter',
    refresh: 'Refresh',
    copy: 'Copy',
    copied: 'Copied',
    loading: 'Loading...',
    noData: 'No records found',
    announcement: 'Announcement',
    enabled: 'Enabled',
    disabled: 'Disabled',
    on: 'On',
    off: 'Off',
    muted: 'Muted',
    unmuted: 'Sound On',

    // User Profile & Balances
    memberId: 'Member ID',
    role: 'Member Role',
    generalMember: 'General Member',
    owner: 'Owner',
    shareholder: 'Shareholder',
    investor: 'Investor',
    supporter: 'Supporter',
    mainBalance: 'Main Balance',
    samitySavings: 'Samity Savings',
    telecomBalance: 'Recharge Balance',
    superShopBalance: 'Main Wallet',
    dueLoan: 'Due Loan',
    lockedBalance: 'Locked Balance',
    pendingBalance: 'Pending Balance',
    totalSavings: 'Total Savings',

    // Main Actions
    addMoney: 'Add Deposit',
    withdrawMoney: 'Withdraw Cash',
    ourInvestments: 'Our Investments',
    investmentsAndPolicies: 'Investments & Policies',
    tapToViewBalance: 'Tap to view balance',
    notificationCenter: 'Notification Center',
    defaultTickerText: 'Welcome to Business Network Bangladesh Cooperative & Recharge Portal. Your business transactions with us are 100% secure and trusted.',

    // Home 12 Service Card Titles
    cardSamityTitle: 'BNB Company Investor',
    cardSafeDealsTitle: 'BNB Safe Deals',
    cardQardTitle: 'BNB Qard Hasana',
    cardBankTitle: 'MY BNB Transfers',
    cardTelecomTitle: 'BNB Telecom',
    cardRationTitle: 'BNB Ration Card',
    cardSalaryTitle: 'BNB Auto Salary Pay',
    cardSafiTitle: 'Safi Shop',
    cardAutoRechargeTitle: 'BNB Auto Recharge',
    cardBillPayTitle: 'BNB Bill Pay',
    cardAgentTitle: 'BNB Agent',
    cardTargetTitle: 'BNB Target',

    // Profile Menu (Pure English)
    profileAndAccount: 'Profile & Account',
    profileMenuTitle: 'Profile & Settings',
    viewFullProfile: 'View Full Profile',
    menuSecurity: 'Security',
    menuSecurityDesc: 'Change PIN, Biometrics, Two-Step & Session Control',
    menuSettings: 'Settings',
    menuSettingsDesc: 'Theme mode, Notification preferences & App language',
    menuInformation: 'Information',
    menuInformationDesc: 'Usage guide, Rules, Terms & Privacy policy',
    menuAbout: 'About',
    menuAboutDesc: 'Organization profile, Official contact & App version',
    menuLogout: 'Logout',
    menuLogoutDesc: 'Sign out safely from your account',

    // Security Sub-page
    securityTitle: 'Security',
    securitySubtitle: 'Manage your account protection & access controls',
    changePin: 'Change PIN',
    changePinDesc: 'Update your 4-digit security PIN',
    currentPinLabel: 'Current 4-digit PIN',
    newPinLabel: 'New 4-digit PIN',
    confirmNewPinLabel: 'Confirm New 4-digit PIN',
    changePinInstantNote: 'Once current PIN is verified, your new PIN takes effect immediately.',
    pinChangedSuccess: 'Your 4-digit PIN has been updated successfully.',
    pinMismatchError: 'The new PIN entries do not match.',
    pinLengthError: 'Please enter a valid 4-digit PIN.',
    pinSameError: 'New PIN must be different from your current PIN.',

    biometricTitle: 'Fingerprint / Biometric',
    biometricDesc: 'Verify using your device physical fingerprint or biometric sensor',
    biometricActive: 'Enabled',
    biometricInactive: 'Not Enabled',
    biometricEnableBtn: 'Set Up & Enable Biometric',
    biometricTestBtn: 'Verify Biometric Sensor',
    biometricDisableBtn: 'Disable Biometric',
    biometricSupportedNote: 'Hardware biometric authenticator is available on this device.',
    biometricUnsupportedNote: 'Biometric sensor authentication is not supported in this device or environment.',

    twoStepTitle: 'Two-Step Verification',
    twoStepDesc: 'Extra 6-digit security passcode for Login and Logout',
    twoStepRuleNote: 'This 6-digit passcode is requested only once during Login and once during Logout. Regular 4-digit PIN remains unchanged during active sessions.',
    twoStepEnableBtn: 'Enable Two-Step Verification',
    twoStepChangeBtn: 'Change 6-digit Passcode',
    twoStepDisableBtn: 'Disable Two-Step Verification',
    twoStepEnter6Digit: 'Enter 6-digit passcode',
    twoStepConfirm6Digit: 'Re-enter 6-digit passcode',
    twoStepCurrent6Digit: 'Enter current 6-digit passcode',

    logoutAllTitle: 'Logout from All Devices',
    logoutAllDesc: 'View all logged-in phones, keep trusted devices, or log out',
    logoutAllWarning: 'Confirming will terminate every active session across all other devices and sign out of this device immediately.',
    logoutAllBtn: 'Logout from All Devices',
    activeDevicesCountLabel: 'Currently Logged-in Devices',
    devicesUnit: 'Device(s)',
    phoneNameLabel: 'Phone Name',
    modelNumberLabel: 'Model Number',
    thisDeviceLabel: 'This Device',
    otherDeviceLabel: 'Other Device',
    keepDeviceBtn: 'Keep',
    deviceKeptStatus: 'Kept Active',
    deviceKeptMsg: 'This device has been kept signed in.',
    logoutThisDeviceBtn: 'Log Out',
    confirmLogoutDeviceMsg: 'Log out from this device?',
    confirmLogoutAllMsg: 'Log out from all devices now?',
    noActiveDevicesMsg: 'No active devices found right now.',
    loadingDevicesMsg: 'Loading logged-in devices...',
    deviceLoggedOutSuccess: 'Selected device has been logged out successfully.',

    deleteAccountTitle: 'Delete Account Permanently',
    deleteAccountDesc: 'Permanently deactivate your account and clear personal profile details',
    deleteAccountLegalNotice: 'Financial transaction records will remain preserved according to law and institutional policy. Once deleted, this account cannot be signed into again.',
    deleteAccountCheckbox: 'I understand that my account will be permanently deleted while financial transaction records remain preserved as required by policy.',
    deleteAccountBtn: 'Delete Account Permanently',

    // Settings Sub-page
    settingsTitle: 'Settings',
    settingsSubtitle: 'Customize display appearance, alerts, and language',
    themeSettingTitle: 'Theme Mode',
    themeLight: 'Light Mode',
    themeDark: 'Dark Mode',
    themeSettingDesc: 'Switch between clean daylight and dark comfort themes',
    notificationSettingTitle: 'Notifications',
    notificationSettingDesc: 'Turn transaction and announcement alerts on or off',
    notificationMuteTitle: 'Notification Sound',
    notificationMuteDesc: 'Mute or unmute incoming alert sounds',
    languageSettingTitle: 'App Language',
    languageSettingDesc: 'Switch the entire app between Bangla and English (Digits always stay 0-9)',
    banglaLangName: 'বাংলা',
    englishLangName: 'English',

    // Information & About Sub-pages
    infoTitle: 'Information',
    infoSubtitle: 'App guide, Transaction rules, Terms & Privacy policy',
    aboutTitle: 'About',
    aboutSubtitle: 'About BNB Business Network Bangladesh & Contact info',

    // Logout Modal
    confirmLogoutTitle: 'Sign Out Confirmation',
    confirmLogout: 'Are you sure you want to log out of your account?',
    confirmLogoutTwoStepHint: 'Enter your 6-digit Two-Step Verification passcode to confirm logout.',
    logoutNowBtn: 'Yes, Log Out',

    // Location & GPS System
    locationTurnOnTitle: 'Turn On Your Location',
    locationTurnOnSubtitle: 'Enable device location for secure verification and nearby agent & courier services.',
    locationTurnOnBtn: 'Turn On Location',
    locationOpenSettingsBtn: 'Open Location Settings',
    locationOpenAppSettingsBtn: 'Open App Settings',
    locationLaterBtn: 'Not Now',
    locationRetryBtn: 'Try Again',
    locationSuccessMsg: 'Your current location has been detected successfully.',
    locationGpsDisabledError: 'Your phone GPS / Location service is turned off. Tap below to enable it from Location Settings.',
    locationPermissionDeniedError: 'Location permission was denied. Please allow location access for this app.',
    locationUnavailableError: 'Location is currently unavailable. Please enable high accuracy GPS or try outdoors.',
    locationNetworkError: 'Network error while resolving street address, saving exact GPS coordinates instead.',
    locationTimeoutError: 'GPS signal timed out. Please try again.',

    // 12 Core Sections
    sec1Name: 'BNB Samity / Investor Portal',
    sec1Desc: 'Savings installment, dividend & corporate portal',
    sec2Name: 'BNB Safe Deals / Group Buy',
    sec2Desc: 'Secure escrow & group buying deals',
    sec3Name: 'BNB Qard Hasana / Interest-Free Loan',
    sec3Desc: 'Emergency interest-free cooperative welfare fund',
    sec4Name: 'MY BNB Live Transactions & Remittance',
    sec4Desc: 'Realtime statement, history & remittance',
    sec5Name: 'Safi Premium Brand Products',
    sec5Desc: 'Pure organic premium products & shop',
    sec6Name: 'BNB Telecom Airtime & Packs',
    sec6Desc: 'Mobile recharge & automated drive packs',
    sec7Name: 'BNB Super Shop & Orders',
    sec7Desc: 'Organic groceries & everyday essentials',
    sec8Name: 'BNB Ration Card System',
    sec8Desc: 'Subsidized digital ration membership card',
    sec9Name: 'BNB Instant Courier & Logistics',
    sec9Desc: 'Instant parcel delivery & rider network',
    sec10Name: 'BNB Agent & Representative Portal',
    sec10Desc: 'Nationwide authorized representative directory',
    sec11Name: 'BNB Target & Corporate Guide',
    sec11Desc: 'Company mission, vision & official guide',
    sec12Name: 'BNB Bangladesh Admin Gateway',
    sec12Desc: 'Master administrative control & automation',

    // Common Messages & States
    enterPin: 'Enter 4-digit PIN code',
    wrongPin: 'Incorrect PIN code. Please try again.',
    actionSuccess: 'Operation completed successfully.',
    networkError: 'No internet connection. Displaying cached data.'
  }
};

/**
 * Reads the currently stored language preference from localStorage (unifies all legacy keys).
 */
export function getStoredLanguage(): Language {
  if (typeof window === 'undefined') return 'bn';
  try {
    const saved =
      localStorage.getItem('amb_app_language') ||
      localStorage.getItem('bnb_app_lang') ||
      localStorage.getItem('amb_lang');
    return saved === 'en' ? 'en' : 'bn';
  } catch {
    return 'bn';
  }
}

/**
 * Updates stored language across all persistence keys and notifies the entire app immediately.
 */
export function setStoredLanguage(lang: Language): void {
  if (typeof window === 'undefined') return;
  const clean: Language = lang === 'en' ? 'en' : 'bn';
  try {
    localStorage.setItem('amb_app_language', clean);
    localStorage.setItem('bnb_app_lang', clean);
    localStorage.setItem('amb_lang', clean);
  } catch {}
  if (typeof document !== 'undefined') {
    document.documentElement.lang = clean;
  }
  window.dispatchEvent(new CustomEvent('bnb-language-change', { detail: { lang: clean } }));
}

export function useAppLanguage(): Language {
  const [lang, setLang] = useState<Language>(() => getStoredLanguage());
  useEffect(() => {
    const handler = (e: Event) => {
      const detailLang = (e as CustomEvent)?.detail?.lang;
      setLang(detailLang === 'en' ? 'en' : detailLang === 'bn' ? 'bn' : getStoredLanguage());
    };
    const storageHandler = (e: StorageEvent) => {
      if (e.key === 'amb_app_language' || e.key === 'bnb_app_lang' || e.key === 'amb_lang') {
        setLang(getStoredLanguage());
      }
    };
    window.addEventListener('bnb-language-change', handler);
    window.addEventListener('storage', storageHandler);
    return () => {
      window.removeEventListener('bnb-language-change', handler);
      window.removeEventListener('storage', storageHandler);
    };
  }, []);
  return lang;
}

/**
 * Helper to fetch translation string by key with mandatory 0-9 English digits.
 */
export function t(key: string, lang: Language = getStoredLanguage(), params?: Record<string, string>): string {
  const dict = translations[lang] || translations.bn;
  let val = dict[key] ?? translations.en[key] ?? translations.bn[key] ?? '';
  if (!val) {
    // Graceful human-readable fallback so raw camelCase key names never leak into UI
    val = key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()).trim();
  }
  if (params) {
    Object.keys(params).forEach((pKey) => {
      val = val.replace(new RegExp(`{${pKey}}`, 'g'), params[pKey]);
    });
  }
  return toEnglishDigits(val);
}

// Dynamic text mapping for status badges, transaction types, & announcements
const DYNAMIC_MAPPINGS: Record<string, { bn: string; en: string }> = {
  // Statuses
  'পেন্ডিং': { bn: 'অপেক্ষমাণ', en: 'Pending' },
  'অনুমোদিত': { bn: 'অনুমোদিত', en: 'Approved' },
  'বাতিল': { bn: 'বাতিল', en: 'Rejected' },
  'বাতিলকৃত': { bn: 'বাতিলকৃত', en: 'Rejected' },
  'সফল': { bn: 'সফল', en: 'Success' },
  'একটিভ': { bn: 'সক্রিয়', en: 'Active' },
  'সক্রিয়': { bn: 'সক্রিয়', en: 'Active' },
  'নিষ্ক্রিয়': { bn: 'নিষ্ক্রিয়', en: 'Inactive' },

  // Balances & Categories
  'মেইন ব্যালেন্স': { bn: 'মেইন ব্যালেন্স', en: 'Main Balance' },
  'সমিতি সঞ্চয়': { bn: 'সমিতি সঞ্চয়', en: 'Samity Savings' },
  'রিচার্জ ব্যালেন্স': { bn: 'রিচার্জ ব্যালেন্স', en: 'Recharge Balance' },
  'টেলিকম ব্যালেন্স': { bn: 'রিচার্জ ব্যালেন্স', en: 'Recharge Balance' },
  'বকেয়া ঋণ': { bn: 'বকেয়া ঋণ', en: 'Due Loan' },
  'হাওলাত': { bn: 'হাওলাত', en: 'Hawlat' },
  'ক্যাশআউট': { bn: 'ক্যাশআউট', en: 'Cashout' },
  'টাকা জমা': { bn: 'টাকা জমা', en: 'Add Money' },
  'উত্তোলন': { bn: 'উত্তোলন', en: 'Withdrawal' },
  'মোবাইল রিচার্জ': { bn: 'মোবাইল রিচার্জ', en: 'Mobile Recharge' },

  // Default Announcements
  'BNB কো-অপারেটিভ পোর্টালে স্বাগতম। আপনার সঞ্চয় ও মেম্বারশিপ সম্পর্কিত যে কোনো সহায়তার জন্য আমাদের হেল্পলাইনে যোগাযোগ করুন।': {
    bn: 'BNB কো-অপারেটিভ পোর্টালে স্বাগতম। আপনার সঞ্চয় ও মেম্বারশিপ সম্পর্কিত যে কোনো সহায়তার জন্য আমাদের হেল্পলাইনে যোগাযোগ করুন।',
    en: 'Welcome to BNB Cooperative Portal. Contact our helpline for any assistance regarding your savings and membership.'
  },
  'BNB এজেন্ট ও প্রতিনিধি পোর্টাল ডিরেক্টরিতে স্বাগতম। নিকটস্থ এজেন্টদের লাইভ লোকেশন দেখুন ও যোগাযোগ করুন।': {
    bn: 'BNB এজেন্ট ও প্রতিনিধি পোর্টাল ডিরেক্টরিতে স্বাগতম। নিকটস্থ এজেন্টদের লাইভ লোকেশন দেখুন ও যোগাযোগ করুন।',
    en: 'Welcome to BNB Agent & Representative Directory. View live location and contact nearby agents.'
  }
};

/**
 * Dynamic text translator for database values, notifications, & status strings (enforces 0-9 digits).
 */
export function translateDynamicText(text: string | null | undefined, lang: Language): string {
  if (!text) return '';
  const trimmed = text.trim();
  if (DYNAMIC_MAPPINGS[trimmed]) {
    return toEnglishDigits(DYNAMIC_MAPPINGS[trimmed][lang]);
  }
  return translateBnbText(trimmed, lang);
}

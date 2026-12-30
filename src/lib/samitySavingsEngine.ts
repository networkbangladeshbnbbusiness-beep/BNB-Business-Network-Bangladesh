import { doc, getDoc, updateDoc, setDoc, runTransaction, collection, addDoc, getDocs, query, where } from 'firebase/firestore';
import { db } from './firebase';
import {
  User,
  Transaction,
  SamityFrozenFineRecord,
  SamityProjectProfitLossEntry,
  SamityYearlyLockMeta,
  SAMITY_MONTHS,
  SAMITY_YEARS,
  SAMITY_QUARTERLY_MONTHS,
  getEffectiveBalance,
  normalizePaidMonthsArray,
  getUniquePaidMonthsCount,
  getEffectivePaidMonthsList
} from '../types';
import { isOfficialAdminEmail } from './adminAccessControl';

/**
 * Check if a specific month is marked as paid for a user.
 * Strictly relies on explicit recorded paid keys so future year rate changes never retroactively unpay prior months.
 */
export function isUserMonthPaid(user: User, year: number, monthId: string, monthIdx?: number): boolean {
  if (!user) return false;
  const effectivePaidList = getEffectivePaidMonthsList(user.samityPaidMonths || []);

  const cleanMonthId = monthId.toLowerCase().trim();
  const yearKey = `${year}-${cleanMonthId}`;
  if (effectivePaidList.includes(yearKey)) return true;

  const mIndex = monthIdx !== undefined ? monthIdx : SAMITY_MONTHS.findIndex(m => m.id === cleanMonthId);
  const mNum = mIndex >= 0 ? mIndex + 1 : 0;
  const mNumPad = mNum < 10 ? `0${mNum}` : `${mNum}`;

  for (const k of effectivePaidList) {
    if (k === yearKey || k === `${year}_${cleanMonthId}` || k === `${year}-${mNum}` || k === `${year}-${mNumPad}`) {
      return true;
    }
    if (year === 2026 && (k === cleanMonthId || k === `2026-${cleanMonthId}` || k === `2026-${mNum}` || k === `2026-${mNumPad}`)) {
      return true;
    }
  }

  return false;
}

/**
 * Determines the exact calendar year & 0-indexed month when a member joined Samity.
 * Members are NEVER billed or fined for months strictly earlier than their Samity join month.
 */
export function getMemberSamityStartYearMonth(user: User | any): { year: number; monthIdx: number } | null {
  if (!user) return null;

  const parseDate = (val: any): Date | null => {
    if (!val) return null;
    if (typeof val === 'object' && typeof val.seconds === 'number') {
      return new Date(val.seconds * 1000);
    }
    const d = new Date(val);
    return isNaN(d.getTime()) ? null : d;
  };

  // Prefer explicit Samity join/approval/application timestamps, then earliest explicitly paid month, then account creation date
  const explicitJoinCandidates = [
    user.samityJoinedAt,
    user.samityApprovedAt,
    user.samityAppliedAt
  ];
  let bestDate: Date | null = null;
  for (const cand of explicitJoinCandidates) {
    const parsed = parseDate(cand);
    if (parsed) {
      bestDate = parsed;
      break;
    }
  }

  // Also check explicit samityApplicationMonthKey (e.g. "2026-dec")
  if (!bestDate && typeof user.samityApplicationMonthKey === 'string' && user.samityApplicationMonthKey.includes('-')) {
    const [yrStr, mId] = user.samityApplicationMonthKey.trim().toLowerCase().split('-');
    const yr = parseInt(yrStr, 10);
    const mIdx = SAMITY_MONTHS.findIndex(m => m.id === mId);
    if (!isNaN(yr) && mIdx >= 0) {
      return { year: yr, monthIdx: mIdx };
    }
  }

  // Also inspect earliest explicitly paid month (if Admin set an earlier month, respect that earlier boundary)
  const explicitPaid = getEffectivePaidMonthsList(user.samityPaidMonths || []);
  let earliestPaid: { year: number; monthIdx: number } | null = null;
  if (explicitPaid.length > 0) {
    const [yrStr, mId] = explicitPaid[0].split('-');
    const yr = parseInt(yrStr, 10);
    const mIdx = SAMITY_MONTHS.findIndex(m => m.id === mId);
    if (!isNaN(yr) && mIdx >= 0) {
      earliestPaid = { year: yr, monthIdx: mIdx };
    }
  }

  if (!bestDate) {
    bestDate = parseDate(user.createdAt);
  }

  if (bestDate) {
    const joinYM = { year: bestDate.getFullYear(), monthIdx: bestDate.getMonth() };
    if (earliestPaid) {
      const joinOrd = joinYM.year * 12 + joinYM.monthIdx;
      const paidOrd = earliestPaid.year * 12 + earliestPaid.monthIdx;
      return paidOrd < joinOrd ? earliestPaid : joinYM;
    }
    return joinYM;
  }

  return earliestPaid;
}

/**
 * Get all unpaid months for a user up to a given month/year or across the full year/target years.
 * Strictly skips any month earlier than the member's Samity join month.
 */
export function getUnpaidSamityMonths(
  user: User,
  targetYear: number = new Date().getFullYear(),
  upToCurrentMonthOnly: boolean = false,
  enforceGracePeriod: boolean = false
): Array<{ id: string; monthNum: number; name: string; short: string; year: number; index: number }> {
  if (!user) return [];
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonthIdx = now.getMonth(); // 0 to 11
  const currentDay = now.getDate(); // 1 to 31

  // If upToCurrentMonthOnly is true and targetYear is in the future, return empty
  if (upToCurrentMonthOnly && targetYear > currentYear) {
    return [];
  }

  const startYM = getMemberSamityStartYearMonth(user);
  const startOrd = startYM ? (startYM.year * 12 + startYM.monthIdx) : 0;

  const unpaid: Array<{ id: string; monthNum: number; name: string; short: string; year: number; index: number }> = [];

  SAMITY_MONTHS.forEach((m, idx) => {
    const monthOrd = targetYear * 12 + idx;
    // Never mark months before the member joined Samity as unpaid/overdue
    if (startYM && monthOrd < startOrd) {
      return;
    }
    // If upToCurrentMonthOnly is true and targetYear is currentYear, strictly ignore future months
    if (upToCurrentMonthOnly && targetYear === currentYear && idx > currentMonthIdx) {
      return;
    }
    // If enforceGracePeriod is requested and targetYear is currentYear and this is the current month:
    // If today is <= 15th (1st to 15th of the month), member has time to pay, NOT overdue!
    if (enforceGracePeriod && targetYear === currentYear && idx === currentMonthIdx && currentDay <= 15) {
      return;
    }
    const isPaid = isUserMonthPaid(user, targetYear, m.id, idx);
    if (!isPaid) {
      unpaid.push({
        id: m.id,
        monthNum: m.monthNum,
        name: m.name,
        short: m.short,
        year: targetYear,
        index: idx
      });
    }
  });

  return unpaid;
}

/**
 * Fine calculation based on updated user rules:
 * - 1st to 15th: 0 fine (প্রতি মাসের ১৫ তারিখের ভিতরে কিস্তি পরিশোধ বাধ্যতামূলক)
 * - 16th onwards: প্রতিদিনের জন্য হাজারে ১ টাকা করে জরিমানা (প্রত্যেক কিস্তির জন্য: ৳১,০০০ = ৳১/দিন, ৳২,০০০ = ৳২/দিন, ৳৩,০০০ = ৳৩/দিন, ৳৫,০০০ = ৳৫/দিন)
 */
export function calculateSamityFine(
  dayOfMonth: number,
  totalDaysElapsed?: number,
  monthlyInstallmentAmount: number = 1000,
  ratePerThousand: number = 1
): { fineAmount: number; statusText: string; isPenalty: boolean; daysLate: number; dailyRate: number } {
  const elapsed = typeof totalDaysElapsed === 'number' ? totalDaysElapsed : dayOfMonth;
  const safeRatePerThousand = Math.max(0, Number(ratePerThousand) || 1);
  const safeInstallment = Math.max(1000, Number(monthlyInstallmentAmount) || 1000);
  const dailyRate = Math.max(1, Math.round((safeInstallment / 1000) * safeRatePerThousand));

  if (elapsed <= 15) {
    return {
      fineAmount: 0,
      statusText: '১-১৫ তারিখ: নিয়মিত কিস্তির সময় (কোনো জরিমানা নেই)',
      isPenalty: false,
      daysLate: 0,
      dailyRate
    };
  }

  // ১৬ তারিখ থেকে বকেয়া দিন গণনা (১৬ তারিখ = বকেয়ার ১ম দিন)
  const daysLate = elapsed - 15;
  const fine = daysLate * dailyRate;
  return {
    fineAmount: fine,
    statusText: `১৬ তারিখ থেকে বিলম্ব: প্রতিদিন হাজারে ৳${safeRatePerThousand} হারে ৳${dailyRate}/দিন (বকেয়া: ${daysLate} দিন = ৳${fine})`,
    isPenalty: true,
    daysLate,
    dailyRate
  };
}

/**
 * Calculates accurate overdue days and fine for any given unpaid month.
 * Enforces:
 * 1) Global Fine Switch (appConfig.autoFineEnabled !== false && appConfig.lateFineEnabled !== false)
 * 2) Individual Member Fine Switch (user.fineEnabled !== false)
 * 3) Running Current Month Rule or past unpaid overdue months
 */
export function calculateOverdueDaysAndFine(
  targetYear: number,
  targetMonthIdx: number,
  appConfigObj?: any,
  userObj?: User
): { daysLate: number; fineAmount: number; statusText: string; dailyRate: number } {
  const monthlyRate = userObj ? getUserMonthlyInstallmentRate(userObj, targetYear) : 1000;
  const ratePerThousand = Math.max(1, Number(appConfigObj?.lateFineAmount) || 1);
  const dailyRate = Math.max(1, Math.round((monthlyRate / 1000) * ratePerThousand));

  // 1. Check Global Fine Switch
  if (appConfigObj && (appConfigObj.autoFineEnabled === false || appConfigObj.lateFineEnabled === false)) {
    return { daysLate: 0, fineAmount: 0, statusText: 'গ্লোবাল জরিমানা সিস্টেম বন্ধ (OFF)', dailyRate };
  }

  // 2. Check Individual Member Fine Switch
  if (userObj && userObj.fineEnabled === false) {
    return { daysLate: 0, fineAmount: 0, statusText: 'সদস্যের জরিমানা মওকুফ সক্রিয় (OFF)', dailyRate };
  }

  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonthIdx = now.getMonth();
  const currentDay = now.getDate();

  if (targetYear > currentYear || (targetYear === currentYear && targetMonthIdx > currentMonthIdx)) {
    return { daysLate: 0, fineAmount: 0, statusText: 'ভবিষ্যৎ মাসের কিস্তি (কোনো জরিমানা নেই)', dailyRate };
  }

  if (targetYear === currentYear && targetMonthIdx === currentMonthIdx) {
    const res = calculateSamityFine(currentDay, undefined, monthlyRate, ratePerThousand);
    return { daysLate: res.daysLate, fineAmount: res.fineAmount, statusText: res.statusText, dailyRate: res.dailyRate };
  }

  // Past month in current year or earlier year: count days elapsed since the 15th of that month
  const dueDate = new Date(targetYear, targetMonthIdx, 15, 23, 59, 59);
  const todayEnd = new Date(currentYear, currentMonthIdx, currentDay, 23, 59, 59);
  const daysLate = Math.max(1, Math.floor((todayEnd.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24)));
  const fineAmount = daysLate * dailyRate;
  return {
    daysLate,
    fineAmount,
    statusText: `১৫ তারিখের পর ${daysLate} দিন বিলম্ব (৳${dailyRate}/দিন = ৳${fineAmount})`,
    dailyRate
  };
}

/**
 * Returns member's monthly installment rate for a specific calendar year (or current year by default).
 * Priority:
 * 1) Explicit year rate in user.yearlySavingsTargets[String(targetYear)]
 * 2) Member category defaults (owner=5000, shareholder=3000, investor=2000, supporter=1000)
 * 3) user.monthlySavingsTarget fallback
 */
export function getUserMonthlyInstallmentRate(user: User, year?: number): number {
  if (!user) return 1000;
  const targetYear = year || new Date().getFullYear();
  const yrKey = String(targetYear);
  const yearlyTarget = user.yearlySavingsTargets && Number(user.yearlySavingsTargets[yrKey]);
  if (yearlyTarget && yearlyTarget > 0) {
    return yearlyTarget;
  }
  if (user.memberCategory === 'owner') return 5000;
  if (user.memberCategory === 'shareholder') return 3000;
  if (user.memberCategory === 'investor') return 2000;
  if (user.memberCategory === 'supporter') return 1000;
  if (user.monthlySavingsTarget && Number(user.monthlySavingsTarget) > 0) {
    return Number(user.monthlySavingsTarget);
  }
  return 1000;
}

export function isYearMonthlyRateLockedByMember(user?: User | null, year: number = new Date().getFullYear()): boolean {
  if (!user) return false;
  return Boolean(user.yearlySavingsLocked?.[String(year)]);
}

/**
 * Returns exact Taka paid for a specific paid month key (or falls back to that year's installment rate).
 */
export function getPaidMonthAmountForUser(user: User, year: number, monthId: string, monthIdx?: number): number {
  if (!user) return 1000;
  const cleanId = (monthId || '').toLowerCase().trim();
  const mIndex = monthIdx !== undefined ? monthIdx : SAMITY_MONTHS.findIndex(m => m.id === cleanId);
  const mNum = mIndex >= 0 ? mIndex + 1 : 0;
  const mNumPad = mNum < 10 ? `0${mNum}` : `${mNum}`;
  const map = user.samityPaidMonthAmounts || {};
  const candidateKeys = [
    `${year}-${cleanId}`,
    `${year}_${cleanId}`,
    ...(mNum > 0 ? [`${year}-${mNum}`, `${year}-${mNumPad}`] : []),
    ...(year === 2026 ? [cleanId, ...(mNum > 0 ? [String(mNum), mNumPad] : [])] : [])
  ];
  for (const k of candidateKeys) {
    const v = Number(map[k]);
    if (v > 0) return v;
  }
  return getUserMonthlyInstallmentRate(user, year);
}

/**
 * Returns snapshot map of yearlySavingsTargets preserving existing/active years before setting a new year rate.
 */
export function buildPreservedYearlyTargetsMap(user: Partial<User> | null | undefined, baseYear: number = new Date().getFullYear()): Record<string, number> {
  const existing: Record<string, number> = {};
  if (user?.yearlySavingsTargets && typeof user.yearlySavingsTargets === 'object') {
    Object.entries(user.yearlySavingsTargets).forEach(([k, v]) => {
      const n = Number(v);
      if (n > 0) existing[String(k)] = n;
    });
  }
  const safeBase = Math.min(2050, Math.max(2026, baseYear));
  if (!existing[String(safeBase)] && user) {
    const fallbackBase = getUserMonthlyInstallmentRate(user as User, safeBase);
    if (fallbackBase > 0) existing[String(safeBase)] = fallbackBase;
  }
  return existing;
}

/**
 * Mandatory quarterly installments are removed.
 * All 4 Samity categories may voluntarily invest any desired amount up to 4 times per year.
 */
export function getUserQuarterlyInstallmentRate(_user: User): number {
  return 0;
}

/**
 * Check if a quarterly installment is paid for a year (jan, apr, jul, oct)
 */
export function isUserQuarterlyPaid(user: User, year: number, qId: string): boolean {
  if (!user) return false;
  const cleanQId = qId.toLowerCase().trim();
  const qKey = `${year}-${cleanQId}`;
  const extraList = Array.isArray(user.samityExtraInvestments) ? user.samityExtraInvestments : [];
  const matchingEntry = extraList.find((item) => {
    if (!item) return false;
    if (item.quarterKey === qKey) return true;
    const itemYr = Number(item.year) || Number(String(item.quarterKey || '').split('-')[0]) || 0;
    return itemYr === year && String(item.quarterId || '').toLowerCase().trim() === cleanQId;
  });
  if (matchingEntry) {
    if (matchingEntry.status === 'unpaid') return false;
    if ((Number(matchingEntry.amount) || 0) > 0) return true;
  }
  const qList = Array.isArray(user.samityQuarterlyPaidMonths) ? user.samityQuarterlyPaidMonths : [];
  return qList.includes(qKey);
}

/**
 * Returns STRICTLY eligible current month for AUTO-DEDUCTION based on new rules:
 * 1. 1st to 10th: User has freedom to pay manually. No auto deduction!
 * 2. 11th onwards: If current month installment is NOT paid, current month is candidate for auto-deduction.
 * 3. Auto payment NEVER auto-deducts past unpaid months or future months!
 * 4. Auto payment deducts strictly ONE current month installment at a time.
 */
export function getOverdueSamityMonthsForAutoDeduction(user: User): Array<{ id: string; monthNum: number; name: string; short: string; year: number; index: number }> {
  if (!user) return [];
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonthIdx = now.getMonth(); // 0-indexed
  const currentDay = now.getDate(); // 1 to 31

  // RULE 1: On 1st to 10th, member has manual payment period. NO auto deduction!
  if (currentDay < 11) {
    return [];
  }

  // RULE 1B: Never auto-deduct for a month before the member joined Samity
  const startYM = getMemberSamityStartYearMonth(user);
  if (startYM && (currentYear * 12 + currentMonthIdx) < (startYM.year * 12 + startYM.monthIdx)) {
    return [];
  }

  const currentMonth = SAMITY_MONTHS[currentMonthIdx];
  if (!currentMonth) return [];

  // RULE 2: Check if current month is paid
  const isPaid = isUserMonthPaid(user, currentYear, currentMonth.id, currentMonthIdx);
  if (!isPaid) {
    return [{
      id: currentMonth.id,
      monthNum: currentMonth.monthNum,
      name: currentMonth.name,
      short: currentMonth.short,
      year: currentYear,
      index: currentMonthIdx
    }];
  }

  return [];
}

export interface AutoDeductionResult {
  success: boolean;
  userId: string;
  userName: string;
  deductedAmount: number;
  monthsPaid: Array<{ id: string; name: string; year: number }>;
  newMainBalance: number;
  newSavingsBalance: number;
  message?: string;
  reason?: 'not_eligible' | 'no_unpaid_months' | 'insufficient_balance' | 'error' | 'already_processed';
}

/**
 * Executes automatic monthly savings deduction for a single user from their Main Balance.
 * Rule:
 * - Must be a registered Samity member (samityStatus === 'approved' or isSamityMember or monthlySavingsTarget > 0).
 * - Target rate per month (e.g. 1000, 2000, 5000, etc.).
 * - Only deducts FULL installment. If balance < targetRate, does NOT deduct anything.
 * - In auto-deduction, deducts at most ONE overdue month per run to strictly protect the member's wallet balance.
 * - NEVER auto-deducts future months (October, November, etc.).
 * - If today <= 9th of the month, the current month (September) has grace period and CANNOT be auto-deducted.
 */
export async function processUserSamitySavingsAutoDeduction(
  user: User,
  options?: {
    maxMonths?: number;
    specificMonths?: Array<{ id: string; year: number; name?: string }>;
    forceAdminRun?: boolean;
    isExplicitUserAction?: boolean;
    customNote?: string;
  }
): Promise<AutoDeductionResult> {
  if (!user || !user.uid) {
    return {
      success: false,
      userId: '',
      userName: '',
      deductedAmount: 0,
      monthsPaid: [],
      newMainBalance: 0,
      newSavingsBalance: 0,
      reason: 'not_eligible',
      message: 'অবৈধ ব্যবহারকারী প্রোফাইল।'
    };
  }

  // Check if user has explicitly turned off auto savings switch, or not explicitly enabled for background run
  const isExplicitAction = Boolean(options?.isExplicitUserAction || options?.forceAdminRun || (options?.specificMonths && options.specificMonths.length > 0));
  if (!isExplicitAction) {
    if (user.samityAutoSavingsActive !== true || user.samityDeactivateStatus === 'self_opted_out') {
      return {
        success: false,
        userId: user.uid,
        userName: user.name || 'সদস্য',
        deductedAmount: 0,
        monthsPaid: [],
        newMainBalance: getEffectiveBalance(user),
        newSavingsBalance: Number(user.savings) || 0,
        reason: 'not_eligible',
        message: 'আপনার সমবায় সঞ্চয় অটো-ডেবিট সক্রিয় নেই। কোনো টাকা কাটা হবে না।'
      };
    }
  }

  // Check if eligible: must have samityStatus === 'approved' or isSamityMember or monthlySavingsTarget > 0
  const isSamityMember = user.samityStatus === 'approved' || user.isSamityMember === true || (user.monthlySavingsTarget && user.monthlySavingsTarget > 0);
  if (!isSamityMember && !options?.forceAdminRun) {
    return {
      success: false,
      userId: user.uid,
      userName: user.name || 'সদস্য',
      deductedAmount: 0,
      monthsPaid: [],
      newMainBalance: getEffectiveBalance(user),
      newSavingsBalance: Number(user.savings) || 0,
      reason: 'not_eligible',
      message: 'সদস্য সমবায় সমিতিতে নিবন্ধিত নন।'
    };
  }

  const targetRate = getUserMonthlyInstallmentRate(user);
  const now = new Date();
  const currentDay = now.getDate();

  // Find unpaid months to pay
  let targetUnpaidMonths: Array<{ id: string; monthNum: number; name: string; short: string; year: number; index: number }> = [];

  if (options?.specificMonths && options.specificMonths.length > 0) {
    targetUnpaidMonths = options.specificMonths.map(sm => {
      const found = SAMITY_MONTHS.find(m => m.id === sm.id) || { id: sm.id, monthNum: 1, name: sm.name || sm.id, short: sm.id };
      const idx = SAMITY_MONTHS.findIndex(m => m.id === sm.id);
      return {
        ...found,
        year: sm.year,
        index: idx >= 0 ? idx : 0
      };
    });
  } else {
    // STRICT RULE: For auto-deduction, ONLY get overdue months!
    // NEVER include future months (October, November, etc.) and NEVER include current month if day <= 9!
    targetUnpaidMonths = getOverdueSamityMonthsForAutoDeduction(user);
  }

  if (targetUnpaidMonths.length === 0) {
    const isWithinManualPeriod = currentDay <= 10;
    const msg = isWithinManualPeriod
      ? 'প্রতি মাসের ১ থেকে ১০ তারিখ পর্যন্ত সদস্যকে নিজের ইচ্ছায় কিস্তি পরিশোধের সুযোগ দেওয়া রয়েছে। বর্তমানে কোনো বকেয়া কিস্তি নেই।'
      : 'বর্তমানে কোনো বকেয়া কিস্তি নেই। চলতি মাসের ১টি কিস্তি ইতোমধ্যে পরিশোধিত।';
    return {
      success: false,
      userId: user.uid,
      userName: user.name || 'সদস্য',
      deductedAmount: 0,
      monthsPaid: [],
      newMainBalance: getEffectiveBalance(user),
      newSavingsBalance: Number(user.savings) || 0,
      reason: 'no_unpaid_months',
      message: msg
    };
  }

  const userRef = doc(db, 'users', user.uid);

  try {
    const result = await runTransaction(db, async (transaction) => {
      const uSnap = await transaction.get(userRef);
      if (!uSnap.exists()) {
        throw new Error('ব্যবহারকারীর প্রোফাইল ডেটাবেজে পাওয়া যায়নি।');
      }

      const freshData = uSnap.data() as User;
      const liveBal = getEffectiveBalance(freshData);
      const userMonthlyTarget = getUserMonthlyInstallmentRate(freshData);

      // Must have at least 1 full installment in main balance
      if (liveBal < userMonthlyTarget) {
        return {
          success: false,
          userId: user.uid,
          userName: freshData.name || user.name || 'সদস্য',
          deductedAmount: 0,
          monthsPaid: [],
          newMainBalance: liveBal,
          newSavingsBalance: Number(freshData.savings) || 0,
          reason: 'insufficient_balance' as const,
          message: `মেইন ব্যালেন্স ৳${liveBal.toLocaleString('bn-BD')} টাকা। পূর্ণ কিস্তির পরিমাণ ৳${userMonthlyTarget.toLocaleString('bn-BD')} টাকার কম হওয়ায় কোনো টাকা কাটা হয়নি।`
        };
      }

      // Collect all truly overdue months in real-time from freshData
      let freshUnpaidList: Array<{ id: string; monthNum: number; name: string; short: string; year: number; index: number }> = [];
      if (options?.specificMonths && options.specificMonths.length > 0) {
        freshUnpaidList = options.specificMonths
          .map(sm => {
            const found = SAMITY_MONTHS.find(m => m.id === sm.id) || { id: sm.id, monthNum: 1, name: sm.name || sm.id, short: sm.id };
            const idx = SAMITY_MONTHS.findIndex(m => m.id === sm.id);
            return { ...found, year: sm.year, index: idx >= 0 ? idx : 0 };
          })
          .filter(m => !isUserMonthPaid(freshData, m.year, m.id, m.index));
      } else {
        // STRICT RULE: For auto-deduction, ONLY get overdue months!
        freshUnpaidList = getOverdueSamityMonthsForAutoDeduction(freshData);
      }

      if (freshUnpaidList.length === 0) {
        const isWithinManualPeriod = new Date().getDate() <= 10;
        return {
          success: false,
          userId: user.uid,
          userName: freshData.name || user.name || 'সদস্য',
          deductedAmount: 0,
          monthsPaid: [],
          newMainBalance: liveBal,
          newSavingsBalance: Number(freshData.savings) || 0,
          reason: 'already_processed' as const,
          message: isWithinManualPeriod
            ? 'প্রতি মাসের ১০ তারিখ পর্যন্ত নিজের ইচ্ছায় কিস্তি দেওয়ার সময় রয়েছে। ১১ তারিখে স্বয়ংক্রিয় ১টি কিস্তি কাটা হবে।'
            : 'চলতি মাসের কিস্তি ইতোমধ্যে পরিশোধিত রয়েছে।'
        };
      }

      // CRITICAL PROTECTIVE RULE:
      // Auto-deduction must NEVER sweep multiple months from the member's wallet!
      // Even if member has large balance, auto-deduction processes at most 1 overdue month at a time.
      const limit = (options?.specificMonths && options.specificMonths.length > 0)
        ? options.specificMonths.length
        : 1;
      const monthsToProcess = freshUnpaidList.slice(0, Math.min(limit, freshUnpaidList.length));

      if (monthsToProcess.length === 0) {
        return {
          success: false,
          userId: user.uid,
          userName: freshData.name || user.name || 'সদস্য',
          deductedAmount: 0,
          monthsPaid: [],
          newMainBalance: liveBal,
          newSavingsBalance: Number(freshData.savings) || 0,
          reason: 'insufficient_balance' as const,
          message: `পর্যাপ্ত ব্যালেন্স নেই। প্রতি কিস্তি ৳${userMonthlyTarget.toLocaleString('bn-BD')} BDT।`
        };
      }

      const totalToDeduct = monthsToProcess.reduce(
        (sum, m) => sum + getUserMonthlyInstallmentRate(freshData, m.year),
        0
      );
      if (liveBal < totalToDeduct) {
        return {
          success: false,
          userId: user.uid,
          userName: freshData.name || user.name || 'সদস্য',
          deductedAmount: 0,
          monthsPaid: [],
          newMainBalance: liveBal,
          newSavingsBalance: Number(freshData.savings) || 0,
          reason: 'insufficient_balance' as const,
          message: `মেইন ব্যালেন্স ৳${liveBal.toLocaleString('bn-BD')} টাকা। কিস্তি পরিশোধের জন্য ৳${totalToDeduct.toLocaleString('bn-BD')} টাকা প্রয়োজন।`
        };
      }
      const currentSavings = Number(freshData.savings) || 0;
      const newSavings = currentSavings + totalToDeduct;
      const newMainBal = Math.max(0, liveBal - totalToDeduct);
      const newShares = Math.floor(newSavings / 1000);

      const existingPaidList: string[] = Array.isArray(freshData.samityPaidMonths) ? freshData.samityPaidMonths : [];
      const newKeysToAdd = monthsToProcess.map(m => `${m.year}-${m.id}`);
      const updatedPaidMonths = normalizePaidMonthsArray([...existingPaidList, ...newKeysToAdd]);
      const updatedPaidAmounts: Record<string, number> = { ...(freshData.samityPaidMonthAmounts || {}) };
      monthsToProcess.forEach(m => {
        updatedPaidAmounts[`${m.year}-${m.id}`] = getUserMonthlyInstallmentRate(freshData, m.year);
      });

      // Update user document
      transaction.update(userRef, {
        balance: newMainBal,
        mainBalance: newMainBal,
        savings: newSavings,
        dpsBalance: newSavings,
        shares: newShares,
        samityPaidMonths: updatedPaidMonths,
        samityPaidMonthAmounts: updatedPaidAmounts,
        lastPaidMonth: `${monthsToProcess[monthsToProcess.length - 1].year}-${monthsToProcess[monthsToProcess.length - 1].id}`,
        lastAutoSavingsDeductionAt: new Date().toISOString()
      });

      // Format Bengali month labels
      const monthNamesStr = monthsToProcess.map(m => `${m.name} ${m.year}`).join(', ');

      const txRef = doc(collection(db, 'transactions'));
      const notifRef = doc(collection(db, 'user_notifications'));
      const nowIso = new Date().toISOString();
      const receiptCode = `AUTO-SAV-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

      // 1. Transaction Ledger Record (dual-indexed by userId, memberId, phone, and userPhone for 10-year durability)
      transaction.set(txRef, {
        id: txRef.id,
        userId: user.uid,
        userName: freshData.name || user.name || '',
        userPhone: freshData.phone || user.phone || '',
        phone: freshData.phone || user.phone || '',
        memberId: freshData.memberId || user.memberId || (freshData as any).customUserId || '',
        type: 'samity_deposit',
        typeLabel: `সমবায় সঞ্চয় কিস্তি কর্তন (${monthNamesStr})`,
        amount: totalToDeduct,
        status: 'approved',
        isApproved: true,
        paymentMethod: 'BNB Wallet',
        description: options?.customNote || `মেইন ব্যালেন্স থেকে ${monthNamesStr} সমবায় সঞ্চয় কিস্তি ৳${totalToDeduct.toLocaleString('bn-BD')} টাকা স্বয়ংক্রিয়ভাবে কর্তন করে সঞ্চয় ফাণ্ডে জমা করা হয়েছে।`,
        createdAt: nowIso,
        receiptNo: receiptCode
      });

      // 2. Automated User Notification (Bell icon inbox)
      transaction.set(notifRef, {
        id: notifRef.id,
        userId: user.uid,
        memberId: freshData.memberId || user.memberId || '',
        title: `✅ সমবায় সঞ্চয় অটো-জমা সম্পন্ন (${monthNamesStr})`,
        body: `আপনার মেইন ব্যালেন্স থেকে ${monthNamesStr} মাসের সঞ্চয় কিস্তি ৳${totalToDeduct.toLocaleString('bn-BD')} টাকা সফলভাবে কেটে সমবায় সঞ্চয় তহবিলে জমা করা হয়েছে। বর্তমান সঞ্চয় ব্যালেন্স: ৳${newSavings.toLocaleString('bn-BD')}।`,
        read: false,
        isPersonal: true,
        isTransactionHistory: true,
        category: 'transaction',
        createdAt: nowIso
      });

      return {
        success: true,
        userId: user.uid,
        userName: freshData.name || user.name || 'সদস্য',
        deductedAmount: totalToDeduct,
        monthsPaid: monthsToProcess.map(m => ({ id: m.id, name: m.name, year: m.year })),
        newMainBalance: newMainBal,
        newSavingsBalance: newSavings,
        message: `${monthNamesStr} মাসের সঞ্চয় কিস্তি ৳${totalToDeduct.toLocaleString('bn-BD')} টাকা সফলভাবে মেইন ব্যালেন্স থেকে কর্তন করে সঞ্চয়ে জমা করা হয়েছে।`
      };
    });

    return result;
  } catch (error: any) {
    console.error('Error in processUserSamitySavingsAutoDeduction:', error);
    return {
      success: false,
      userId: user.uid,
      userName: user.name || 'সদস্য',
      deductedAmount: 0,
      monthsPaid: [],
      newMainBalance: getEffectiveBalance(user),
      newSavingsBalance: Number(user.savings) || 0,
      reason: 'error',
      message: error?.message || 'সঞ্চয় অটো-কর্তন প্রক্রিয়াকরণে সমস্যা হয়েছে।'
    };
  }
}

/**
 * Bulk runs automatic monthly savings deduction for all eligible registered members who have unpaid months and sufficient main balance.
 */
export async function processBulkSamitySavingsAutoDeduction(
  users: User[],
  options?: {
    targetYear?: number;
  }
): Promise<{
  totalEligible: number;
  processedCount: number;
  totalCollected: number;
  skippedCount: number;
  results: AutoDeductionResult[];
}> {
  const currentYear = options?.targetYear || new Date().getFullYear();
  const eligibleMembers = users.filter(u => 
    (u.samityStatus === 'approved' || u.isSamityMember === true || (u.monthlySavingsTarget && u.monthlySavingsTarget > 0)) &&
    u.samityAutoSavingsActive !== false &&
    u.samityDeactivateStatus !== 'self_opted_out'
  );

  const results: AutoDeductionResult[] = [];
  let processedCount = 0;
  let totalCollected = 0;
  let skippedCount = 0;

  for (const member of eligibleMembers) {
    const targetRate = Math.max(1, Number(member.monthlySavingsTarget) || 1000);
    const liveBal = getEffectiveBalance(member);

    // If user doesn't even have 1 full installment, skip quickly without hitting DB
    if (liveBal < targetRate) {
      skippedCount++;
      continue;
    }

    // STRICT CHECK: Only check OVERDUE months (past months, or current month ONLY if day > 9)
    // NEVER future months (October, November, etc.)
    const overdue = getOverdueSamityMonthsForAutoDeduction(member);
    if (overdue.length === 0) {
      skippedCount++;
      continue;
    }

    // Run deduction strictly for 1 overdue month
    const res = await processUserSamitySavingsAutoDeduction(member, { maxMonths: 1 });
    results.push(res);
    if (res.success && res.deductedAmount > 0) {
      processedCount++;
      totalCollected += res.deductedAmount;
    } else {
      skippedCount++;
    }
  }

  return {
    totalEligible: eligibleMembers.length,
    processedCount,
    totalCollected,
    skippedCount,
    results
  };
}

/**
 * Scans all users or a specific user to detect any erroneously deducted future/advance months
 * (such as October, November, December 2026) and instantly refunds them to the member's Main Balance!
 */
export async function adminRefundAllFutureAdvanceMonths(
  users: User[],
  targetUid?: string
): Promise<{
  totalRefundedMembers: number;
  totalRefundedAmount: number;
  refundDetails: Array<{ uid: string; name: string; refundedMonths: string[]; refundedAmount: number }>;
}> {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonthIdx = now.getMonth(); // 8 for Sept
  const futureMonthIds = SAMITY_MONTHS.slice(currentMonthIdx + 1).map(m => m.id); // ['october', 'november', 'december']

  const targetUsers = targetUid 
    ? users.filter(u => (u.uid || (u as any).id) === targetUid)
    : users;

  let totalRefundedMembers = 0;
  let totalRefundedAmount = 0;
  const refundDetails: Array<{ uid: string; name: string; refundedMonths: string[]; refundedAmount: number }> = [];

  for (const u of targetUsers) {
    const uid = u.uid || (u as any).id;
    if (!uid) continue;

    const paidList: string[] = Array.isArray(u.samityPaidMonths) ? u.samityPaidMonths : [];
    if (paidList.length === 0) continue;

    // Find all future month keys (e.g. '2026-october', '2026-november', 'october', 'november')
    const erroneousKeys = paidList.filter(k => {
      const lower = k.toLowerCase().trim();
      return futureMonthIds.some(fId => 
        lower === `${currentYear}-${fId}` || 
        lower === `${currentYear}_${fId}` || 
        (currentYear === 2026 && lower === fId)
      );
    });

    if (erroneousKeys.length === 0) continue;

    const targetRate = Math.max(1, Number(u.monthlySavingsTarget) || 1000);
    const refundAmount = erroneousKeys.length * targetRate;
    const currentSavings = Number(u.savings) || 0;
    const currentBal = getEffectiveBalance(u);
    const newMainBal = currentBal + refundAmount;
    const newSavings = Math.max(0, currentSavings - refundAmount);
    const newShares = Math.floor(newSavings / 1000);

    const updatedPaidMonths = paidList.filter(k => !erroneousKeys.includes(k));

    try {
      const userRef = doc(db, 'users', uid);
      await updateDoc(userRef, {
        balance: newMainBal,
        mainBalance: newMainBal,
        savings: newSavings,
        dpsBalance: newSavings,
        shares: newShares,
        samityPaidMonths: updatedPaidMonths,
        updatedAt: new Date().toISOString()
      });

      const txRef = doc(collection(db, 'transactions'));
      const notifRef = doc(collection(db, 'user_notifications'));
      const nowIso = new Date().toISOString();
      const monthNames = erroneousKeys.map(k => {
        const idOnly = k.replace(`${currentYear}-`, '').replace(`${currentYear}_`, '');
        const found = SAMITY_MONTHS.find(m => m.id === idOnly);
        return found ? found.name : idOnly;
      }).join(', ');

      await setDoc(txRef, {
        id: txRef.id,
        userId: uid,
        userName: u.name || '',
        userPhone: u.phone || '',
        memberId: u.memberId || '',
        type: 'deposit',
        typeLabel: `ভুলবশত কর্তিত অগ্রিম সঞ্চয় রিফান্ড (${monthNames})`,
        amount: refundAmount,
        status: 'approved',
        isApproved: true,
        paymentMethod: 'BNB Wallet',
        description: `অগ্রিম মাসের (${monthNames}) সঞ্চয় কিস্তি ভুলবশত কর্তন হয়েছিল। এডমিন সিস্টেম কর্তৃক ৳${refundAmount.toLocaleString('bn-BD')} টাকা সদস্যের মেইন ব্যালেন্সে ফেরত প্রদান করা হয়েছে।`,
        createdAt: nowIso,
        receiptNo: `REF-ADV-${Date.now()}`
      });

      await setDoc(notifRef, {
        id: notifRef.id,
        userId: uid,
        memberId: u.memberId || '',
        title: `🔄 অগ্রিম কিস্তির ৳${refundAmount.toLocaleString('bn-BD')} টাকা মেইন ব্যালেন্সে রিফান্ড`,
        body: `আপনার একাউন্ট থেকে ভুলবশত কর্তিত অগ্রিম মাসের (${monthNames}) কিস্তির মোট ৳${refundAmount.toLocaleString('bn-BD')} টাকা সমবায় তহবিল থেকে প্রত্যাহার করে আপনার মেইন ব্যালেন্সে ফেরত জমা করা হয়েছে। আপনার নতুন মেইন ব্যালেন্স: ৳${newMainBal.toLocaleString('bn-BD')}।`,
        read: false,
        createdAt: nowIso,
        type: 'samity_refund'
      });

      totalRefundedMembers++;
      totalRefundedAmount += refundAmount;
      refundDetails.push({
        uid,
        name: u.name || 'সদস্য',
        refundedMonths: erroneousKeys,
        refundedAmount: refundAmount
      });
    } catch (err) {
      console.error('Error refunding advance month for user:', uid, err);
    }
  }

  return {
    totalRefundedMembers,
    totalRefundedAmount,
    refundDetails
  };
}

/**
 * Admin manual month settlement for a specific member.
 * Supports:
 * 1. deductFromMainBalance === true: Checks and deducts from user's app main balance.
 * 2. deductFromMainBalance === false: Direct admin credit / Cash settlement without touching user's main wallet.
 * 3. action === 'unmark': Allows admin to unmark / revert months if needed.
 */
export async function adminProcessSamityMonthSettlement({
  userId,
  year,
  monthIds,
  deductFromMainBalance = true,
  action = 'mark_paid',
  adminNote = '',
  adminName = 'এডমিন'
}: {
  userId: string;
  year: number;
  monthIds: string[];
  deductFromMainBalance?: boolean;
  action?: 'mark_paid' | 'unmark';
  adminNote?: string;
  adminName?: string;
}): Promise<{ success: boolean; message: string; user?: User }> {
  if (!userId || !monthIds || monthIds.length === 0) {
    return { success: false, message: 'সদস্য এবং অন্তত একটি মাস নির্বাচন করুন।' };
  }

  const userRef = doc(db, 'users', userId);

  try {
    const result = await runTransaction(db, async (transaction) => {
      const uSnap = await transaction.get(userRef);
      if (!uSnap.exists()) {
        throw new Error('ব্যবহারকারীর প্রোফাইল পাওয়া যায়নি।');
      }

      const freshUser = uSnap.data() as User;
      const targetRate = getUserMonthlyInstallmentRate(freshUser, year);
      const currentSavings = Number(freshUser.savings) || 0;
      const liveBal = getEffectiveBalance(freshUser);
      const existingPaidList: string[] = Array.isArray(freshUser.samityPaidMonths) ? freshUser.samityPaidMonths : [];
      const existingPaidAmounts: Record<string, number> = { ...(freshUser.samityPaidMonthAmounts || {}) };

      const monthNamesList = monthIds.map(mId => {
        const found = SAMITY_MONTHS.find(m => m.id === mId);
        return found ? `${found.name} ${year}` : `${mId} ${year}`;
      });
      const monthNamesStr = monthNamesList.join(', ');

      if (action === 'unmark') {
        // Remove the selected months from paid array and refund exact paid amount to main balance
        const keysToRemove = monthIds.map(mId => `${year}-${mId}`);
        const keysToRemoveAlt = monthIds.map(mId => `${year}_${mId}`);
        const keysToRemoveBare = year === 2026 ? monthIds : [];

        const totalRefund = monthIds.reduce(
          (sum, mId) => sum + getPaidMonthAmountForUser(freshUser, year, mId),
          0
        );

        const updatedPaidMonths = existingPaidList.filter(k => 
          !keysToRemove.includes(k) && !keysToRemoveAlt.includes(k) && !keysToRemoveBare.includes(k)
        );
        const updatedPaidAmounts = { ...existingPaidAmounts };
        keysToRemove.forEach(k => delete updatedPaidAmounts[k]);
        keysToRemoveAlt.forEach(k => delete updatedPaidAmounts[k]);
        keysToRemoveBare.forEach(k => delete updatedPaidAmounts[k]);

        const newMainBal = liveBal + totalRefund;
        const newSavings = Math.max(0, currentSavings - totalRefund);
        const newShares = Math.floor(newSavings / 1000);

        transaction.update(userRef, {
          balance: newMainBal,
          mainBalance: newMainBal,
          savings: newSavings,
          dpsBalance: newSavings,
          shares: newShares,
          samityPaidMonths: updatedPaidMonths,
          samityPaidMonthAmounts: updatedPaidAmounts,
          updatedAt: new Date().toISOString()
        });

        const txRef = doc(collection(db, 'transactions'));
        const notifRef = doc(collection(db, 'user_notifications'));
        const nowIso = new Date().toISOString();
        const receiptCode = `ADM-REF-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

        // Record Transaction
        transaction.set(txRef, {
          id: txRef.id,
          userId: userId,
          userName: freshUser.name || '',
          userPhone: freshUser.phone || '',
          memberId: freshUser.memberId || (freshUser as any).customUserId || '',
          type: 'deposit',
          typeLabel: `সমবায় সঞ্চয় প্রত্যাহার ও ব্যালেন্সে ফেরত (${monthNamesStr})`,
          amount: totalRefund,
          status: 'approved',
          isApproved: true,
          paymentMethod: 'BNB Wallet',
          description: adminNote || `এডমিন প্যানেল কর্তৃক ${monthNamesStr} সমবায় সঞ্চয় কিস্তি ৳${totalRefund.toLocaleString('bn-BD')} টাকা সমবায় তহবিল থেকে প্রত্যাহার করে মেইন ব্যালেন্সে ফেরত প্রদান করা হয়েছে।`,
          createdAt: nowIso,
          receiptNo: receiptCode
        });

        // Record Notification
        transaction.set(notifRef, {
          id: notifRef.id,
          userId: userId,
          memberId: freshUser.memberId || '',
          title: `🔄 সমবায় সঞ্চয় প্রত্যাহার ও ব্যালেন্সে ফেরত (${monthNamesStr})`,
          body: `এডমিন কর্তৃক ${monthNamesStr} মাসের সমবায় সঞ্চয় কিস্তির ৳${totalRefund.toLocaleString('bn-BD')} টাকা সমবায় তহবিল থেকে প্রত্যাহার করে আপনার মেইন ব্যালেন্সে ফেরত জমা করা হয়েছে। নতুন মেইন ব্যালেন্স: ৳${newMainBal.toLocaleString('bn-BD')}।`,
          read: false,
          createdAt: nowIso,
          type: 'samity_refund'
        });

        return {
          success: true,
          message: `${monthNamesStr} মাসের কিস্তি (৳${totalRefund.toLocaleString('bn-BD')} টাকা) সফলভাবে সমবায় সঞ্চয় থেকে প্রত্যাহার করে সদস্যের মেইন ব্যালেন্সে ফেরত দেওয়া হয়েছে।`
        };
      }

      // action === 'mark_paid'
      const totalAmount = monthIds.length * targetRate;

      if (deductFromMainBalance) {
        if (liveBal < totalAmount) {
          throw new Error(`সদস্যের মেইন ব্যালেন্স ৳${liveBal.toLocaleString('bn-BD')} টাকা। নির্বাচিত ${monthIds.length}টি মাসের জন্য ৳${totalAmount.toLocaleString('bn-BD')} টাকা পর্যাপ্ত নয়।`);
        }
      }

      const newMainBal = deductFromMainBalance ? Math.max(0, liveBal - totalAmount) : liveBal;
      const newSavings = currentSavings + totalAmount;
      const newShares = Math.floor(newSavings / 1000);

      const newKeysToAdd = monthIds.map(mId => `${year}-${mId}`);
      const updatedPaidMonths = normalizePaidMonthsArray([...existingPaidList, ...newKeysToAdd]);
      const updatedPaidAmounts = { ...existingPaidAmounts };
      monthIds.forEach(mId => {
        updatedPaidAmounts[`${year}-${mId}`] = targetRate;
      });

      transaction.update(userRef, {
        balance: newMainBal,
        mainBalance: newMainBal,
        savings: newSavings,
        dpsBalance: newSavings,
        shares: newShares,
        samityPaidMonths: updatedPaidMonths,
        samityPaidMonthAmounts: updatedPaidAmounts,
        lastPaidMonth: `${year}-${monthIds[monthIds.length - 1]}`,
        updatedAt: new Date().toISOString()
      });

      const txRef = doc(collection(db, 'transactions'));
      const notifRef = doc(collection(db, 'user_notifications'));
      const nowIso = new Date().toISOString();
      const receiptCode = `ADM-SAV-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

      // Record Transaction
      transaction.set(txRef, {
        id: txRef.id,
        userId: userId,
        userName: freshUser.name || '',
        userPhone: freshUser.phone || '',
        memberId: freshUser.memberId || (freshUser as any).customUserId || '',
        type: 'samity_deposit',
        typeLabel: `সমবায় সঞ্চয় জমা (${monthNamesStr})`,
        amount: totalAmount,
        status: 'approved',
        isApproved: true,
        paymentMethod: deductFromMainBalance ? 'BNB Wallet' : 'Admin Cash/Direct Deposit',
        description: adminNote || (deductFromMainBalance 
          ? `এডমিন প্যানেল কর্তৃক মেইন ব্যালেন্স থেকে ${monthNamesStr} সমবায় সঞ্চয় কিস্তি ৳${totalAmount.toLocaleString('bn-BD')} টাকা কর্তন ও সঞ্চয়ে জমা করা হয়েছে।`
          : `এডমিন কর্তৃক ${monthNamesStr} সমবায় সঞ্চয় কিস্তি ৳${totalAmount.toLocaleString('bn-BD')} টাকা সরাসরি সঞ্চয় হিসেবে জমা করা হয়েছে।`),
        createdAt: nowIso,
        receiptNo: receiptCode
      });

      // Record Notification
      transaction.set(notifRef, {
        id: notifRef.id,
        userId: userId,
        memberId: freshUser.memberId || '',
        title: `✅ সমবায় সঞ্চয় জমা সম্পন্ন (${monthNamesStr})`,
        body: deductFromMainBalance
          ? `আপনার মেইন ব্যালেন্স থেকে ${monthNamesStr} মাসের সমবায় সঞ্চয় কিস্তি ৳${totalAmount.toLocaleString('bn-BD')} টাকা কর্তন করে সঞ্চয়ে জমা করা হয়েছে। নতুন সঞ্চয় ব্যালেন্স: ৳${newSavings.toLocaleString('bn-BD')}।`
          : `আপনার সমবায় সঞ্চয় তহবিলে ${monthNamesStr} মাসের কিস্তি ৳${totalAmount.toLocaleString('bn-BD')} টাকা সফলভাবে জমা ও অন্তর্ভুক্ত করা হয়েছে। নতুন সঞ্চয় ব্যালেন্স: ৳${newSavings.toLocaleString('bn-BD')}।`,
        read: false,
        isPersonal: true,
        isTransactionHistory: true,
        category: 'transaction',
        createdAt: nowIso
      });

      return {
        success: true,
        message: `${monthNamesStr} মাসের সঞ্চয় কিস্তি মোট ৳${totalAmount.toLocaleString('bn-BD')} টাকা সফলভাবে ${deductFromMainBalance ? 'মেইন ব্যালেন্স থেকে কেটে' : 'সরাসরি'} সঞ্চয়ে জমা ও পেইড মার্ক করা হয়েছে!`
      };
    });

    return result;
  } catch (error: any) {
    console.error('Error in adminProcessSamityMonthSettlement:', error);
    return {
      success: false,
      message: error?.message || 'সঞ্চয় হিসাব হালনাগাদে ত্রুটি ঘটেছে।'
    };
  }
}

/**
 * Process a quarterly installment payment (Jan, Apr, Jul, Oct) for Owner (৳10,000) or Shareholder (৳5,000).
 * Supports paying for own account or on behalf of another user.
 */
export async function processQuarterlyInstallmentPayment(
  targetUser: User,
  year: number,
  quarterId: string,
  deductFromMainBalance: boolean = true,
  payerUser?: User,
  paymentSource: 'payer' | 'target' = 'payer',
  customAmount?: number,
  sector?: string,
  investDate?: string,
  customMonth?: string,
  details?: string
): Promise<{ success: boolean; message: string; newBalance?: number; newSavings?: number }> {
  if (!targetUser || !targetUser.uid) {
    return { success: false, message: 'অবৈধ ব্যবহারকারী প্রোফাইল।' };
  }

  const normalizedQId = quarterId.toLowerCase().trim();
  const qKey = `${year}-${normalizedQId}`;
  const cleanSector = (sector || '').trim();
  const cleanDate = (investDate || '').trim() || new Date().toISOString().split('T')[0];
  const cleanCustomMonth = (customMonth || '').trim();
  const cleanDetails = (details || '').trim();
  const targetUserRef = doc(db, 'users', targetUser.uid);
  const isPayerDifferent = Boolean(payerUser && payerUser.uid && payerUser.uid !== targetUser.uid && paymentSource === 'payer');
  const payerRef = isPayerDifferent ? doc(db, 'users', payerUser!.uid) : null;

  try {
    const result = await runTransaction(db, async (transaction) => {
      const uSnap = await transaction.get(targetUserRef);
      if (!uSnap.exists()) {
        throw new Error('ব্যবহারকারীর প্রোফাইল ডেটাবেজে পাওয়া যায়নি।');
      }

      const freshTarget = uSnap.data() as User;
      const existingExtraList = Array.isArray(freshTarget.samityExtraInvestments) ? [...freshTarget.samityExtraInvestments] : [];
      const existingEntry = existingExtraList.find((item) => item && item.quarterKey === qKey);
      const qExisting: string[] = Array.isArray(freshTarget.samityQuarterlyPaidMonths) ? freshTarget.samityQuarterlyPaidMonths : [];

      const isAlreadyPaid = existingEntry
        ? existingEntry.status !== 'unpaid' && (Number(existingEntry.amount) || 0) > 0
        : qExisting.includes(qKey);

      if (isAlreadyPaid) {
        throw new Error(`এই এক্সট্রা ইনভেস্টমেন্ট (${qKey}) ইতিমধ্যে একবার সাবমিট ও পরিশোধ সম্পন্ন হয়েছে — এটি আর পরিবর্তন বা পুনরায় সাবমিট করা যাবে না।`);
      }

      const adminAssignedAmt = Number(existingEntry?.assignedAmount) || 0;
      const qRate = (typeof customAmount === 'number' && customAmount > 0)
        ? customAmount
        : adminAssignedAmt;
      if (qRate <= 0) {
        throw new Error('অনুগ্রহ করে প্রজেক্ট ইনভেস্টমেন্টের সঠিক পরিমাণ (টাকা) লিখুন।');
      }

      let payerLiveBal = 0;
      let freshPayer: User | null = null;

      if (isPayerDifferent && payerRef) {
        const pSnap = await transaction.get(payerRef);
        if (!pSnap.exists()) {
          throw new Error('পরিশোধকারীর প্রোফাইল ডেটাবেজে পাওয়া যায়নি।');
        }
        freshPayer = pSnap.data() as User;
        payerLiveBal = getEffectiveBalance(freshPayer);

        if (deductFromMainBalance && payerLiveBal < qRate) {
          throw new Error(`আপনার মেইন ব্যালেন্সে পর্যাপ্ত টাকা নেই। আপনার ব্যালেন্স ৳${payerLiveBal.toLocaleString('bn-BD')}, কিন্তু ইনভেস্ট পরিমাণ ৳${qRate.toLocaleString('bn-BD')} টাকা।`);
        }

        const newPayerBal = deductFromMainBalance ? Math.max(0, payerLiveBal - qRate) : payerLiveBal;
        transaction.update(payerRef, {
          balance: newPayerBal,
          mainBalance: newPayerBal,
          updatedAt: new Date().toISOString()
        });
      } else {
        const targetLiveBal = getEffectiveBalance(freshTarget);
        if (deductFromMainBalance && targetLiveBal < qRate) {
          throw new Error(`সদস্যের মেইন ব্যালেন্সে পর্যাপ্ত টাকা নেই। বর্তমান ব্যালেন্স ৳${targetLiveBal.toLocaleString('bn-BD')}, কিন্তু ইনভেস্ট পরিমাণ ৳${qRate.toLocaleString('bn-BD')} টাকা।`);
        }
        const newTargetBal = deductFromMainBalance ? Math.max(0, targetLiveBal - qRate) : targetLiveBal;
        transaction.update(targetUserRef, {
          balance: newTargetBal,
          mainBalance: newTargetBal,
          updatedAt: new Date().toISOString()
        });
      }

      const isUnpaidOrNew = !existingEntry || existingEntry.status === 'unpaid';
      const slotObj = SAMITY_QUARTERLY_MONTHS.find((q) => q.id === normalizedQId);
      const slotName = slotObj?.name || 'এক্সট্রা ইনভেস্ট';
      const resolvedCustomMonth = isUnpaidOrNew
        ? cleanCustomMonth
        : (cleanCustomMonth || (existingEntry?.customMonth || '').trim());
      const resolvedSector = (isUnpaidOrNew
        ? cleanSector
        : (cleanSector || (existingEntry?.sector || '').trim())) || 'প্রজেক্ট ইনভেস্ট';
      const resolvedDetails = isUnpaidOrNew
        ? cleanDetails
        : (cleanDetails || (existingEntry?.details || existingEntry?.note || '').trim());
      const resolvedDate = isUnpaidOrNew
        ? cleanDate
        : (cleanDate || (existingEntry?.date || '').trim() || new Date().toISOString().split('T')[0]);
      const qMonthName = resolvedCustomMonth ? `${resolvedCustomMonth} (${slotName})` : slotName;
      const nowIso = new Date().toISOString();

      const currentSavings = Number(freshTarget.savings) || 0;
      const newSavings = currentSavings + qRate;
      const newShares = Math.floor(newSavings / 1000);
      const updatedQMonths = [...new Set([...qExisting, qKey])];
      const qAmountsExisting = freshTarget.samityQuarterlyPaidAmounts || {};
      const updatedQAmounts = {
        ...qAmountsExisting,
        [qKey]: qRate
      };
      const qSectorsExisting = freshTarget.samityQuarterlyPaidSectors || {};
      const updatedQSectors = {
        ...qSectorsExisting,
        [qKey]: resolvedSector
      };
      const newExtraEntry = {
        id: existingEntry?.id || `extra_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        quarterKey: qKey,
        year,
        quarterId: normalizedQId,
        quarterLabel: qMonthName,
        ...(resolvedCustomMonth ? { customMonth: resolvedCustomMonth } : {}),
        amount: qRate,
        sector: resolvedSector,
        ...(resolvedDetails ? { details: resolvedDetails, note: resolvedDetails } : {}),
        date: resolvedDate,
        status: 'paid' as const,
        addedBy: 'member' as const,
        createdAt: isUnpaidOrNew ? nowIso : (existingEntry?.createdAt || nowIso),
        updatedAt: nowIso
      };
      const filteredExtra = existingExtraList.filter(item => item.quarterKey !== qKey);
      filteredExtra.push(newExtraEntry);

      transaction.update(targetUserRef, {
        savings: newSavings,
        dpsBalance: newSavings,
        shares: newShares,
        samityQuarterlyPaidMonths: updatedQMonths,
        samityQuarterlyPaidAmounts: updatedQAmounts,
        samityQuarterlyPaidSectors: updatedQSectors,
        samityExtraInvestments: filteredExtra,
        updatedAt: nowIso
      });

      const receiptCode = `Q-SAV-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

      if (isPayerDifferent && freshPayer) {
        // Payer Tx & Notif
        const payerTxRef = doc(collection(db, 'transactions'));
        transaction.set(payerTxRef, {
          id: payerTxRef.id,
          userId: freshPayer.uid,
          userName: freshPayer.name || '',
          userPhone: freshPayer.phone || '',
          memberId: freshPayer.memberId || '',
          type: 'samity_deposit',
          category: 'samity_extra_invest',
          typeLabel: `অন্যের এক্সট্রা ইনভেস্ট (${qMonthName} ${year})`,
          amount: qRate,
          status: 'approved',
          isApproved: true,
          paymentMethod: 'BNB Wallet',
          description: `সদস্য ${freshTarget.name || ''} (${freshTarget.memberId || ''})-এর ${qMonthName} ${year} এক্সট্রা ইনভেস্ট ৳${qRate.toLocaleString('bn-BD')} (খাত/কারণ: ${resolvedSector}${resolvedDetails ? ` — ${resolvedDetails}` : ''}) আপনার ওয়ালেট থেকে পরিশোধ করা হয়েছে।`,
          createdAt: nowIso,
          receiptNo: receiptCode
        });

        const payerNotifRef = doc(collection(db, 'user_notifications'));
        transaction.set(payerNotifRef, {
          id: payerNotifRef.id,
          userId: freshPayer.uid,
          memberId: freshPayer.memberId || '',
          title: `✅ সদস্যের এক্সট্রা ইনভেস্ট সফল (${qMonthName} ${year})`,
          body: `আপনার ব্যালেন্স থেকে সদস্য ${freshTarget.name} (${freshTarget.memberId})-এর ${qMonthName} ${year} এক্সট্রা ইনভেস্ট ৳${qRate.toLocaleString('bn-BD')} (কারণ/খাত: ${resolvedSector}) সফলভাবে জমা হয়েছে।`,
          read: false,
          isPersonal: true,
          isTransactionHistory: true,
          category: 'transaction',
          createdAt: nowIso
        });

        // Target Tx & Notif
        const targetTxRef = doc(collection(db, 'transactions'));
        transaction.set(targetTxRef, {
          id: targetTxRef.id,
          userId: freshTarget.uid,
          userName: freshTarget.name || '',
          userPhone: freshTarget.phone || '',
          memberId: freshTarget.memberId || '',
          type: 'samity_deposit',
          category: 'samity_extra_invest',
          typeLabel: `এক্সট্রা ইনভেস্ট জমা (${freshPayer.name} কর্তৃক)`,
          amount: qRate,
          status: 'approved',
          isApproved: true,
          paymentMethod: 'Member Sponsor Deposit',
          description: `সদস্য ${freshPayer.name || ''} (${freshPayer.memberId || ''})-এর ওয়ালেট থেকে আপনার ${qMonthName} ${year} এক্সট্রা ইনভেস্ট ৳${qRate.toLocaleString('bn-BD')} (কারণ/খাত: ${resolvedSector}${resolvedDetails ? ` — ${resolvedDetails}` : ''}) জমা সম্পন্ন।`,
          createdAt: nowIso,
          receiptNo: receiptCode
        });

        const targetNotifRef = doc(collection(db, 'user_notifications'));
        transaction.set(targetNotifRef, {
          id: targetNotifRef.id,
          userId: freshTarget.uid,
          memberId: freshTarget.memberId || '',
          title: `🎉 এক্সট্রা ইনভেস্ট জমা সম্পন্ন (${qMonthName} ${year})`,
          body: `সদস্য ${freshPayer.name} (${freshPayer.memberId}) কর্তৃক আপনার ${qMonthName} ${year} সালের এক্সট্রা ইনভেস্ট ৳${qRate.toLocaleString('bn-BD')} (কারণ/খাত: ${resolvedSector}) সঞ্চয় ফান্ডে জমা করা হয়েছে। নতুন সঞ্চয়: ৳${newSavings.toLocaleString('bn-BD')}।`,
          read: false,
          isPersonal: true,
          isTransactionHistory: true,
          category: 'transaction',
          createdAt: nowIso
        });
      } else {
        // Normal own payment
        const txRef = doc(collection(db, 'transactions'));
        const notifRef = doc(collection(db, 'user_notifications'));

        transaction.set(txRef, {
          id: txRef.id,
          userId: targetUser.uid,
          userName: freshTarget.name || targetUser.name || '',
          userPhone: freshTarget.phone || targetUser.phone || '',
          memberId: freshTarget.memberId || targetUser.memberId || '',
          type: 'samity_deposit',
          category: 'samity_extra_invest',
          typeLabel: `এক্সট্রা ইনভেস্ট (${qMonthName} ${year})`,
          amount: qRate,
          status: 'approved',
          isApproved: true,
          paymentMethod: deductFromMainBalance ? 'BNB Wallet' : 'Direct Deposit',
          description: `মেইন ব্যালেন্স থেকে ${qMonthName} ${year} এক্সট্রা ইনভেস্ট ৳${qRate.toLocaleString('bn-BD')} টাকা (কারণ/খাত: ${resolvedSector}${resolvedDetails ? ` — ${resolvedDetails}` : ''}, তারিখ: ${resolvedDate}) জমা দেওয়া হয়েছে।`,
          createdAt: nowIso,
          receiptNo: receiptCode
        });

        transaction.set(notifRef, {
          id: notifRef.id,
          userId: targetUser.uid,
          memberId: freshTarget.memberId || targetUser.memberId || '',
          title: `🎉 এক্সট্রা ইনভেস্ট জমা সম্পন্ন (${qMonthName} ${year})`,
          body: `আপনার মেইন ব্যালেন্স থেকে ${qMonthName} ${year} সালের এক্সট্রা ইনভেস্ট ৳${qRate.toLocaleString('bn-BD')} টাকা (কারণ/খাত: ${resolvedSector}${resolvedDetails ? ` — ${resolvedDetails}` : ''}) সফলভাবে সঞ্চয় তহবিলে জমা করা হয়েছে। নতুন মোট সঞ্চয়: ৳${newSavings.toLocaleString('bn-BD')}।`,
          read: false,
          isPersonal: true,
          isTransactionHistory: true,
          category: 'transaction',
          createdAt: nowIso
        });
      }

      const adminNotifRef = doc(collection(db, 'admin_notifications'));
      transaction.set(adminNotifRef, {
        id: adminNotifRef.id,
        title: `🚀 নতুন এক্সট্রা ইনভেস্ট জমা (${qMonthName} ${year})`,
        message: `${freshTarget.name || 'সদস্য'} (${freshTarget.memberId || 'N/A'}) ৳${qRate.toLocaleString('bn-BD')} এক্সট্রা ইনভেস্ট জমা করেছেন — মাস: ${resolvedCustomMonth || slotName}, তারিখ: ${resolvedDate}, খাত/কারণ: ${resolvedSector}${resolvedDetails ? `, বিবরণ: ${resolvedDetails}` : ''}।`,
        userId: freshTarget.uid || targetUser.uid,
        memberId: freshTarget.memberId || targetUser.memberId || '',
        userName: freshTarget.name || '',
        userPhone: freshTarget.phone || '',
        type: 'samity_extra_invest',
        read: false,
        createdAt: nowIso
      });

      return {
        success: true,
        message: isPayerDifferent
          ? `অভিনন্দন! সদস্য ${freshTarget.name}-এর ${qMonthName} ${year} সালের এক্সট্রা ইনভেস্ট ৳${qRate.toLocaleString('bn-BD')} (খাত: ${resolvedSector}) সফলভাবে জমা হয়েছে।`
          : `অভিনন্দন! ${qMonthName} ${year} সালের এক্সট্রা ইনভেস্ট ৳${qRate.toLocaleString('bn-BD')} টাকা (খাত: ${resolvedSector}) সফলভাবে জমা হয়েছে।`,
        newBalance: isPayerDifferent ? (freshPayer ? Math.max(0, payerLiveBal - qRate) : 0) : Math.max(0, getEffectiveBalance(freshTarget) - qRate),
        newSavings: newSavings
      };
    });

    return result;
  } catch (error: any) {
    console.error('Error in processQuarterlyInstallmentPayment:', error);
    return {
      success: false,
      message: error?.message || 'এক্সট্রা ইনভেস্ট পরিশোধে সমস্যা হয়েছে।'
    };
  }
}

/**
 * Process multiple optional yearly project investments at once (up to 4 times/year, any voluntary amount).
 * Open to all Samity member categories (Owner, Shareholder, Investor, Supporter).
 */
export async function processMultipleQuarterlyInstallmentsPayment(
  targetUser: User,
  year: number,
  quarterIds: string[],
  deductFromMainBalance: boolean = true,
  payerUser?: User,
  paymentSource: 'payer' | 'target' = 'payer',
  customAmountPerSlot?: number
): Promise<{ success: boolean; message: string; paidCount?: number; newBalance?: number; newSavings?: number }> {
  if (!targetUser || !targetUser.uid) {
    return { success: false, message: 'অবৈধ ব্যবহারকারী প্রোফাইল।' };
  }
  if (!quarterIds || quarterIds.length === 0) {
    return { success: false, message: 'কোনো ঐচ্ছিক প্রজেক্ট ইনভেস্ট স্লট নির্বাচন করা হয়নি।' };
  }

  const targetUserRef = doc(db, 'users', targetUser.uid);
  const isPayerDifferent = Boolean(payerUser && payerUser.uid && payerUser.uid !== targetUser.uid && paymentSource === 'payer');
  const payerRef = isPayerDifferent ? doc(db, 'users', payerUser!.uid) : null;

  try {
    const result = await runTransaction(db, async (transaction) => {
      const uSnap = await transaction.get(targetUserRef);
      if (!uSnap.exists()) {
        throw new Error('ব্যবহারকারীর প্রোফাইল ডেটাবেজে পাওয়া যায়নি।');
      }

      const freshTarget = uSnap.data() as User;
      const qRatePerMonth = (typeof customAmountPerSlot === 'number' && customAmountPerSlot > 0) ? customAmountPerSlot : 0;
      if (qRatePerMonth <= 0) {
        throw new Error('অনুগ্রহ করে ঐচ্ছিক প্রজেক্ট ইনভেস্টমেন্টের পরিমাণ (টাকা) নির্ধারণ করুন।');
      }
      const existingExtraList = Array.isArray(freshTarget.samityExtraInvestments) ? [...freshTarget.samityExtraInvestments] : [];
      const qExisting: string[] = Array.isArray(freshTarget.samityQuarterlyPaidMonths) ? freshTarget.samityQuarterlyPaidMonths : [];

      // Filter only unpaid slots among requested
      const targetKeysToPay: Array<{ id: string; key: string; name: string }> = [];
      quarterIds.forEach(qId => {
        const cleanId = qId.toLowerCase().trim();
        const key = `${year}-${cleanId}`;
        const existingEntry = existingExtraList.find((item) => item && item.quarterKey === key);
        const alreadyPaid = existingEntry
          ? existingEntry.status !== 'unpaid' && (Number(existingEntry.amount) || 0) > 0
          : qExisting.includes(key);
        if (!alreadyPaid) {
          const slotDef = SAMITY_QUARTERLY_MONTHS.find((q) => q.id === cleanId);
          const customMo = (existingEntry?.customMonth || '').trim();
          const name = customMo || slotDef?.name || cleanId;
          targetKeysToPay.push({ id: cleanId, key, name });
        }
      });

      if (targetKeysToPay.length === 0) {
        throw new Error('নির্বাচিত ইনভেস্টমেন্ট স্লটগুলো ইতিমধ্যে জমা হয়েছে।');
      }

      const totalRequired = targetKeysToPay.length * qRatePerMonth;
      let payerLiveBal = 0;
      let freshPayer: User | null = null;

      if (isPayerDifferent && payerRef) {
        const pSnap = await transaction.get(payerRef);
        if (!pSnap.exists()) {
          throw new Error('পরিশোধকারীর প্রোফাইল ডেটাবেজে পাওয়া যায়নি।');
        }
        freshPayer = pSnap.data() as User;
        payerLiveBal = getEffectiveBalance(freshPayer);

        if (deductFromMainBalance && payerLiveBal < totalRequired) {
          throw new Error(`আপনার মেইন ব্যালেন্সে পর্যাপ্ত টাকা নেই। আপনার ব্যালেন্স ৳${payerLiveBal.toLocaleString('bn-BD')}, কিন্তু ${targetKeysToPay.length}টি কিস্তির মোট পরিমাণ ৳${totalRequired.toLocaleString('bn-BD')} টাকা।`);
        }

        const newPayerBal = deductFromMainBalance ? Math.max(0, payerLiveBal - totalRequired) : payerLiveBal;
        transaction.update(payerRef, {
          balance: newPayerBal,
          mainBalance: newPayerBal,
          updatedAt: new Date().toISOString()
        });
      } else {
        const targetLiveBal = getEffectiveBalance(freshTarget);
        if (deductFromMainBalance && targetLiveBal < totalRequired) {
          throw new Error(`সদস্যের মেইন ব্যালেন্সে পর্যাপ্ত টাকা নেই। বর্তমান ব্যালেন্স ৳${targetLiveBal.toLocaleString('bn-BD')}, কিন্তু ${targetKeysToPay.length}টি কিস্তির মোট পরিমাণ ৳${totalRequired.toLocaleString('bn-BD')} টাকা।`);
        }
        const newTargetBal = deductFromMainBalance ? Math.max(0, targetLiveBal - totalRequired) : targetLiveBal;
        transaction.update(targetUserRef, {
          balance: newTargetBal,
          mainBalance: newTargetBal,
          updatedAt: new Date().toISOString()
        });
      }

      const nowIsoMulti = new Date().toISOString();
      const todayDateMulti = nowIsoMulti.split('T')[0];
      const currentSavings = Number(freshTarget.savings) || 0;
      const newSavings = currentSavings + totalRequired;
      const newShares = Math.floor(newSavings / 1000);
      const updatedQMonths = [...new Set([...qExisting, ...targetKeysToPay.map(t => t.key)])];
      const qAmountsExisting = freshTarget.samityQuarterlyPaidAmounts || {};
      const updatedQAmounts = { ...qAmountsExisting };
      const qSectorsExisting = freshTarget.samityQuarterlyPaidSectors || {};
      const updatedQSectors = { ...qSectorsExisting };
      const nextExtraList = [...existingExtraList];

      targetKeysToPay.forEach(t => {
        updatedQAmounts[t.key] = qRatePerMonth;
        const idx = nextExtraList.findIndex((item) => item && item.quarterKey === t.key);
        const existingItem = idx >= 0 ? nextExtraList[idx] : undefined;
        const resolvedSector = existingItem?.sector?.trim() || updatedQSectors[t.key] || 'সাধারণ প্রজেক্ট ইনভেস্ট';
        updatedQSectors[t.key] = resolvedSector;
        const newItem = {
          id: existingItem?.id || `extra_${Date.now()}_${t.id}`,
          quarterKey: t.key,
          year,
          quarterId: t.id,
          quarterLabel: t.name,
          ...(existingItem?.customMonth ? { customMonth: existingItem.customMonth } : {}),
          amount: qRatePerMonth,
          ...(existingItem?.assignedAmount ? { assignedAmount: existingItem.assignedAmount } : {}),
          sector: resolvedSector,
          ...(existingItem?.details ? { details: existingItem.details } : {}),
          date: existingItem?.date || todayDateMulti,
          status: 'paid' as const,
          addedBy: existingItem?.addedBy === 'admin' ? ('admin' as const) : ('member' as const),
          ...(existingItem?.note ? { note: existingItem.note } : {}),
          createdAt: existingItem?.createdAt || nowIsoMulti,
          updatedAt: nowIsoMulti
        };
        if (idx >= 0) nextExtraList[idx] = newItem;
        else nextExtraList.push(newItem);
      });

      transaction.update(targetUserRef, {
        savings: newSavings,
        dpsBalance: newSavings,
        shares: newShares,
        samityQuarterlyPaidMonths: updatedQMonths,
        samityQuarterlyPaidAmounts: updatedQAmounts,
        samityQuarterlyPaidSectors: updatedQSectors,
        samityExtraInvestments: nextExtraList,
        updatedAt: nowIsoMulti
      });

      const qNamesStr = targetKeysToPay.map(t => t.name).join(', ');
      const nowIso = new Date().toISOString();
      const receiptCode = `Q-BULK-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

      if (isPayerDifferent && freshPayer) {
        // Payer Tx & Notif
        const payerTxRef = doc(collection(db, 'transactions'));
        transaction.set(payerTxRef, {
          id: payerTxRef.id,
          userId: freshPayer.uid,
          userName: freshPayer.name || '',
          userPhone: freshPayer.phone || '',
          memberId: freshPayer.memberId || '',
          type: 'samity_deposit',
          typeLabel: `অন্যের ঐচ্ছিক প্রজেক্ট ইনভেস্ট (${targetKeysToPay.length}টি)`,
          amount: totalRequired,
          status: 'approved',
          isApproved: true,
          paymentMethod: 'BNB Wallet',
          description: `সদস্য ${freshTarget.name || ''} (${freshTarget.memberId || ''})-এর ${targetKeysToPay.length}টি ঐচ্ছিক প্রজেক্ট ইনভেস্ট (${qNamesStr} ${year}) মোট ৳${totalRequired.toLocaleString('bn-BD')} আপনার ওয়ালেট থেকে পরিশোধ করা হয়েছে।`,
          createdAt: nowIso,
          receiptNo: receiptCode
        });

        const payerNotifRef = doc(collection(db, 'user_notifications'));
        transaction.set(payerNotifRef, {
          id: payerNotifRef.id,
          userId: freshPayer.uid,
          memberId: freshPayer.memberId || '',
          title: `🎉 ${targetKeysToPay.length}টি ঐচ্ছিক প্রজেক্ট ইনভেস্ট সম্পন্ন (${year})`,
          body: `আপনার ব্যালেন্স থেকে সদস্য ${freshTarget.name} (${freshTarget.memberId})-এর ${qNamesStr} ${year} ঐচ্ছিক প্রজেক্ট ইনভেস্ট বাবদ মোট ৳${totalRequired.toLocaleString('bn-BD')} টাকা সফলভাবে জমা হয়েছে।`,
          read: false,
          isPersonal: true,
          isTransactionHistory: true,
          category: 'transaction',
          createdAt: nowIso
        });

        // Target Tx & Notif
        const targetTxRef = doc(collection(db, 'transactions'));
        transaction.set(targetTxRef, {
          id: targetTxRef.id,
          userId: freshTarget.uid,
          userName: freshTarget.name || '',
          userPhone: freshTarget.phone || '',
          memberId: freshTarget.memberId || '',
          type: 'samity_deposit',
          typeLabel: `ঐচ্ছিক প্রজেক্ট ইনভেস্ট জমা (${freshPayer.name} কর্তৃক)`,
          amount: totalRequired,
          status: 'approved',
          isApproved: true,
          paymentMethod: 'Member Sponsor Deposit',
          description: `সদস্য ${freshPayer.name || ''} (${freshPayer.memberId || ''})-এর ওয়ালেট থেকে আপনার ${targetKeysToPay.length}টি ঐচ্ছিক প্রজেক্ট ইনভেস্ট (${qNamesStr} ${year}) মোট ৳${totalRequired.toLocaleString('bn-BD')} জমা সম্পন্ন হয়েছে।`,
          createdAt: nowIso,
          receiptNo: receiptCode
        });

        const targetNotifRef = doc(collection(db, 'user_notifications'));
        transaction.set(targetNotifRef, {
          id: targetNotifRef.id,
          userId: freshTarget.uid,
          memberId: freshTarget.memberId || '',
          title: `🎉 ${targetKeysToPay.length}টি ঐচ্ছিক প্রজেক্ট ইনভেস্ট জমা সম্পন্ন (${year})`,
          body: `সদস্য ${freshPayer.name} (${freshPayer.memberId}) কর্তৃক আপনার ${qNamesStr} ${year} সালের ${targetKeysToPay.length}টি ঐচ্ছিক প্রজেক্ট ইনভেস্ট বাবদ মোট ৳${totalRequired.toLocaleString('bn-BD')} টাকা জমা হয়েছে। নতুন সঞ্চয়: ৳${newSavings.toLocaleString('bn-BD')}।`,
          read: false,
          isPersonal: true,
          isTransactionHistory: true,
          category: 'transaction',
          createdAt: nowIso
        });
      } else {
        // Normal own payment
        const txRef = doc(collection(db, 'transactions'));
        const notifRef = doc(collection(db, 'user_notifications'));

        transaction.set(txRef, {
          id: txRef.id,
          userId: targetUser.uid,
          userName: freshTarget.name || targetUser.name || '',
          userPhone: freshTarget.phone || targetUser.phone || '',
          memberId: freshTarget.memberId || targetUser.memberId || '',
          type: 'samity_deposit',
          typeLabel: `ঐচ্ছিক প্রজেক্ট ইনভেস্ট (${targetKeysToPay.length}টি: ${qNamesStr})`,
          amount: totalRequired,
          status: 'approved',
          isApproved: true,
          paymentMethod: deductFromMainBalance ? 'BNB Wallet' : 'Direct Deposit',
          description: `মেইন ব্যালেন্স থেকে ${targetKeysToPay.length}টি ঐচ্ছিক প্রজেক্ট ইনভেস্ট (${qNamesStr} ${year}) বাবদ মোট ৳${totalRequired.toLocaleString('bn-BD')} টাকা জমা নেওয়া হয়েছে।`,
          createdAt: nowIso,
          receiptNo: receiptCode
        });

        transaction.set(notifRef, {
          id: notifRef.id,
          userId: targetUser.uid,
          memberId: freshTarget.memberId || targetUser.memberId || '',
          title: `🎉 ${targetKeysToPay.length}টি ঐচ্ছিক প্রজেক্ট ইনভেস্ট জমা সম্পন্ন (${year})`,
          body: `আপনার মেইন ব্যালেন্স থেকে ${qNamesStr} ${year} সালের ঐচ্ছিক প্রজেক্ট ইনভেস্ট বাবদ মোট ৳${totalRequired.toLocaleString('bn-BD')} টাকা সফলভাবে কেটে সঞ্চয় তহবিলে জমা করা হয়েছে। নতুন সঞ্চয় ব্যালেন্স: ৳${newSavings.toLocaleString('bn-BD')}।`,
          read: false,
          isPersonal: true,
          isTransactionHistory: true,
          category: 'transaction',
          createdAt: nowIso
        });
      }

      return {
        success: true,
        paidCount: targetKeysToPay.length,
        message: isPayerDifferent
          ? `অভিনন্দন! সদস্য ${freshTarget.name}-এর ${targetKeysToPay.length}টি ঐচ্ছিক প্রজেক্ট ইনভেস্ট (${qNamesStr}) বাবদ মোট ৳${totalRequired.toLocaleString('bn-BD')} টাকা সফলভাবে জমা হয়েছে।`
          : `অভিনন্দন! ${targetKeysToPay.length}টি ঐচ্ছিক প্রজেক্ট ইনভেস্ট (${qNamesStr}) বাবদ মোট ৳${totalRequired.toLocaleString('bn-BD')} টাকা সফলভাবে জমা হয়েছে।`,
        newBalance: isPayerDifferent ? (freshPayer ? Math.max(0, payerLiveBal - totalRequired) : 0) : Math.max(0, getEffectiveBalance(freshTarget) - totalRequired),
        newSavings: newSavings
      };
    });

    return result;
  } catch (error: any) {
    console.error('Error in processMultipleQuarterlyInstallmentsPayment:', error);
    return {
      success: false,
      message: error?.message || 'ঐচ্ছিক প্রজেক্ট ইনভেস্ট পরিশোধে সমস্যা হয়েছে।'
    };
  }
}

/**
 * Sums all extra/project investments across all years for a member.
 */
export function getMemberTotalExtraInvestments(user?: User | null): number {
  if (!user) return 0;
  const seen = new Set<string>();
  const unpaidKeys = new Set<string>();
  let total = 0;

  if (Array.isArray(user.samityExtraInvestments)) {
    user.samityExtraInvestments.forEach((item) => {
      if (!item) return;
      const itemYr = Number(item.year) || Number(String(item.quarterKey || '').split('-')[0]) || 0;
      const key = item.quarterKey || `${itemYr}-${item.quarterId}`;
      if (item.status === 'unpaid') {
        unpaidKeys.add(key);
        return;
      }
      const amt = Number(item.amount) || 0;
      if (amt > 0 && !seen.has(key)) {
        seen.add(key);
        total += amt;
      }
    });
  }

  const qMonths = Array.isArray(user.samityQuarterlyPaidMonths) ? user.samityQuarterlyPaidMonths : [];
  const qAmounts = user.samityQuarterlyPaidAmounts || {};
  qMonths.forEach((qKey) => {
    if (!seen.has(qKey) && !unpaidKeys.has(qKey)) {
      seen.add(qKey);
      const amt = Number(qAmounts[qKey]) || 0;
      total += amt > 0 ? amt : 10000;
    }
  });

  return total;
}

export function getYearExtraInvestmentsTotal(user?: User | null, yr?: number): number {
  if (!user || !yr) return 0;
  const prefix = `${yr}-`;
  const seen = new Set<string>();
  const unpaidKeys = new Set<string>();
  let total = 0;

  if (Array.isArray(user.samityExtraInvestments)) {
    user.samityExtraInvestments.forEach((item) => {
      if (!item) return;
      const itemYr = Number(item.year) || Number(String(item.quarterKey || '').split('-')[0]) || 0;
      if (itemYr !== yr) return;
      const key = item.quarterKey || `${yr}-${item.quarterId}`;
      if (item.status === 'unpaid') {
        unpaidKeys.add(key);
        return;
      }
      const amt = Number(item.amount) || 0;
      if (amt > 0 && !seen.has(key)) {
        seen.add(key);
        total += amt;
      }
    });
  }

  const qMonths = Array.isArray(user.samityQuarterlyPaidMonths) ? user.samityQuarterlyPaidMonths : [];
  const qAmounts = user.samityQuarterlyPaidAmounts || {};
  qMonths.forEach((qKey) => {
    if (qKey.startsWith(prefix) && !seen.has(qKey) && !unpaidKeys.has(qKey)) {
      seen.add(qKey);
      const amt = Number(qAmounts[qKey]) || 0;
      total += amt > 0 ? amt : 10000;
    }
  });

  return total;
}

export interface YearSamitySummary {
  year: number;
  yearMonthlyRate: number;
  isYearLockedByMember: boolean;
  yearLockMeta?: SamityYearlyLockMeta;
  paidMonthsCount: number;
  yearRegularSavings: number;
  yearExtraInvest: number;
  yearTotalDeposit: number;
}

export interface SamityProfitLossSummary {
  entries: SamityProjectProfitLossEntry[];
  totalProfit: number;
  totalLoss: number;
  netProfitLoss: number;
}

export function getSamityProfitLossSummary(user?: User | null): SamityProfitLossSummary {
  if (!user) return { entries: [], totalProfit: 0, totalLoss: 0, netProfitLoss: 0 };
  const rawEntries = Array.isArray(user.samityProjectProfitLoss) ? [...user.samityProjectProfitLoss] : [];
  const sortedEntries = rawEntries
    .filter((e) => e && (Number(e.amount) || 0) >= 0)
    .sort((a, b) => new Date(b.createdAt || b.date || 0).getTime() - new Date(a.createdAt || a.date || 0).getTime());

  if (sortedEntries.length > 0) {
    let totalProfit = 0;
    let totalLoss = 0;
    sortedEntries.forEach((e) => {
      const amt = Math.max(0, Number(e.amount) || 0);
      if (e.type === 'loss') totalLoss += amt;
      else totalProfit += amt;
    });
    return {
      entries: sortedEntries,
      totalProfit,
      totalLoss,
      netProfitLoss: totalProfit - totalLoss
    };
  }

  const legacyBal = Number(user.profitsBalance) || 0;
  return {
    entries: [],
    totalProfit: legacyBal > 0 ? legacyBal : 0,
    totalLoss: legacyBal < 0 ? Math.abs(legacyBal) : 0,
    netProfitLoss: legacyBal
  };
}

/**
 * Computes exact per-year and lifetime cumulative Samity balances (regular installments + extra investments).
 * Legacy unallocated savings (if any) are attributed ONLY to the member's join/running year so future years never bleed.
 */
export function getMemberYearAndLifetimeBalances(user?: User | null, selectedYear?: number): {
  yearSummary: YearSamitySummary;
  lifetimeRegularSavings: number;
  lifetimeExtraInvest: number;
  lifetimeTotalWithInvest: number;
} {
  const curCalYear = Math.min(2050, Math.max(2026, new Date().getFullYear()));
  const targetYr = selectedYear ? Math.min(2050, Math.max(2026, selectedYear)) : curCalYear;

  if (!user) {
    return {
      yearSummary: {
        year: targetYr,
        yearMonthlyRate: 1000,
        isYearLockedByMember: false,
        paidMonthsCount: 0,
        yearRegularSavings: 0,
        yearExtraInvest: 0,
        yearTotalDeposit: 0
      },
      lifetimeRegularSavings: 0,
      lifetimeExtraInvest: 0,
      lifetimeTotalWithInvest: 0
    };
  }

  const startYM = getMemberSamityStartYearMonth(user);
  const legacyOwnerYear = startYM
    ? Math.min(2050, Math.max(2026, startYM.year))
    : curCalYear;

  let attributedRegularAllYears = 0;
  const regularByYear: Record<number, number> = {};
  const paidCountByYear: Record<number, number> = {};

  SAMITY_YEARS.forEach((yr) => {
    let yrReg = 0;
    let yrCnt = 0;
    SAMITY_MONTHS.forEach((m, idx) => {
      if (isUserMonthPaid(user, yr, m.id, idx)) {
        yrCnt += 1;
        yrReg += getPaidMonthAmountForUser(user, yr, m.id, idx);
      }
    });
    regularByYear[yr] = yrReg;
    paidCountByYear[yr] = yrCnt;
    attributedRegularAllYears += yrReg;
  });

  const lifetimeExtraInvest = getMemberTotalExtraInvestments(user);
  const rawSavings = Math.max(0, Number(user.savings !== undefined ? user.savings : user.dpsBalance) || 0);
  const legacyDelta = Math.max(0, rawSavings - (attributedRegularAllYears + lifetimeExtraInvest));

  const lifetimeRegularSavings = attributedRegularAllYears + legacyDelta;
  const lifetimeTotalWithInvest = lifetimeRegularSavings + lifetimeExtraInvest;

  const targetYrRegular = (regularByYear[targetYr] || 0) + (targetYr === legacyOwnerYear ? legacyDelta : 0);
  const targetYrExtra = getYearExtraInvestmentsTotal(user, targetYr);

  return {
    yearSummary: {
      year: targetYr,
      yearMonthlyRate: getUserMonthlyInstallmentRate(user, targetYr),
      isYearLockedByMember: isYearMonthlyRateLockedByMember(user, targetYr),
      yearLockMeta: user.yearlySavingsLockMeta?.[String(targetYr)],
      paidMonthsCount: paidCountByYear[targetYr] || 0,
      yearRegularSavings: targetYrRegular,
      yearExtraInvest: targetYrExtra,
      yearTotalDeposit: targetYrRegular + targetYrExtra
    },
    lifetimeRegularSavings,
    lifetimeExtraInvest,
    lifetimeTotalWithInvest
  };
}

export interface MemberSamityOverdueMonth {
  year: number;
  id: string;
  name: string;
  monthNum: number;
  monthKey: string;
  daysLate: number;
  fineAmount: number;
  installmentAmount: number;
}

export interface MemberSamitySummary {
  isSamityMember: boolean;
  isSwitchOff: boolean;
  totalDepositWithInvest: number;
  regularSavingsOnly: number;
  totalExtraInvest: number;
  lifetimeTotalWithInvest: number;
  lifetimeRegularSavings: number;
  lifetimeExtraInvest: number;
  selectedYearSummary: YearSamitySummary;
  profitLossSummary: SamityProfitLossSummary;
  monthlyRate: number;
  ratePerThousand: number;
  dailyFineRate: number; // Per single overdue installment in current year (e.g. ৳2/day for ৳2,000)
  activeOverdueInstallmentTotal: number; // Sum of overdue installments currently past the 15th
  activeDailyFineRate: number; // Combined daily accrual across ALL overdue months
  unpaidMonthsCount: number;
  unpaidInstallmentTotal: number;
  unpaidMonthNames: string[];
  overdueMonthsForFine: MemberSamityOverdueMonth[];
  frozenFinesDue: SamityFrozenFineRecord[];
  frozenFineAmount: number;
  totalOverdueDays: number;
  autoFineAmount: number;
  manualDueFine: number;
  totalDueFine: number;
  totalPaidFine: number;
  fineEnabledForMember: boolean;
  globalFineEnabled: boolean;
  currentMonthUnpaidBeforeDeadline: boolean;
  daysUntilCurrentDeadline: number;
}

/**
 * Single source of truth for a member's Samity total deposits (including extra investments),
 * year-scoped deposits, project profit/loss summary, and overdue installments + late fine.
 */
export function getMemberSamitySummary(user?: User | null, appConfigObj?: any, selectedYear?: number): MemberSamitySummary {
  const defaultYr = selectedYear ? Math.min(2050, Math.max(2026, selectedYear)) : Math.min(2050, Math.max(2026, new Date().getFullYear()));
  const empty: MemberSamitySummary = {
    isSamityMember: false,
    isSwitchOff: false,
    totalDepositWithInvest: 0,
    regularSavingsOnly: 0,
    totalExtraInvest: 0,
    lifetimeTotalWithInvest: 0,
    lifetimeRegularSavings: 0,
    lifetimeExtraInvest: 0,
    selectedYearSummary: {
      year: defaultYr,
      yearMonthlyRate: 1000,
      isYearLockedByMember: false,
      paidMonthsCount: 0,
      yearRegularSavings: 0,
      yearExtraInvest: 0,
      yearTotalDeposit: 0
    },
    profitLossSummary: { entries: [], totalProfit: 0, totalLoss: 0, netProfitLoss: 0 },
    monthlyRate: 1000,
    ratePerThousand: 1,
    dailyFineRate: 1,
    activeOverdueInstallmentTotal: 0,
    activeDailyFineRate: 0,
    unpaidMonthsCount: 0,
    unpaidInstallmentTotal: 0,
    unpaidMonthNames: [],
    overdueMonthsForFine: [],
    frozenFinesDue: [],
    frozenFineAmount: 0,
    totalOverdueDays: 0,
    autoFineAmount: 0,
    manualDueFine: 0,
    totalDueFine: 0,
    totalPaidFine: 0,
    fineEnabledForMember: true,
    globalFineEnabled: true,
    currentMonthUnpaidBeforeDeadline: false,
    daysUntilCurrentDeadline: 0
  };
  if (!user) return empty;

  const hasPaidSamityInstallment = Boolean(
    Number(user.savings || user.dpsBalance || 0) > 0 ||
    (Array.isArray(user.samityPaidMonths) && user.samityPaidMonths.length > 0)
  );
  const isPaidTierCat = ['owner', 'shareholder', 'investor', 'supporter'].includes(
    String(user.memberCategory || '').toLowerCase().trim()
  );
  const isOfficialMainAdminNotEnrolled = isOfficialAdminEmail(user.email) && !hasPaidSamityInstallment && !isPaidTierCat;

  const isSamityMember = isOfficialMainAdminNotEnrolled
    ? false
    : Boolean(
        user.samityStatus === 'approved' ||
        user.samityApproved === true ||
        user.isSamityMember === true ||
        (user.memberCategory && user.memberCategory !== 'regular') ||
        Number(user.monthlySavingsTarget || 0) > 0 ||
        Number(user.savings || user.dpsBalance || 0) > 0
      );

  const isSwitchOff = Boolean(
    user.samityAutoSavingsActive === false ||
    user.samitySwitchStatus === 'OFF' ||
    user.samityDeactivateStatus === 'self_opted_out'
  );

  const balances = getMemberYearAndLifetimeBalances(user, defaultYr);
  const profitLossSummary = getSamityProfitLossSummary(user);

  const totalExtraInvest = balances.lifetimeExtraInvest;
  const totalDepositWithInvest = balances.lifetimeTotalWithInvest;
  const regularSavingsOnly = balances.lifetimeRegularSavings;

  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonthIdx = now.getMonth();
  const currentDay = now.getDate();

  const monthlyRate = getUserMonthlyInstallmentRate(user, defaultYr);
  const ratePerThousand = Math.max(1, Number(appConfigObj?.lateFineAmount) || 1);
  const dailyFineRate = Math.max(1, Math.round((monthlyRate / 1000) * ratePerThousand));

  const globalFineEnabled = appConfigObj?.autoFineEnabled !== false && appConfigObj?.lateFineEnabled !== false;
  const fineEnabledForMember = user.fineEnabled !== false;

  const startYM = getMemberSamityStartYearMonth(user);
  const firstCheckYear = Math.max(2026, startYM ? startYM.year : currentYear);

  const paidFineMonthKeys = new Set<string>();
  let totalPaidFineFromRecords = 0;
  if (Array.isArray(user.samityPaidFines)) {
    user.samityPaidFines.forEach((f) => {
      if (f?.monthKey) paidFineMonthKeys.add(String(f.monthKey).toLowerCase());
      totalPaidFineFromRecords += Math.max(0, Number(f?.amount) || 0);
    });
  }
  const totalPaidFine = Math.max(totalPaidFineFromRecords, Number(user.totalSamityFinePaid) || 0);

  const unpaidMonthNames: string[] = [];
  let unpaidMonthsCount = 0;
  let unpaidInstallmentTotal = 0;
  let currentMonthUnpaidBeforeDeadline = false;
  const daysUntilCurrentDeadline = currentDay <= 15 ? Math.max(0, 15 - currentDay) : 0;
  const overdueMonthsForFine: MemberSamityOverdueMonth[] = [];
  const policy = appConfigObj?.samityPolicyConfig;

  if (isSamityMember && !isSwitchOff) {
    for (let yr = firstCheckYear; yr <= currentYear; yr++) {
      const mStart = (startYM && yr === startYM.year) ? Math.max(0, startYM.monthIdx) : 0;
      const mEnd = yr === currentYear ? currentMonthIdx : 11;
      const yrRate = getUserMonthlyInstallmentRate(user, yr);
      const yrDailyRate = Math.max(1, Math.round((yrRate / 1000) * ratePerThousand));

      for (let idx = mStart; idx <= mEnd; idx++) {
        const m = SAMITY_MONTHS[idx];
        if (!m) continue;
        const isPaid = isUserMonthPaid(user, yr, m.id, idx);
        if (isPaid) continue;

        unpaidMonthsCount += 1;
        unpaidInstallmentTotal += yrRate;
        unpaidMonthNames.push(yr === currentYear ? m.name : `${m.name} ${yr}`);

        if (yr === currentYear && idx === currentMonthIdx && currentDay <= 15) {
          currentMonthUnpaidBeforeDeadline = true;
        }

        const monthKey = `${yr}-${m.id}`.toLowerCase();
        const mNumKey = `${yr}-${String(idx + 1).padStart(2, '0')}`;
        const monthCfg = policy?.exemptedMonthsConfig?.[mNumKey];
        const isExemptedMonth = monthCfg !== undefined
          ? Boolean(monthCfg.isExempted)
          : Boolean(policy?.exemptedMonths?.[mNumKey]);
        const exemptUntilDay = monthCfg?.exemptUntilDay || policy?.penaltyExemptionUntilDay || 31;
        const isExemptToday = (yr === currentYear && idx === currentMonthIdx)
          ? (isExemptedMonth && currentDay <= exemptUntilDay)
          : isExemptedMonth;

        let daysLate = 0;
        if (yr < currentYear || idx < currentMonthIdx) {
          const dueDate = new Date(yr, idx, 15, 23, 59, 59);
          const todayEnd = new Date(currentYear, currentMonthIdx, currentDay, 23, 59, 59);
          daysLate = Math.max(1, Math.floor((todayEnd.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24)));
        } else if (currentDay >= 16) {
          daysLate = currentDay - 15;
        }

        if (
          globalFineEnabled &&
          fineEnabledForMember &&
          !isExemptToday &&
          !paidFineMonthKeys.has(monthKey) &&
          daysLate > 0
        ) {
          const fineAmount = daysLate * yrDailyRate;
          overdueMonthsForFine.push({
            year: yr,
            id: m.id,
            name: m.name,
            monthNum: m.monthNum,
            monthKey,
            daysLate,
            fineAmount,
            installmentAmount: yrRate
          });
        }
      }
    }
  }

  // Collect frozen fines (months paid late without paying fine yet — locked amount, never grows!)
  const liveOverdueKeys = new Set(overdueMonthsForFine.map((om) => om.monthKey.toLowerCase()));
  const frozenFinesDue: SamityFrozenFineRecord[] = [];
  if (Array.isArray(user.samityFrozenFines)) {
    user.samityFrozenFines.forEach((ff) => {
      if (!ff || ff.status !== 'due') return;
      const fKey = String(ff.monthKey || '').toLowerCase();
      const amt = Math.max(0, Number(ff.amount) || 0);
      if (amt <= 0) return;
      if (paidFineMonthKeys.has(fKey) || liveOverdueKeys.has(fKey)) return;
      frozenFinesDue.push(ff);
    });
  }

  const frozenFineAmount = frozenFinesDue.reduce((s, item) => s + Math.max(0, Number(item.amount) || 0), 0);
  const totalOverdueDays =
    overdueMonthsForFine.reduce((s, item) => s + item.daysLate, 0) +
    frozenFinesDue.reduce((s, item) => s + (Number(item.daysLate) || 0), 0);
  const autoFineAmount = overdueMonthsForFine.reduce((s, item) => s + item.fineAmount, 0);
  const activeOverdueInstallmentTotal = overdueMonthsForFine.reduce((s, item) => s + item.installmentAmount, 0);
  const activeDailyFineRate = overdueMonthsForFine.reduce(
    (s, item) => s + Math.max(1, Math.round((item.installmentAmount / 1000) * ratePerThousand)),
    0
  );
  const manualDueFine = Math.max(0, Number(user.samityDueFine) || 0);
  const totalDueFine = autoFineAmount + frozenFineAmount + manualDueFine;

  return {
    isSamityMember,
    isSwitchOff,
    totalDepositWithInvest,
    regularSavingsOnly,
    totalExtraInvest,
    lifetimeTotalWithInvest: balances.lifetimeTotalWithInvest,
    lifetimeRegularSavings: balances.lifetimeRegularSavings,
    lifetimeExtraInvest: balances.lifetimeExtraInvest,
    selectedYearSummary: balances.yearSummary,
    profitLossSummary,
    monthlyRate,
    ratePerThousand,
    dailyFineRate,
    activeOverdueInstallmentTotal,
    activeDailyFineRate,
    unpaidMonthsCount,
    unpaidInstallmentTotal,
    unpaidMonthNames,
    overdueMonthsForFine,
    frozenFinesDue,
    frozenFineAmount,
    totalOverdueDays,
    autoFineAmount,
    manualDueFine,
    totalDueFine,
    totalPaidFine,
    fineEnabledForMember,
    globalFineEnabled,
    currentMonthUnpaidBeforeDeadline,
    daysUntilCurrentDeadline
  };
}

/**
 * Atomic Admin action: Deduct Samity overdue fine from member's Main Wallet (or record Cash collection),
 * mark overdue months' fines settled, clear manual due fine, log transaction, and send instant inbox notice.
 */
export async function adminDeductSamityFineWithNotice({
  member,
  fineAmount,
  method = 'wallet',
  reason = '',
  overdueMonths = [],
  adminName = 'এডমিন'
}: {
  member: User;
  fineAmount: number;
  method?: 'wallet' | 'cash';
  reason?: string;
  overdueMonths?: MemberSamityOverdueMonth[];
  adminName?: string;
}): Promise<{ success: boolean; message: string; newMainBalance?: number }> {
  const uid = member?.uid || (member as any)?.id;
  const cleanAmount = Math.max(0, Math.round(Number(fineAmount) || 0));
  if (!uid || cleanAmount <= 0) {
    return { success: false, message: 'সঠিক জরিমানার পরিমাণ ও সদস্য নির্বাচন করুন।' };
  }

  const userRef = doc(db, 'users', uid);
  const nowIso = new Date().toISOString();
  const now = new Date();
  const curMonthObj = SAMITY_MONTHS[now.getMonth()] || { id: 'december', name: 'ডিসেম্বর' };
  const curMonthKey = `${now.getFullYear()}-${curMonthObj.id}`;
  const monthsLabel = overdueMonths.length > 0
    ? overdueMonths.map(m => `${m.name} ${m.year}`).join(', ')
    : `${curMonthObj.name} ${now.getFullYear()}`;
  const totalDaysLate = overdueMonths.reduce((s, m) => s + (m.daysLate || 0), 0);
  const cleanReason = reason.trim() || `প্রতি মাসের ১৫ তারিখের ভিতরে কিস্তি পরিশোধ না করায় (${monthsLabel}) হাজারে ১ টাকা/দিন হারে বিলম্ব জরিমানা আদায়`;

  try {
    let finalMainBalance = getEffectiveBalance(member);

    await runTransaction(db, async (tx) => {
      const snap = await tx.get(userRef);
      if (!snap.exists()) {
        throw new Error('সদস্যের প্রোফাইল ডেটাবেজে পাওয়া যায়নি।');
      }
      const uData = snap.data() as any;
      const curBal = getEffectiveBalance(uData);
      const updatePayload: Record<string, any> = {
        samityDueFine: 0,
        samityDueFineReason: '',
        updatedAt: nowIso
      };

      if (method === 'wallet') {
        if (curBal < cleanAmount) {
          throw new Error(`সদস্যের মেইন ওয়ালেটে পর্যাপ্ত ব্যালেন্স নেই (বর্তমান ব্যালেন্স: ৳${curBal.toLocaleString('bn-BD')}, জরিমানা: ৳${cleanAmount.toLocaleString('bn-BD')})।`);
        }
        finalMainBalance = Math.max(0, curBal - cleanAmount);
        updatePayload.balance = finalMainBalance;
        updatePayload.mainBalance = finalMainBalance;
      } else {
        finalMainBalance = curBal;
      }

      const existingFines = Array.isArray(uData.samityPaidFines) ? [...uData.samityPaidFines] : [];
      const existingFrozen: SamityFrozenFineRecord[] = Array.isArray(uData.samityFrozenFines) ? [...uData.samityFrozenFines] : [];
      const dueFrozen = existingFrozen.filter((ff) => ff && ff.status === 'due');

      if (dueFrozen.length > 0) {
        updatePayload.samityFrozenFines = existingFrozen.map((ff) =>
          ff && ff.status === 'due' ? { ...ff, status: 'paid' as const } : ff
        );
        dueFrozen.forEach((ff, i) => {
          if (!existingFines.some((f: any) => String(f.monthKey || '').toLowerCase() === String(ff.monthKey || '').toLowerCase())) {
            existingFines.push({
              id: `fine_frz_adm_${Date.now()}_${i}`,
              monthKey: ff.monthKey,
              monthLabel: ff.monthLabel,
              amount: ff.amount,
              daysLate: ff.daysLate,
              paidAt: nowIso,
              method,
              note: cleanReason
            });
          }
        });
      }

      if (overdueMonths.length > 0) {
        overdueMonths.forEach((om, i) => {
          if (!existingFines.some((f: any) => String(f.monthKey || '').toLowerCase() === String(om.monthKey || '').toLowerCase())) {
            existingFines.push({
              id: `fine_adm_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 5)}`,
              monthKey: om.monthKey,
              monthLabel: `${om.name} ${om.year}`,
              amount: i === 0 && overdueMonths.length === 1 && dueFrozen.length === 0 ? cleanAmount : om.fineAmount,
              daysLate: om.daysLate,
              paidAt: nowIso,
              method,
              note: cleanReason
            });
          }
        });
      } else if (dueFrozen.length === 0) {
        existingFines.push({
          id: `fine_adm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          monthKey: `${curMonthKey}-custom-${Date.now()}`,
          monthLabel: monthsLabel,
          amount: cleanAmount,
          daysLate: totalDaysLate,
          paidAt: nowIso,
          method,
          note: cleanReason
        });
      }

      updatePayload.samityPaidFines = existingFines;
      updatePayload.totalSamityFinePaid = (Number(uData.totalSamityFinePaid) || 0) + cleanAmount;
      tx.update(userRef, updatePayload);

      const txRef = doc(collection(db, 'transactions'));
      tx.set(txRef, {
        id: txRef.id,
        userId: uid,
        userName: uData.name || member.name || '',
        userPhone: uData.phone || member.phone || '',
        memberId: uData.memberId || member.memberId || '',
        type: 'samity_late_fine',
        category: 'fine',
        typeLabel: `সমিতি বিলম্ব জরিমানা (${monthsLabel})`,
        amount: cleanAmount,
        status: 'approved',
        isApproved: true,
        paymentMethod: method === 'wallet' ? 'BNB Wallet (Admin Fine Deduct)' : 'Cash Collected (Admin)',
        description: `${cleanReason}। (${method === 'wallet' ? `মেইন ওয়ালেট থেকে ৳${cleanAmount} কর্তন; নতুন ব্যালেন্স ৳${finalMainBalance}` : `নগদ ৳${cleanAmount} আদায়`})`,
        adminNote: cleanReason,
        processedBy: adminName,
        createdAt: nowIso,
        receiptNo: `FINE-ADM-${Date.now()}`
      });

      const notifRef = doc(collection(db, 'user_notifications'));
      tx.set(notifRef, {
        id: notifRef.id,
        userId: uid,
        memberId: uData.memberId || member.memberId || '',
        phone: uData.phone || member.phone || '',
        userPhone: uData.phone || member.phone || '',
        title: `⏰ সমিতি বিলম্ব জরিমানা ${method === 'wallet' ? 'কর্তন' : 'আদায়'} (৳${cleanAmount.toLocaleString('bn-BD')})`,
        body: method === 'wallet'
          ? `আপনার মেইন ওয়ালেট থেকে সমিতির বকেয়া বিলম্ব জরিমানা বাবদ ৳${cleanAmount.toLocaleString('bn-BD')} টাকা কর্তন করা হয়েছে। পূর্বের ব্যালেন্স ছিল ৳${curBal.toLocaleString('bn-BD')}, বর্তমান ব্যালেন্স ৳${finalMainBalance.toLocaleString('bn-BD')}। কারণ: ${cleanReason}। (প্রতি মাসের ১৫ তারিখের ভিতরে কিস্তি পরিশোধ বাধ্যতামূলক)।`
          : `সমিতির বকেয়া বিলম্ব জরিমানা বাবদ ৳${cleanAmount.toLocaleString('bn-BD')} টাকা নগদ আদায় হিসেবে সংরক্ষণ করা হয়েছে। কারণ: ${cleanReason}।`,
        message: method === 'wallet'
          ? `আপনার মেইন ওয়ালেট থেকে সমিতির বকেয়া বিলম্ব জরিমানা বাবদ ৳${cleanAmount.toLocaleString('bn-BD')} টাকা কর্তন করা হয়েছে। নতুন ব্যালেন্স: ৳${finalMainBalance.toLocaleString('bn-BD')}। কারণ: ${cleanReason}।`
          : `সমিতির বিলম্ব জরিমানা বাবদ ৳${cleanAmount.toLocaleString('bn-BD')} টাকা নগদ আদায় হয়েছে। কারণ: ${cleanReason}।`,
        read: false,
        isPersonal: true,
        isTransactionHistory: true,
        type: 'fine',
        category: 'fine',
        notifyType: 'debit',
        amount: cleanAmount,
        createdAt: nowIso
      });
    });

    return {
      success: true,
      newMainBalance: finalMainBalance,
      message: `✅ ${member.name || 'সদস্য'}-এর ৳${cleanAmount.toLocaleString('bn-BD')} টাকা জরিমানা ${method === 'wallet' ? 'ওয়ালেট থেকে কর্তন' : 'নগদ আদায়'} ও ইনবক্স নোটিশ সফলভাবে পাঠানো হয়েছে!`
    };
  } catch (err: any) {
    console.error('Error in adminDeductSamityFineWithNotice:', err);
    return {
      success: false,
      message: err?.message || 'জরিমানা কর্তন করতে সমস্যা হয়েছে।'
    };
  }
}

/**
 * Admin helper to set/update or waive a member's manual due fine & send notice.
 */
export async function adminSetMemberDueFineWithNotice({
  member,
  dueFineAmount,
  reason = '',
  sendNotice = true,
  waiveAutoFines = false,
  overdueMonths = []
}: {
  member: User;
  dueFineAmount: number;
  reason?: string;
  sendNotice?: boolean;
  waiveAutoFines?: boolean;
  overdueMonths?: MemberSamityOverdueMonth[];
}): Promise<{ success: boolean; message: string }> {
  const uid = member?.uid || (member as any)?.id;
  if (!uid) return { success: false, message: 'সদস্য আইডি পাওয়া যায়নি।' };

  const cleanFine = Math.max(0, Math.round(Number(dueFineAmount) || 0));
  const nowIso = new Date().toISOString();
  const userRef = doc(db, 'users', uid);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(userRef);
      if (!snap.exists()) throw new Error('সদস্যের তথ্য পাওয়া যায়নি।');
      const uData = snap.data() as any;

      const updatePayload: Record<string, any> = {
        samityDueFine: cleanFine,
        samityDueFineReason: reason.trim(),
        updatedAt: nowIso
      };

      if (waiveAutoFines) {
        const existingFines = Array.isArray(uData.samityPaidFines) ? [...uData.samityPaidFines] : [];
        if (overdueMonths.length > 0) {
          overdueMonths.forEach((om, i) => {
            if (!existingFines.some((f: any) => String(f.monthKey || '').toLowerCase() === String(om.monthKey || '').toLowerCase())) {
              existingFines.push({
                id: `fine_waive_${Date.now()}_${i}`,
                monthKey: om.monthKey,
                monthLabel: `${om.name} ${om.year}`,
                amount: 0,
                daysLate: om.daysLate,
                paidAt: nowIso,
                method: 'waived',
                note: reason.trim() || 'এডমিন কর্তৃক জরিমানা মওকুফ'
              });
            }
          });
          updatePayload.samityPaidFines = existingFines;
        }
        if (Array.isArray(uData.samityFrozenFines) && uData.samityFrozenFines.some((ff: any) => ff?.status === 'due')) {
          updatePayload.samityFrozenFines = uData.samityFrozenFines.map((ff: any) =>
            ff && ff.status === 'due' ? { ...ff, status: 'waived' } : ff
          );
        }
      }

      tx.update(userRef, updatePayload);

      if (sendNotice) {
        const notifRef = doc(collection(db, 'user_notifications'));
        const isWaive = cleanFine === 0 && waiveAutoFines;
        const notifTitle = isWaive
          ? '✅ সমিতি বিলম্ব জরিমানা মওকুফ করা হয়েছে'
          : `⚠️ সমিতি বকেয়া জরিমানা নোটিশ (৳${cleanFine.toLocaleString('bn-BD')})`;
        const notifBody = isWaive
          ? `এডমিন কর্তৃক আপনার বকেয়া সমিতি বিলম্ব জরিমানা মওকুফ (৳০) করা হয়েছে। ${reason.trim() ? `মন্তব্য: ${reason.trim()}।` : ''} অনুগ্রহ করে প্রতি মাসের ১৫ তারিখের ভিতরে নিয়মিত কিস্তি পরিশোধ করুন।`
          : `আপনার সমিতি একাউন্টে ৳${cleanFine.toLocaleString('bn-BD')} টাকা বকেয়া জরিমানা যুক্ত করা হয়েছে। কারণ: ${reason.trim() || '১৫ তারিখের ভিতরে কিস্তি পরিশোধ না করা (হাজারে ১ টাকা/দিন)'}। অনুগ্রহ করে দ্রুত পরিশোধ করুন।`;

        tx.set(notifRef, {
          id: notifRef.id,
          userId: uid,
          memberId: uData.memberId || member.memberId || '',
          phone: uData.phone || member.phone || '',
          userPhone: uData.phone || member.phone || '',
          title: notifTitle,
          body: notifBody,
          message: notifBody,
          read: false,
          isPersonal: true,
          type: isWaive ? 'notice' : 'fine',
          category: isWaive ? 'notice' : 'fine',
          amount: cleanFine,
          createdAt: nowIso
        });
      }
    });

    return {
      success: true,
      message: cleanFine === 0 && waiveAutoFines
        ? '✅ জরিমানা সফলভাবে মওকুফ (৳০) করা হয়েছে এবং সদস্যকে নোটিশ পাঠানো হয়েছে।'
        : `✅ বকেয়া জরিমানা ৳${cleanFine.toLocaleString('bn-BD')} আপডেট ও সদস্যকে নোটিশ পাঠানো হয়েছে।`
    };
  } catch (err: any) {
    console.error('Error in adminSetMemberDueFineWithNotice:', err);
    return { success: false, message: err?.message || 'জরিমানা আপডেট করতে সমস্যা হয়েছে।' };
  }
}

/**
 * Admin action: Send a formal overdue installment & late fine warning notice
 * directly to the member's top-right notification inbox before deducting.
 */
export async function adminSendSamityFineNotice({
  member,
  summary,
  customNote = '',
  adminName = 'এডমিন'
}: {
  member: User;
  summary: MemberSamitySummary;
  customNote?: string;
  adminName?: string;
}): Promise<{ success: boolean; message: string }> {
  const uid = member?.uid || (member as any)?.id;
  if (!uid) return { success: false, message: 'সদস্য আইডি পাওয়া যায়নি।' };

  const nowIso = new Date().toISOString();
  const overdueListText = summary.overdueMonthsForFine.length > 0
    ? summary.overdueMonthsForFine.map((m) => `${m.name} ${m.year} (${m.daysLate} দিন = ৳${m.fineAmount})`).join(', ')
    : '';
  const frozenListText = summary.frozenFinesDue.length > 0
    ? summary.frozenFinesDue.map((f) => `${f.monthLabel} (স্থির ৳${f.amount})`).join(', ')
    : '';
  const detailParts = [overdueListText, frozenListText].filter(Boolean).join(' • ');
  const activeRateLine = summary.activeDailyFineRate > 0
    ? `বর্তমানে ৳${summary.activeOverdueInstallmentTotal.toLocaleString('bn-BD')} বকেয়ার উপর প্রতিদিন ৳${summary.activeDailyFineRate} হারে জরিমানা বাড়ছে।`
    : 'কিস্তি পরিশোধ করলে জরিমানা বৃদ্ধি বন্ধ হয়ে যাবে।';
  const noteSuffix = customNote.trim() ? ` এডমিন বার্তা: ${customNote.trim()}।` : '';

  const title = `⚠️ সমিতি বকেয়া ও বিলম্ব জরিমানা সতর্কতা (৳${summary.totalDueFine.toLocaleString('bn-BD')})`;
  const body = `সম্মানিত ${member.name || 'সদস্য'}, আপনার সমিতির ${summary.unpaidMonthsCount > 0 ? `${summary.unpaidMonthsCount} মাসের কিস্তি (৳${summary.unpaidInstallmentTotal.toLocaleString('bn-BD')})` : 'বকেয়া'} ও মোট বিলম্ব জরিমানা ৳${summary.totalDueFine.toLocaleString('bn-BD')} টাকা অপরিশোধিত রয়েছে${detailParts ? ` [${detailParts}]` : ''}। ${activeRateLine} অনুগ্রহ করে দ্রুত কিস্তি ও জরিমানা পরিশোধ করুন; অন্যথায় এডমিন প্যানেল হতে ওয়ালেট থেকে জরিমানা কর্তন করা হতে পারে।${noteSuffix}`;

  try {
    const notifRef = doc(collection(db, 'user_notifications'));
    await setDoc(notifRef, {
      id: notifRef.id,
      userId: uid,
      memberId: member.memberId || '',
      phone: member.phone || '',
      userPhone: member.phone || '',
      title,
      body,
      message: body,
      read: false,
      isPersonal: true,
      type: 'fine',
      category: 'fine',
      amount: summary.totalDueFine,
      sentBy: adminName,
      createdAt: nowIso
    });
    return {
      success: true,
      message: `📩 ${member.name || 'সদস্য'}-এর ইনবক্সে বকেয়া জরিমানা সতর্কতা নোটিশ (৳${summary.totalDueFine.toLocaleString('bn-BD')}) পাঠানো হয়েছে!`
    };
  } catch (err: any) {
    console.error('Error in adminSendSamityFineNotice:', err);
    return { success: false, message: err?.message || 'নোটিশ পাঠাতে সমস্যা হয়েছে।' };
  }
}

/**
 * Member self-service: Pay accrued/frozen Samity due fines directly from Main Wallet.
 */
export async function memberPaySamityDueFine({
  member,
  summary
}: {
  member: User;
  summary: MemberSamitySummary;
}): Promise<{ success: boolean; message: string; newMainBalance?: number }> {
  const uid = member?.uid || (member as any)?.id;
  const fineAmt = Math.max(0, Math.round(Number(summary.totalDueFine) || 0));
  if (!uid || fineAmt <= 0) {
    return { success: false, message: 'পরিশোধ করার মতো কোনো বকেয়া জরিমানা নেই।' };
  }

  const userRef = doc(db, 'users', uid);
  const nowIso = new Date().toISOString();
  const monthsLabel = [
    ...summary.overdueMonthsForFine.map((m) => `${m.name} ${m.year}`),
    ...summary.frozenFinesDue.map((f) => f.monthLabel)
  ].join(', ') || 'বিলম্ব জরিমানা';

  try {
    let finalMainBalance = getEffectiveBalance(member);

    await runTransaction(db, async (tx) => {
      const snap = await tx.get(userRef);
      if (!snap.exists()) throw new Error('ব্যবহারকারীর প্রোফাইল পাওয়া যায়নি।');
      const uData = snap.data() as any;
      const curBal = getEffectiveBalance(uData);
      if (curBal < fineAmt) {
        throw new Error(`আপনার মেইন ব্যালেন্স ৳${curBal.toLocaleString('bn-BD')}। জরিমানা ৳${fineAmt.toLocaleString('bn-BD')} পরিশোধ করতে পর্যাপ্ত ব্যালেন্স নেই।`);
      }

      finalMainBalance = Math.max(0, curBal - fineAmt);
      const existingFines = Array.isArray(uData.samityPaidFines) ? [...uData.samityPaidFines] : [];
      const existingFrozen: SamityFrozenFineRecord[] = Array.isArray(uData.samityFrozenFines) ? [...uData.samityFrozenFines] : [];

      const updatedFrozen = existingFrozen.map((ff) =>
        ff && ff.status === 'due' ? { ...ff, status: 'paid' as const } : ff
      );

      summary.frozenFinesDue.forEach((ff, i) => {
        if (!existingFines.some((f: any) => String(f.monthKey || '').toLowerCase() === String(ff.monthKey || '').toLowerCase())) {
          existingFines.push({
            id: `fine_self_frz_${Date.now()}_${i}`,
            monthKey: ff.monthKey,
            monthLabel: ff.monthLabel,
            amount: ff.amount,
            daysLate: ff.daysLate,
            paidAt: nowIso,
            method: 'wallet',
            note: 'সদস্য কর্তৃক স্থির বকেয়া জরিমানা পরিশোধ'
          });
        }
      });

      summary.overdueMonthsForFine.forEach((om, i) => {
        if (!existingFines.some((f: any) => String(f.monthKey || '').toLowerCase() === String(om.monthKey || '').toLowerCase())) {
          existingFines.push({
            id: `fine_self_${Date.now()}_${i}`,
            monthKey: om.monthKey,
            monthLabel: `${om.name} ${om.year}`,
            amount: om.fineAmount,
            daysLate: om.daysLate,
            paidAt: nowIso,
            method: 'wallet',
            note: `সদস্য কর্তৃক ${om.name} ${om.year} বিলম্ব জরিমানা পরিশোধ (${om.daysLate} দিন)`
          });
        }
      });

      if (summary.manualDueFine > 0 && summary.overdueMonthsForFine.length === 0 && summary.frozenFinesDue.length === 0) {
        existingFines.push({
          id: `fine_self_man_${Date.now()}`,
          monthKey: `manual-${Date.now()}`,
          monthLabel: 'বকেয়া জরিমানা',
          amount: summary.manualDueFine,
          daysLate: 0,
          paidAt: nowIso,
          method: 'wallet',
          note: 'সদস্য কর্তৃক বকেয়া জরিমানা পরিশোধ'
        });
      }

      tx.update(userRef, {
        balance: finalMainBalance,
        mainBalance: finalMainBalance,
        samityDueFine: 0,
        samityDueFineReason: '',
        samityPaidFines: existingFines,
        samityFrozenFines: updatedFrozen,
        totalSamityFinePaid: (Number(uData.totalSamityFinePaid) || 0) + fineAmt,
        updatedAt: nowIso
      });

      const txRef = doc(collection(db, 'transactions'));
      tx.set(txRef, {
        id: txRef.id,
        userId: uid,
        userName: uData.name || member.name || '',
        userPhone: uData.phone || member.phone || '',
        memberId: uData.memberId || member.memberId || '',
        type: 'samity_late_fine',
        category: 'fine',
        typeLabel: `সমিতি বিলম্ব জরিমানা পরিশোধ (${monthsLabel})`,
        amount: fineAmt,
        status: 'approved',
        isApproved: true,
        paymentMethod: 'BNB Wallet',
        description: `সদস্য কর্তৃক মেইন ওয়ালেট থেকে সমিতির বকেয়া বিলম্ব জরিমানা ৳${fineAmt.toLocaleString('bn-BD')} পরিশোধ করা হয়েছে।`,
        createdAt: nowIso,
        receiptNo: `FINE-SELF-${Date.now()}`
      });

      const notifRef = doc(collection(db, 'user_notifications'));
      tx.set(notifRef, {
        id: notifRef.id,
        userId: uid,
        memberId: uData.memberId || member.memberId || '',
        phone: uData.phone || member.phone || '',
        userPhone: uData.phone || member.phone || '',
        title: `✅ বিলম্ব জরিমানা পরিশোধ সফল (৳${fineAmt.toLocaleString('bn-BD')})`,
        body: `আপনার মেইন ওয়ালেট থেকে সমিতির বিলম্ব জরিমানা ৳${fineAmt.toLocaleString('bn-BD')} (${monthsLabel}) সফলভাবে পরিশোধ হয়েছে। নতুন ব্যালেন্স: ৳${finalMainBalance.toLocaleString('bn-BD')}।`,
        message: `বিলম্ব জরিমানা ৳${fineAmt.toLocaleString('bn-BD')} পরিশোধ সফল হয়েছে।`,
        read: false,
        isPersonal: true,
        isTransactionHistory: true,
        type: 'fine',
        category: 'fine',
        notifyType: 'debit',
        amount: fineAmt,
        createdAt: nowIso
      });
    });

    return {
      success: true,
      newMainBalance: finalMainBalance,
      message: `✅ আপনার ৳${fineAmt.toLocaleString('bn-BD')} টাকা বিলম্ব জরিমানা সফলভাবে পরিশোধ হয়েছে!`
    };
  } catch (err: any) {
    console.error('Error in memberPaySamityDueFine:', err);
    return { success: false, message: err?.message || 'জরিমানা পরিশোধ করতে সমস্যা হয়েছে।' };
  }
}

/**
 * Member sets & locks their monthly installment rate for a specific year (January–December) ONCE per year.
 * Preserves current/past years cleanly so setting a future year NEVER causes false dues or alters prior year history.
 */
export async function memberSetYearlySavingsRate({
  user,
  year,
  monthlyRate
}: {
  user: User;
  year: number;
  monthlyRate: number;
}): Promise<{
  success: boolean;
  message: string;
  yearlySavingsTargets?: Record<string, number>;
  yearlySavingsLocked?: Record<string, boolean>;
}> {
  const uid = user?.uid || (user as any)?.id;
  const safeYear = Math.min(2050, Math.max(2026, Math.round(Number(year) || new Date().getFullYear())));
  const cleanRate = Math.round(Number(monthlyRate) || 0);

  if (!uid) {
    return { success: false, message: 'সদস্যের পরিচয় পাওয়া যায়নি।' };
  }
  if (cleanRate < 500 || cleanRate > 5000000) {
    return { success: false, message: 'মাসিক কিস্তির হার কমপক্ষে ৳৫০০ টাকা হতে হবে।' };
  }

  try {
    const userRef = doc(db, 'users', uid);
    const nowIso = new Date().toISOString();
    const curYear = Math.min(2050, Math.max(2026, new Date().getFullYear()));
    let savedTargets: Record<string, number> = {};
    let savedLocks: Record<string, boolean> = {};

    await runTransaction(db, async (tx) => {
      const snap = await tx.get(userRef);
      if (!snap.exists()) throw new Error('ব্যবহারকারীর প্রোফাইল পাওয়া যায়নি।');
      const fresh = { uid: snap.id, ...snap.data() } as User;

      if (fresh.yearlySavingsLocked?.[String(safeYear)]) {
        throw new Error(`${safeYear} সালের মাসিক কিস্তির হার ইতিমধ্যে ১ বার নির্ধারণ করা হয়ে গেছে। পরিবর্তনের প্রয়োজন হলে এডমিনের সাথে যোগাযোগ করুন।`);
      }

      const targets = buildPreservedYearlyTargetsMap(fresh, curYear);
      // Also preserve any prior year that has paid months
      SAMITY_YEARS.forEach((yr) => {
        if (yr < safeYear && !targets[String(yr)]) {
          const hasPaid = SAMITY_MONTHS.some((m, idx) => isUserMonthPaid(fresh, yr, m.id, idx));
          if (hasPaid) {
            targets[String(yr)] = getUserMonthlyInstallmentRate(fresh, yr);
          }
        }
      });
      targets[String(safeYear)] = cleanRate;

      const locks: Record<string, boolean> = { ...(fresh.yearlySavingsLocked || {}), [String(safeYear)]: true };
      const lockMeta: Record<string, SamityYearlyLockMeta> = {
        ...(fresh.yearlySavingsLockMeta || {}),
        [String(safeYear)]: {
          amount: cleanRate,
          lockedAt: nowIso,
          lockedBy: 'member'
        }
      };

      const updatePayload: Record<string, any> = {
        yearlySavingsTargets: targets,
        yearlySavingsLocked: locks,
        yearlySavingsLockMeta: lockMeta,
        updatedAt: nowIso
      };
      if (safeYear === curYear) {
        updatePayload.monthlySavingsTarget = cleanRate;
      }

      tx.update(userRef, updatePayload);

      const notifRef = doc(collection(db, 'user_notifications'));
      tx.set(notifRef, {
        id: notifRef.id,
        userId: uid,
        memberId: fresh.memberId || '',
        title: `🔒 ${safeYear} সালের মাসিক কিস্তি নির্ধারিত (৳${cleanRate.toLocaleString('bn-BD')})`,
        body: `আপনার ${safeYear} সালের (জানুয়ারি–ডিসেম্বর) মাসিক সঞ্চয় কিস্তির হার ৳${cleanRate.toLocaleString('bn-BD')}/মাস হিসেবে নির্ধারণ করা হয়েছে। পূর্ববর্তী বা অন্য বছরের কিস্তির হিসাব সম্পূর্ণ অপরিবর্তিত রয়েছে।`,
        message: `${safeYear} সালের মাসিক কিস্তি ৳${cleanRate.toLocaleString('bn-BD')} নির্ধারিত হয়েছে।`,
        read: false,
        isPersonal: true,
        isTransactionHistory: true,
        category: 'transaction',
        type: 'samity_yearly_rate',
        createdAt: nowIso
      });

      const adminNotifRef = doc(collection(db, 'admin_notifications'));
      tx.set(adminNotifRef, {
        id: adminNotifRef.id,
        title: `📅 ${safeYear} সালের মাসিক কিস্তি সেট (${fresh.name || 'সদস্য'})`,
        message: `${fresh.name || 'সদস্য'} (${fresh.memberId || 'N/A'}) ${safeYear} সালের জন্য মাসিক কিস্তি ৳${cleanRate.toLocaleString('bn-BD')} নির্ধারণ করেছেন।`,
        userId: uid,
        memberId: fresh.memberId || '',
        userName: fresh.name || '',
        type: 'samity_yearly_rate',
        read: false,
        createdAt: nowIso
      });

      savedTargets = targets;
      savedLocks = locks;
    });

    return {
      success: true,
      yearlySavingsTargets: savedTargets,
      yearlySavingsLocked: savedLocks,
      message: `✅ ${safeYear} সালের (জানুয়ারি–ডিসেম্বর) মাসিক কিস্তি ৳${cleanRate.toLocaleString('bn-BD')} সফলভাবে নির্ধারিত হয়েছে!`
    };
  } catch (err: any) {
    return { success: false, message: err?.message || 'বছরভিত্তিক কিস্তি সেট করতে সমস্যা হয়েছে।' };
  }
}

/**
 * Admin overrides or updates a member's monthly installment rate for a SPECIFIC year at any time
 * without touching or corrupting any other year's paid status or dues.
 */
export async function adminSetMemberYearlySavingsRate({
  member,
  year,
  monthlyRate,
  lockForMember = true,
  reason = '',
  adminName = 'এডমিন'
}: {
  member: User;
  year: number;
  monthlyRate: number;
  lockForMember?: boolean;
  reason?: string;
  adminName?: string;
}): Promise<{
  success: boolean;
  message: string;
  yearlySavingsTargets?: Record<string, number>;
  yearlySavingsLocked?: Record<string, boolean>;
  yearlySavingsLockMeta?: Record<string, SamityYearlyLockMeta>;
}> {
  const uid = member?.uid || (member as any)?.id;
  const safeYear = Math.min(2050, Math.max(2026, Math.round(Number(year) || new Date().getFullYear())));
  const cleanRate = Math.round(Number(monthlyRate) || 0);

  if (!uid) {
    return { success: false, message: 'সদস্যের প্রোফাইল পাওয়া যায়নি।' };
  }
  if (cleanRate < 500 || cleanRate > 5000000) {
    return { success: false, message: 'সঠিক মাসিক কিস্তির হার লিখুন (কমপক্ষে ৳৫০০)।' };
  }

  try {
    const userRef = doc(db, 'users', uid);
    const nowIso = new Date().toISOString();
    const curYear = Math.min(2050, Math.max(2026, new Date().getFullYear()));
    let savedTargets: Record<string, number> = {};
    let savedLocks: Record<string, boolean> = {};
    let savedMeta: Record<string, SamityYearlyLockMeta> = {};

    await runTransaction(db, async (tx) => {
      const snap = await tx.get(userRef);
      if (!snap.exists()) throw new Error('সদস্যের প্রোফাইল পাওয়া যায়নি।');
      const fresh = { uid: snap.id, ...snap.data() } as User;

      const targets = buildPreservedYearlyTargetsMap(fresh, curYear);
      SAMITY_YEARS.forEach((yr) => {
        if (yr !== safeYear && !targets[String(yr)]) {
          const hasPaid = SAMITY_MONTHS.some((m, idx) => isUserMonthPaid(fresh, yr, m.id, idx));
          if (hasPaid) {
            targets[String(yr)] = getUserMonthlyInstallmentRate(fresh, yr);
          }
        }
      });
      targets[String(safeYear)] = cleanRate;

      const locks: Record<string, boolean> = {
        ...(fresh.yearlySavingsLocked || {}),
        [String(safeYear)]: Boolean(lockForMember)
      };
      const meta: Record<string, SamityYearlyLockMeta> = {
        ...(fresh.yearlySavingsLockMeta || {}),
        [String(safeYear)]: {
          amount: cleanRate,
          lockedAt: nowIso,
          lockedBy: 'admin',
          adminName,
          note: reason.trim()
        }
      };

      const updatePayload: Record<string, any> = {
        yearlySavingsTargets: targets,
        yearlySavingsLocked: locks,
        yearlySavingsLockMeta: meta,
        updatedAt: nowIso
      };
      if (safeYear === curYear) {
        updatePayload.monthlySavingsTarget = cleanRate;
      }

      tx.update(userRef, updatePayload);

      const cleanNote = reason.trim();
      const txRef = doc(collection(db, 'transactions'));
      tx.set(txRef, {
        id: txRef.id,
        userId: uid,
        userName: fresh.name || member.name || '',
        userPhone: fresh.phone || member.phone || '',
        memberId: fresh.memberId || member.memberId || '',
        type: 'samity_yearly_rate_update',
        category: 'samity_admin',
        typeLabel: `${safeYear} সালের মাসিক কিস্তির হার পরিবর্তন`,
        amount: cleanRate,
        status: 'approved',
        isApproved: true,
        paymentMethod: adminName,
        description: `${adminName} কর্তৃক ${safeYear} সালের মাসিক কিস্তির হার ৳${cleanRate.toLocaleString('bn-BD')}/মাস নির্ধারণ করা হয়েছে।${cleanNote ? ` কারণ: ${cleanNote}` : ''}`,
        createdAt: nowIso,
        receiptNo: `RATE-${safeYear}-${Date.now()}`
      });

      const notifRef = doc(collection(db, 'user_notifications'));
      tx.set(notifRef, {
        id: notifRef.id,
        userId: uid,
        memberId: fresh.memberId || member.memberId || '',
        phone: fresh.phone || member.phone || '',
        userPhone: fresh.phone || member.phone || '',
        title: `📢 ${safeYear} সালের মাসিক কিস্তি আপডেট (৳${cleanRate.toLocaleString('bn-BD')})`,
        body: `এডমিন প্যানেল থেকে আপনার ${safeYear} সালের (জানুয়ারি–ডিসেম্বর) মাসিক কিস্তির হার ৳${cleanRate.toLocaleString('bn-BD')}/মাস নির্ধারণ করা হয়েছে।${cleanNote ? ` মন্তব্য: ${cleanNote}` : ''} অন্য বছরের পূর্বের হিসাব অপরিবর্তিত থাকবে।`,
        message: `${safeYear} সালের মাসিক কিস্তি ৳${cleanRate.toLocaleString('bn-BD')}/মাস করা হয়েছে।`,
        read: false,
        isPersonal: true,
        isTransactionHistory: true,
        type: 'samity_yearly_rate_update',
        category: 'samity',
        createdAt: nowIso
      });

      savedTargets = targets;
      savedLocks = locks;
      savedMeta = meta;
    });

    return {
      success: true,
      yearlySavingsTargets: savedTargets,
      yearlySavingsLocked: savedLocks,
      yearlySavingsLockMeta: savedMeta,
      message: `✅ ${safeYear} সালের মাসিক কিস্তি ৳${cleanRate.toLocaleString('bn-BD')}/মাস সেট করে মেম্বারকে নোটিফিকেশন পাঠানো হয়েছে!`
    };
  } catch (err: any) {
    return { success: false, message: err?.message || 'বছরভিত্তিক কিস্তি আপডেট করতে সমস্যা হয়েছে।' };
  }
}

/**
 * Atomic Admin CRUD for Project-Wise Profit (+) and Loss (-) entries per member.
 * Auto-calculates Net Profit/Loss, updates profitsBalance, logs transaction, and sends user notification.
 */
export async function adminSaveMemberProjectProfitLoss({
  member,
  action,
  entry,
  entryId,
  adminName = 'এডমিন'
}: {
  member: User;
  action: 'add' | 'update' | 'delete';
  entry?: Partial<SamityProjectProfitLossEntry>;
  entryId?: string;
  adminName?: string;
}): Promise<{
  success: boolean;
  message: string;
  entries?: SamityProjectProfitLossEntry[];
  netProfitLoss?: number;
}> {
  const uid = member?.uid || (member as any)?.id;
  if (!uid) {
    return { success: false, message: 'সদস্যের প্রোফাইল পাওয়া যায়নি।' };
  }

  if (action !== 'delete') {
    const pName = String(entry?.projectName || '').trim();
    const amt = Math.round(Number(entry?.amount) || 0);
    if (!pName) {
      return { success: false, message: 'অনুগ্রহ করে প্রজেক্টের নাম লিখুন।' };
    }
    if (amt <= 0) {
      return { success: false, message: 'লাভ বা লসের সঠিক টাকার পরিমাণ লিখুন।' };
    }
  }

  try {
    const userRef = doc(db, 'users', uid);
    const nowIso = new Date().toISOString();
    let finalList: SamityProjectProfitLossEntry[] = [];
    let finalNet = 0;

    await runTransaction(db, async (tx) => {
      const snap = await tx.get(userRef);
      if (!snap.exists()) throw new Error('সদস্যের প্রোফাইল পাওয়া যায়নি।');
      const fresh = snap.data() as User;
      const existingList: SamityProjectProfitLossEntry[] = Array.isArray(fresh.samityProjectProfitLoss)
        ? [...fresh.samityProjectProfitLoss]
        : [];

      let targetEntry: SamityProjectProfitLossEntry | undefined;
      if (action === 'add' && entry) {
        targetEntry = {
          id: entry.id || `pl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          projectName: String(entry.projectName || '').trim(),
          type: entry.type === 'loss' ? 'loss' : 'profit',
          amount: Math.round(Number(entry.amount) || 0),
          year: Number(entry.year) || new Date().getFullYear(),
          date: entry.date || nowIso.split('T')[0],
          note: String(entry.note || '').trim(),
          createdAt: nowIso,
          createdBy: adminName
        };
        finalList = [targetEntry, ...existingList];
      } else if (action === 'update' && entryId && entry) {
        finalList = existingList.map((item) => {
          if (item.id !== entryId) return item;
          targetEntry = {
            ...item,
            projectName: String(entry.projectName || item.projectName).trim(),
            type: entry.type === 'loss' ? 'loss' : 'profit',
            amount: Math.round(Number(entry.amount) || 0),
            year: Number(entry.year) || item.year || new Date().getFullYear(),
            date: entry.date || item.date || nowIso.split('T')[0],
            note: String(entry.note ?? item.note ?? '').trim(),
            updatedAt: nowIso
          };
          return targetEntry;
        });
      } else if (action === 'delete' && entryId) {
        targetEntry = existingList.find((item) => item.id === entryId);
        finalList = existingList.filter((item) => item.id !== entryId);
      } else {
        finalList = existingList;
      }

      let totalProfit = 0;
      let totalLoss = 0;
      finalList.forEach((item) => {
        const amt = Math.max(0, Number(item.amount) || 0);
        if (item.type === 'loss') totalLoss += amt;
        else totalProfit += amt;
      });
      finalNet = totalProfit - totalLoss;

      tx.update(userRef, {
        samityProjectProfitLoss: finalList,
        profitsBalance: finalNet,
        updatedAt: nowIso
      });

      const isLoss = targetEntry?.type === 'loss';
      const entryAmt = Math.max(0, Number(targetEntry?.amount) || 0);
      const pName = targetEntry?.projectName || 'প্রজেক্ট';
      const signedNetLabel = finalNet >= 0 ? `+৳${finalNet.toLocaleString('bn-BD')}` : `-৳${Math.abs(finalNet).toLocaleString('bn-BD')}`;

      const txRef = doc(collection(db, 'transactions'));
      tx.set(txRef, {
        id: txRef.id,
        userId: uid,
        userName: fresh.name || member.name || '',
        userPhone: fresh.phone || member.phone || '',
        memberId: fresh.memberId || member.memberId || '',
        type: action === 'delete' ? 'samity_profit_loss_delete' : (isLoss ? 'samity_project_loss' : 'samity_project_profit'),
        category: 'profit_loss',
        typeLabel: action === 'delete'
          ? `প্রজেক্ট লাভ-লস মুছে ফেলা (${pName})`
          : `${isLoss ? 'প্রজেক্ট লস (-)' : 'প্রজেক্ট লাভ (+)'} — ${pName}`,
        amount: entryAmt,
        status: 'approved',
        isApproved: true,
        paymentMethod: adminName,
        description: action === 'delete'
          ? `এডমিন ${adminName} কর্তৃক "${pName}" প্রজেক্টের লাভ-লস এন্ট্রি মুছে ফেলা হয়েছে। বর্তমান নিট লাভ/লস: ${signedNetLabel}।`
          : `"${pName}" প্রজেক্টে ${isLoss ? `লস -৳${entryAmt.toLocaleString('bn-BD')}` : `লাভ +৳${entryAmt.toLocaleString('bn-BD')}`} যুক্ত হয়েছে।${targetEntry?.note ? ` (${targetEntry.note})` : ''} নিট লাভ/লস: ${signedNetLabel}।`,
        createdAt: nowIso,
        receiptNo: `PL-${Date.now()}`
      });

      const notifRef = doc(collection(db, 'user_notifications'));
      tx.set(notifRef, {
        id: notifRef.id,
        userId: uid,
        memberId: fresh.memberId || member.memberId || '',
        phone: fresh.phone || member.phone || '',
        userPhone: fresh.phone || member.phone || '',
        title: action === 'delete'
          ? `✏️ প্রজেক্ট লাভ-লস হিসাব আপডেট (${signedNetLabel})`
          : isLoss
            ? `📉 প্রজেক্ট লস হিসাব: -৳${entryAmt.toLocaleString('bn-BD')} (${pName})`
            : `📈 প্রজেক্ট লাভ যুক্ত হয়েছে: +৳${entryAmt.toLocaleString('bn-BD')} (${pName})`,
        body: action === 'delete'
          ? `"${pName}" প্রজেক্টের লাভ-লস রেকর্ড সংশোধন করা হয়েছে। আপনার বর্তমান নিট লাভ/লস: ${signedNetLabel}।`
          : `"${pName}" প্রজেক্ট থেকে আপনার একাউন্টে ${isLoss ? `লস (-৳${entryAmt.toLocaleString('bn-BD')})` : `লাভ (+৳${entryAmt.toLocaleString('bn-BD')})`} যুক্ত হয়েছে।${targetEntry?.note ? ` মন্তব্য: ${targetEntry.note}` : ''} আপনার নিট লাভ/লস: ${signedNetLabel}।`,
        message: `প্রজেক্ট লাভ/লস আপডেট (${pName}): ${signedNetLabel}`,
        read: false,
        isPersonal: true,
        isTransactionHistory: true,
        category: 'profit_loss',
        notifyType: isLoss ? 'debit' : 'credit',
        amount: entryAmt,
        createdAt: nowIso
      });
    });

    return {
      success: true,
      entries: finalList,
      netProfitLoss: finalNet,
      message: action === 'delete'
        ? '✅ প্রজেক্ট লাভ/লস এন্ট্রি মুছে ফেলে সদস্যকে নোটিফিকেশন পাঠানো হয়েছে!'
        : '✅ প্রজেক্ট লাভ/লস হিসাব সফলভাবে সংরক্ষণ ও সদস্যকে নোটিফিকেশন পাঠানো হয়েছে!'
    };
  } catch (err: any) {
    console.error('Error in adminSaveMemberProjectProfitLoss:', err);
    return { success: false, message: err?.message || 'প্রজেক্ট লাভ/লস সংরক্ষণ করতে সমস্যা হয়েছে।' };
  }
}


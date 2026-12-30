export interface AutoDonationConfig {
  enabled: boolean;
  frequency: 'monthly' | 'custom_yearly' | 'custom_monthly'; // প্রতি মাসে | বছরে ৩/৪/১২ বার | ১২ মাস কাস্টম পরিমাণ
  amount: number; // ডিফল্ট পরিমাণ (যেমন ১০, ২০, ৩০, ৫০, ১০০ টাকা)
  dayOfMonth: number; // মাসের কোন তারিখে কাটা হবে (১-২৮)
  yearlyTimes?: number; // বছরে কত বার (৩, ৪, অথবা ১২ বার)
  yearlyMonths?: number[]; // কোন কোন মাসে কাটা হবে (১-১২)
  monthAmounts?: Record<string, number>; // ১২ মাসের প্রতিটির জন্য আলাদা কাস্টম পরিমাণ { '1': 10, '2': 20, ... }
  isAnonymous?: boolean; // পরিচয় গোপন রেখে দান
  lastExecutedDate?: string; // YYYY-MM-DD
  nextExecutionDate?: string; // YYYY-MM-DD
  totalAutoDonated?: number; // সর্বমোট অটো দান
  updatedAt?: string;
}

export interface User {
  id?: string;
  uid: string;
  name: string;
  phone: string;
  normalizedPhone?: string;
  memberId: string;
  password?: string; // Account security password (entered on initial / fresh login)
  pin: string; // Stored PIN (e.g., 4-digit number)
  pinSet?: boolean;
  activeSessionToken?: string; // Active device session token (up to 5 simultaneous devices)
  activeSessionDeviceId?: string; // Unique ID of active device
  activeSessionCount?: number; // Number of active devices (max 5)
  primaryDeviceId?: string; // First logged-in (Main/Primary) device ID
  isPrimaryDevice?: boolean; // Whether the current device is the Main (Primary) device
  loginMethodOverride?: 'default' | 'otp' | 'password' | 'both'; // Per-member Admin login policy override
  isPendingPin?: boolean;
  role: 'user' | 'admin' | 'sub_admin' | 'agent';
  subAdminPermissions?: string[]; // Array of permitted section IDs in Admin Panel
  balance: number; // Deposit-able wallet balance (Samity)
  mainBalance?: number; // Primary main balance
  lockedBalance?: number; // Escrow locked balance
  pendingBalance?: number; // Escrow pending balance
  telecomBalance?: number; // BNB Telecom balance
  superShopBalance?: number; // BNB Super Shop balance
  adEarnTotal?: number; // Lifetime net user earnings (80%) from AdMob Rewarded Ads
  adEarnWithdrawnTotal?: number; // Total AdMob income already requested/withdrawn
  adEarnCount?: number; // Total completed AdMob Rewarded Ads watched
  adEarnCompanyCommissionTotal?: number; // Total 20% company commission generated from user's ad watches
  savings: number; // Accumulated savings
  dueLoan: number; // User's outstanding loan
  nid?: string;
  nidNumber?: string;
  userName?: string;
  birthReg?: string;
  fatherName?: string;
  motherName?: string;
  gender?: string;
  occupation?: string;
  profession?: string;
  alternatePhone?: string;
  emergencyPhone?: string;
  memberCategory?: 'owner' | 'shareholder' | 'investor' | 'supporter' | 'regular';
  nominees?: MemberNominee[];
  samityQuarterlyPaidMonths?: string[]; // e.g. ['2026-jan', '2026-apr', '2026-jul', '2026-oct']
  samityQuarterlyPaidAmounts?: Record<string, number>; // e.g. {'2026-jan': 10000, '2026-apr': 50000}
  samityQuarterlyPaidSectors?: Record<string, string>; // e.g. {'2026-jan': 'জমি ক্রয়', '2026-apr': 'স্বর্ণ ব্যবসা'}
  samityExtraInvestments?: SamityExtraInvestEntry[];
  samityPaidMonthAmounts?: Record<string, number>; // Exact Taka deposited per paid month key e.g. {'2026-sep': 1000, '2027-jan': 2000}
  samityProjectProfitLoss?: SamityProjectProfitLossEntry[]; // Admin-recorded project-wise Profit (+) and Loss (-) entries
  samityPaidFines?: SamityFineRecord[];
  samityFrozenFines?: SamityFrozenFineRecord[];
  totalSamityFinePaid?: number;
  samityDueFine?: number;
  samityDueFineReason?: string;
  nomineeName?: string;
  nomineeRelation?: string;
  nomineePhone?: string;
  nomineeNid?: string;
  createdByUid?: string;
  createdByMemberId?: string;
  createdByMemberName?: string;
  autoDonationConfig?: AutoDonationConfig;
  qardAutoDonationConfig?: AutoDonationConfig;
  referrerMemberId?: string;
  dob?: string;
  division?: string;
  district?: string;
  thana?: string;
  postOffice?: string;
  country?: string;
  village?: string;
  profilePic?: string;
  photoURL?: string;
  phoneChangeCount?: number;
  status?: 'active' | 'inactive';
  approved?: boolean; // Whether the user's account is verified and approved by admin
  membershipApproved?: boolean; // Whether member application is approved
  samityStatus?: 'none' | 'pending' | 'approved' | 'rejected';
  samityApproved?: boolean;
  isSamityMember?: boolean;
  samityAppliedAt?: string;
  samityRejectReason?: string;
  createdAt: string;
  updatedAt?: any;
  isPermanent?: boolean; // Lifetime permanent account: never deleted, never lost
  permanentLifetimeAccount?: boolean; // Explicit flag indicating permanent existence
  lifetimeProtected?: boolean; // Protected from deletion or accidental removal
  cardLocked?: boolean; // Virtual Card Lock State
  hasSetProfile?: boolean; // User profile information has been set (locked for editing)
  nidFrontPic?: string;
  nidBackPic?: string;
  nidFrontUrl?: string;
  nidBackUrl?: string;
  kycStatus?: 'none' | 'pending' | 'approved' | 'rejected';
  memberGroup?: 'general' | 'admin' | 'need'; // Qard Group
  dpsBalance?: number; // Accumulated DPS balance
  profitsBalance?: number; // Shared/Accumulated Co-op Net Profits (+ / -)
  email?: string; // Optional email for admin logins
  monthlySavingsTarget?: number; // User's custom or selected monthly savings target (min 500)
  yearlySavingsTargets?: Record<string, number>; // Per-year monthly installment rate e.g. {'2026': 1000, '2027': 2000}
  yearlySavingsLocked?: Record<string, boolean>; // Whether member already locked rate once for that year
  yearlySavingsLockMeta?: Record<string, SamityYearlyLockMeta>; // Audit info for yearly rate lock/override
  biometricsEnabled?: boolean; // Whether real WebAuthn / platform biometric is enabled
  fingerprintType?: 'display' | 'side'; // Preferred fingerprint scanner layout
  biometricCredentialId?: string; // Stored Credential ID for WebAuthn authentication
  biometricCredentials?: Array<{
    id: string;
    rawId?: string;
    deviceLabel: string;
    platform: string;
    createdAt: string;
    lastUsedAt?: string;
  }>;
  twoStepEnabled?: boolean; // Optional 6-digit passcode enforced once on Login and once on Logout
  twoStepPasscodeHash?: string; // Server-side salted hash (never sent to client)
  notificationsEnabled?: boolean; // User notification on/off preference
  notificationsMuted?: boolean; // User notification mute/unmute sound preference
  preferredLanguage?: 'bn' | 'en'; // App display language
  preferredTheme?: 'light' | 'dark'; // App light/dark theme preference
  accountDeleted?: boolean; // Permanent account deletion marker (financial records retained)
  deletedAt?: string; // ISO timestamp when account was permanently deleted
  sessionRevokedAt?: number; // Epoch ms when all sessions were revoked
  isDemo?: boolean; // Whether user is a Guest/Demo preview session
  shares?: number; // Accumulated equity shares (1,000 savings = 1 share)
  lastPaidMonth?: string; // Last month paid for auto-debit (YYYY-MM)
  samityPaidMonths?: string[]; // Array of paid month keys (e.g., ['jan', 'feb', ...]) or numbers
  referredBy?: string; // Member ID or phone who referred this user
  customTelecomPercent?: number; // Personalized telecom recharge commission percentage
  isVirtualSomitiTarget?: boolean;
  phoneNumber?: string;
  currentDeviceId?: string; // Device ID locked to this account
  deviceFingerprint?: string; // Hardware/Platform device fingerprint for App+Web session match
  activeDeviceTokens?: string[]; // Array of active device IDs / fingerprints authorized on this device
  deviceType?: 'app' | 'web' | 'both'; // Device platform type
  requestedDeviceId?: string; // New Device ID requested by the user
  deviceLockBypassed?: boolean; // Whether device lock is bypassed for this user
  deviceChangeRequested?: boolean; // Whether the user requested a device change approval
  isLoggedIn?: boolean; // Active logged in state for real-time zero device force logout
  qardLateCount?: number; // Count of late repayments for Qard Hasana
  isLifetimeBannedFromQard?: boolean; // Lifetime ban status if not repaid within 1 month (30 days)
  qardBannedAt?: string; // Timestamp of permanent Qard Hasana block
  qardBanReason?: string; // Reason for permanent Qard Hasana block
  forceLogoutAt?: string; // Force logout timestamp set by admin to force instant logout
  sessionLoggedInAt?: string; // Session login timestamp on the client side
  ambCardNumber?: string;
  ambAccountNumber?: string;
  ambCardHolderName?: string;
  ambCardExpiry?: string;
  ambCardCvv?: string;
  ambCardStatus?: 'active' | 'inactive';
  ambCardIssuedAt?: string;
  ambCardOtpLocked?: boolean;
  savedAmbCards?: SavedAmbCard[];
  savedBNBCards?: SavedAmbCard[];
  latitude?: number;
  longitude?: number;
  fullAddress?: string;
  lastLocation?: string;
  locationLastUpdated?: string;
  lastLoginTime?: string;
  lastLoginAt?: string;
  lastLoginIP?: string;
  deviceStatus?: 'Online' | 'Offline' | string;
  deviceName?: string;
  deviceModel?: string;
  androidVersion?: string;
  gpsCountry?: string;
  gpsDivision?: string;
  gpsDistrict?: string;
  gpsUpazila?: string;
  gpsVillage?: string;
  loginSecurityInfo?: {
    activeDeviceCount?: number;
    deviceName?: string;
    phoneModel?: string;
    androidVersion?: string;
    osName?: string;
    platform?: string;
    deviceId?: string;
    ipAddress?: string;
    latitude?: number;
    longitude?: number;
    accuracy?: number;
    country?: string;
    division?: string;
    district?: string;
    upazila?: string;
    village?: string;
    nearestArea?: string;
    fullAddress?: string;
    loginAt?: string;
    loginTimeFormatted?: string;
  };
  samitySchemeActive?: boolean;
  samityAutoSavingsActive?: boolean;
  samityDeactivateStatus?: 'pending' | 'approved' | 'rejected' | 'released' | 'self_opted_out' | 'active' | string;
  samityDeactivateReason?: string;
  samityDeactivateRequestedAt?: string;
  samitySwitchStatus?: 'ON' | 'OFF';
  samityApplicationInstallmentAmount?: number; // Held 1st month installment amount for pending Samity applications
  samityFirstInstallmentCredited?: boolean; // Whether 1st month pre-deducted installment was already credited to savings
  samityApplicationMonthKey?: string; // Exact YYYY-mon month key when Samity application installment was paid
  samityApplicationTxId?: string; // Linked pending transaction doc ID for 1st-month application installment
  samityJoinedAt?: string; // ISO timestamp when member joined Samity (prevents charging earlier months)
  samityApprovedAt?: string; // ISO timestamp when Samity membership was approved
  memberIdLocked?: boolean; // Permanent immutability lock on sequential memberId
  serialNumber?: number; // Monotonic sequential integer member serial
  samityRole?: string; // Selected or assigned Samity role/category
  samityRejectionReason?: string; // Rejection reason when Samity application is rejected
  fineEnabled?: boolean; // Whether fine calculation is enabled for this member (admin toggleable, default true)
  samityOptOutReason?: string;
  samityOptInReason?: string;
  samityOptOutDate?: string;
  samitySwitchLastUpdated?: string;
  canDisableAutoSavings?: boolean; // Admin permission to allow member to turn off auto savings
  allowAutoSavingsToggle?: boolean; // Alias for admin permission
  lastDecSettlementYear?: number; // Track December annual savings return year
  dueMonths?: number;
  lastCoopInstantLoanAt?: string; // Timestamp of last instant 50% coop loan
  lastCoopInstantLoanAmount?: number; // Amount of last instant loan
  lastCoopLoanPercentage?: number; // Percentage of savings taken (e.g. 1-25% or 25-50%)
  lastCoopInstantLoanRepaidAt?: string; // Timestamp when instant loan was fully repaid (cooldown starts from this date)
  lastAutoDeductedMonth?: string; // YYYY-MM string to track monthly auto-deduction
  instantLoanDurationMonths?: number; // Chosen duration (1, 2, or 3 months)
  instantLoanOriginalAmount?: number; // Original instant loan principle
  instantLoanTakenAt?: string; // ISO timestamp when instant loan was disbursed
  loanDuration?: number; // Qard loan duration (1 or 3 months)
  loanTakenAt?: string; // Qard loan taken timestamp
  lastQardDueReminderCycle?: string; // Qard reminder cycle tracker
  lastQardFineDate?: string; // Qard fine date tracker
  totalQardFine?: number; // Accumulated Qard late fine
  isAppLocked?: boolean; // 2nd Step custom Secret App Lock active status
  appLockCode?: string; // Custom 6-12 character/digit secret lock code
  appLockUpdatedAt?: string; // Timestamp of last app lock update
  appLockResetRequested?: boolean; // Whether user requested admin to unlock/reset app lock
  appLockResetRequestedAt?: string; // Timestamp of app lock reset request
  appLockResetStatus?: 'pending' | 'approved' | 'rejected'; // Admin approval status for app lock reset
  appLockResetReason?: string; // Optional message or note for unlock request
  agreedNoticeIds?: string[]; // Array of mandatory notice IDs the user consented to
  noticeResponses?: Record<string, { agreed: boolean; respondedAt: string; feedbackText?: string }>;
  activeCardOtp?: string;
  activeCardOtpAmount?: number;
  activeCardOtpRequester?: string;
  activeCardOtpTime?: string;
  group?: string;
  isDemoUser?: boolean;
  cashback?: number;
  isAdminBanned?: boolean;
  adminBannedAt?: string;
  adminBannedBy?: string;
  adminBanReason?: string;
  previousAdminRole?: string;
  forceAdminLogoutAt?: string;
  isAdminOnline?: boolean;
  lastAdminLoginAt?: string;
  lastAdminHeartbeatAt?: string;
  adminLoginCount?: number;
  lastAdminSessionId?: string;
}

export interface AdminSessionRecord {
  id: string;
  sessionId: string;
  uid: string;
  name: string;
  phone: string;
  memberId?: string;
  role: 'super_admin' | 'admin' | 'sub_admin' | string;
  status: 'online' | 'offline' | 'kicked' | 'banned_kicked';
  deviceInfo?: string;
  platform?: string;
  loginAt: string;
  lastHeartbeatAt: string;
  loggedOutAt?: string;
  kickedAt?: string;
  kickedBy?: string;
}

export interface BankAccount {
  id: string;
  name: string;
  acronym: string;
  branch?: string;
  routingNum?: string;
  holder: string;
  accNum: string;
  visaNum?: string;
  active: boolean;
  bgClass?: string;
  textClass?: string;
  logoBgClass?: string;
  isInternational?: boolean;
  isMobileBank?: boolean;
  sendMoneyActive?: boolean;
  qrCodeUrl?: string;
  iban?: string;
  swiftCode?: string;
  currency?: string;
  country?: string;
  customRate?: number;
  exchangeRate?: number;
  transferFee?: number;
}

export interface MandatoryNoticeSlide {
  id: string;
  badge?: string; // e.g. "নতুন নিয়ম"
  iconType?: 'rules' | 'security' | 'limits' | 'handshake' | 'announcement' | 'custom';
  customImageUrl?: string;
  title: string;
  description?: string;
  bulletPoints?: string[];
  footerNote?: string;
}

export interface MandatoryNoticeConsent {
  id: string; // unique notice ID e.g. "notice_rule_2026_v1"
  active: boolean;
  type: 'rules_consent' | 'poll_feedback' | 'announcement';
  categoryBadge: string; // e.g. "নতুন নিয়ম" বা "সদস্য মতামত"
  title: string; // e.g. "নতুন নিয়মে আপনার অনুমতি প্রয়োজন"
  introText: string; // e.g. "আমাদের সেবার মান উন্নয়ন এবং সদস্যদের নিরাপত্তা নিশ্চিত করতে কিছু নতুন নিয়ম ও আপডেট আনা হয়েছে। অনুমতি দেওয়ার আগে অনুগ্রহ করে সম্পূর্ণ পড়ুন।"
  startButtonText?: string; // e.g. "চলুন দেখি"
  startCaption?: string; // e.g. "আপনি না বলা পর্যন্ত এটি বারবার আসবে"
  slides: MandatoryNoticeSlide[];
  finalQuestion: string; // e.g. "আপনি কি উপরোক্ত নতুন নিয়ম ও শর্তাবলী মেনে নিতে সম্মত?"
  agreeButtonText: string; // e.g. "হ্যাঁ, আমি সম্মত"
  disagreeButtonText?: string; // e.g. "না, আমি সম্মত নই"
  allowFeedbackComment?: boolean; // if true, allows member to type optional feedback message
  feedbackPlaceholder?: string;
  successTitle?: string; // e.g. "ধন্যবাদ!"
  successMessage?: string; // e.g. "আপনি নতুন নিয়মে সম্মতি দিয়েছেন। এখন থেকে আপনি আমাদের সকল সেবা উপভোগ করতে পারবেন।"
  disagreeTitle?: string; // e.g. "আপনি সম্মত হননি"
  disagreeMessage?: string; // e.g. "আপনি নতুন নিয়মে সম্মতি না দেওয়ায় কিছু সেবা সীমিত থাকতে পারে। আপনি চাইলে পরে প্রোফাইল থেকে নিয়মগুলো পড়ে সম্মতি দিতে পারবেন।"
  createdAt?: string;
  updatedAt?: string;
  version?: number;
}

export interface MandatoryNoticeMemberResponse {
  id?: string;
  docId?: string;
  noticeId: string;
  userId: string;
  userName: string;
  memberId: string;
  phone?: string;
  agreed: boolean;
  feedbackText?: string;
  respondedAt: string;
}

export interface DeviceReleaseRequest {
  id?: string;
  docId?: string;
  userId: string;
  userName: string;
  userPhone: string;
  memberId: string;
  reason: string;
  details?: string;
  requestedDeviceId?: string;
  lockedDeviceId?: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
  adminNote?: string;
}

export interface ExchangeOrder {
  id: string;
  creatorId: string;
  creatorName: string;
  creatorPhone: string;
  acceptorId?: string;
  acceptorName?: string;
  acceptorPhone?: string;
  status: 'pending' | 'accepted' | 'waiting_payment' | 'payment_sent' | 'payment_received' | 'second_payment_pending' | 'completed' | 'cancelled' | 'expired' | 'disputed';
  giveMethod: string;
  takeMethod: string;
  amount: number;
  rate: number;
  charge: number;
  createdAt: string;
  timerStartedAt?: string;
}

export interface Transaction {
  id: string;
  userId: string;
  userName: string;
  memberId: string;
  type: 'deposit' | 'add_money' | 'remittance' | 'loan_repayment' | 'loan_disbursment' | 'coop_loan_apply' | 'interest' | 'telecom_recharge' | 'telecom_add_balance' | 'shop_purchase' | 'utility' | 'fee_payment' | 'balance_transfer' | 'received_transfer' | 'withdraw' | 'transfer' | 'qard_donation' | 'qard_loan_request' | 'qard_loan_disbursment' | 'qard_loan_repayment' | 'money_exchange' | 'qard_withdrawal' | 'coop_savings_deposit' | 'samity_deposit' | 'ad_reward' | string;
  typeLabel: string; // Bengali label of type
  amount: number;
  status: 'pending' | 'success' | 'failed' | 'approved' | 'rejected' | 'completed' | 'on_hold' | 'cancelled' | string;
  description: string;
  createdAt: string;
  operator?: string;
  recipientNumber?: string;
  senderName?: string;
  providerName?: string;
  billCategory?: string;
  meterNumber?: string;
  date?: string;
  time?: string;
  adminNote?: string;
  userPhoto?: string;
  photoURL?: string;
  paymentMethod?: string;  // bKash, Nagad, Rocket, CellFin, DBBL Bank
  senderInfo?: string;     // Sender number or sender account name
  transactionId?: string;  // Transaction TXN ID
  screenshot?: string;     // Base64-encoded image proof of payment
  paymentDate?: string;    // Placed payment date (YYYY-MM-DD)
  receiptNo?: string;      // Auto generated receipt number, e.g. REC-1718290333
  receiverUid?: string;    // Receiver's UID for pending transfers
  receiverId?: string;     // Receiver's Member ID for pending transfers
  receiverName?: string;   // Receiver's display name
  transferSector?: 'telecom' | 'shop' | 'samity'; // Transfer sector choice
  docId?: string;          // Real Firestore document ID for updates/deletes
  loanDuration?: number;   // Duration of loan in months
  whatsappNumber?: string; // WhatsApp number for loan request
  monthlyRepayAmount?: number; // Repayment amount they wish to pay per month
  adminNotice?: string;    // Custom notice from admin (e.g. pending/reject reason)
  userComment?: string;    // User comment or feedback
  category?: string;       // Category marker (e.g. coop_instant_auto_loan)
  senderBankName?: string;
  rechargeCommission?: number; // Calculated commission during transaction submission
  rechargeCashback?: number; // Calculated cashback for specific amount rules
  balanceAfter?: number;   // Balance after transaction execution
  postBalance?: number;    // Balance snapshot alias
  balanceBefore?: number;  // Balance before transaction execution
  userPhone?: string;
  senderPhone?: string;
  senderNumber?: string;
  userMemberId?: string;
  receiptImage?: string;
  phone?: string;
  accountNumber?: string;
  phoneNumber?: string;
  trxId?: string;
  rejectReason?: string;
  processedAt?: string;
  approvedAt?: string;
  totalDeducted?: number;
  charge?: number;
  fee?: number;
  adminProfit?: number;
  companyProfit?: number;
  profitAmount?: number;
  profitNote?: string;
  foreignAmount?: number;
  foreignCurrency?: string;
  exchangeRate?: number;
  bdtAmount?: number;
  remittanceIncentiveRate?: number;
  txDeviceModel?: string;
  txDeviceName?: string;
  txLocation?: string;
  txArea?: string;
  txDistrict?: string;
  txLatitude?: number;
  txLongitude?: number;
  txDeviceId?: string;
  txIsPrimaryDevice?: boolean;
  txCapturedAt?: string;
  remittanceIncentiveAmount?: number;
  remittanceFee?: number;
  remittanceTransferFee?: number;
  totalRemittancePayout?: number;
  beneficiaryBankName?: string;
  beneficiaryAccountNo?: string;
  beneficiaryName?: string;
  beneficiaryBranch?: string;
  beneficiaryDistrict?: string;
  beneficiaryPhone?: string;
  beneficiaryRelation?: string;
  approvedCashback?: number;
  extraCommission?: number;
  title?: string;
  receiverPhone?: string;
  donationPurpose?: string;
  district?: string;
  thana?: string;
  categoryLabel?: string;
  reason?: string;
  payoutMethod?: string;
  payoutAccount?: string;
  usdAmount?: number;
  usdToBdtRate?: number;
  mfsMethod?: string;
  mfsNumber?: string;
}

export interface Notice {
  id: string;
  title: string;
  content: string;
  section?: 'general' | 'telecom' | 'safe_deal' | 'samity' | 'bank' | 'shop';
  createdAt: string;
}

export interface AdminBroadcastLog {
  id: string;
  docId?: string;
  actionType: 'bonus' | 'fine' | 'notice';
  targetType: 'all' | 'samity' | 'general' | 'agent' | 'single' | 'multi';
  targetUserName: string;
  targetUserPhone?: string;
  targetUserId?: string;
  amount: number;
  title: string;
  message: string;
  sentBy?: string;
  status?: string;
  createdAt: string;
}

export interface Offer {
  id: string;
  docId?: string;
  title: string;
  operator: string; // GP, Robi, Airtel, Banglalink, Teletalk, Skitto, Brilliant, Alaap
  category: 'internet' | 'minute' | 'bundle';
  validity: string;
  price: number;
  regularPrice?: number;
  commission?: number; // Commission amount in ৳
  isHot: boolean;
  isActive?: boolean;
  note?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface BapReport {
  id: string;
  accusedName: string;
  accusedPhone: string;
  accusedPhoto?: string;
  type: 'fraud' | 'late_payment' | 'warning' | 'suspicious';
  details: string;
  proofScreenshot?: string;
  createdAt: string;
  reporterName: string;
  reporterId: string;
  groupName: string;
  status?: 'pending' | 'solved';
  editHistory?: { editedAt: string; previousDetails: string; editedBy: string }[];
  auditLogs?: string[];
}

export interface BapGroup {
  id: string;
  name: string;
  link: string;
  category: string;
  adminsInfo: string;
  memberCount: number;
  foundedDate: string;
  status: 'pending' | 'verified' | 'rejected';
  verificationId?: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
}

export interface BapAdminRequest {
  id: string;
  userId: string;
  userName: string;
  userPhone: string;
  groupName: string;
  details: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
}

export interface ReceiptTypeConfig {
  themeColor?: 'emerald' | 'purple' | 'indigo' | 'amber' | 'rose' | 'slate';
  headerTitle?: string;
  badgeText?: string;
  noticeText?: string;
}

export interface ReceiptConfig {
  headerTitle?: string;
  companyName?: string;
  organizationDetails?: string;
  officialTagText?: string;
  adminSignatureName?: string;
  adminSignatureTitle?: string;
  footerVerificationText?: string;
  footerComputerGeneratedText?: string;
  typeConfigs?: {
    add_money?: ReceiptTypeConfig;
    send_money?: ReceiptTypeConfig;
    withdraw?: ReceiptTypeConfig;
    telecom_recharge?: ReceiptTypeConfig;
    shop_purchase?: ReceiptTypeConfig;
    deposit?: ReceiptTypeConfig;
    qard_loan?: ReceiptTypeConfig;
    [key: string]: ReceiptTypeConfig | undefined;
  };
}

export interface CompanyFundAccount {
  id: string;
  accountName: string; // e.g. "আমার একাউন্ট (আব্দুল্লাহ)", "বউয়ের একাউন্ট", "ভাইয়ের একাউন্ট", "ইসলামী ব্যাংক"
  accountType?: string; // e.g. "ব্যক্তিগত", "ব্যাংক", "বিকাশ", "নগদ", "রকেট", "ক্যাশ হাতে"
  accountDetails?: string; // e.g. "AC: 1234567890", "মোবাইল: 01700000000"
  amount: number;
  note?: string;
  updatedAt?: string;
}

export interface MasterFundAccount {
  id: string;
  accountName: string; // e.g. "উত্তরা ৩ কাঠা জমি বায়না", "ইসলামী ব্যাংক সঞ্চয়ী হিসাব", "২০ ভরি স্বর্ণ ক্রয়", "ব্যবসা ইনভেস্টমেন্ট"
  category: 'land' | 'gold' | 'bank' | 'business' | 'cash' | 'receivable' | 'mfs' | 'other';
  holderName?: string; // কার কাছে আছে / কার নামে / দায়িত্বপ্রাপ্ত ব্যক্তির নাম
  holderPhone?: string; // মোবাইল নম্বর
  accountNumber?: string; // দলিল নম্বর / ব্যাংক একাউন্ট / রসিদ নং
  location?: string; // অবস্থান / ঠিকানা
  amount: number; // টাকার পরিমাণ
  note?: string; // অতিরিক্ত বিবরণ / নোট
  updatedAt?: string;
}

export interface QardRuleItem {
  id: string;
  icon: string;
  title: string;
  description: string;
  isWarning?: boolean;
}

export interface QardVerificationNotice {
  title: string;
  body: string;
  warningNote?: string;
}

export interface QardEligibilityConfig {
  requiredActiveDays: number;
  requiredAmbTxVolume?: number;
  requiredBNBTxVolume?: number;
  trackerTitle?: string;
  trackerSubtitle?: string;
}

export interface QardCoopInstantLoanConfig {
  enabled: boolean;
  percentage: number;
  maxDurationMonths: number;
  cooldownDays: number;
  title?: string;
  description?: string;
  takeStartDay?: number; // Start day of month for loan taking (default 1)
  takeEndDay?: number;   // End day of month for loan taking (default 31 - any day)
  autoDeductStartDay?: number; // Start day of month for auto deduction (default 1)
  autoDeductEndDay?: number;   // End day of month for auto deduction (default 31 - 30 days cycle)
  month1Ratio?: number; // 1st installment % for 3 months (default 33.34)
  month2Ratio?: number; // 2nd installment % for 3 months (default 33.33)
  month3Ratio?: number; // 3rd installment % for 3 months (default 33.33)
}

export interface QardGoldLoanConfig {
  enabled?: boolean;
  protectionMonths?: number; // default 3 (admin can increase or decrease!)
  protectionDays?: number; // default 90 (admin can increase or decrease!)
  equalMarketPrice?: boolean; // true = 100% equal market price (no extra +500)
  extraBenefit?: number; // 0
  noticeTitle?: string;
  noticeSubtitle?: string;
  rates?: {
    k24?: number;
    k22?: number;
    k21?: number;
    k18?: number;
    traditional?: number;
  };
  guidelines?: Array<{
    id: string;
    icon: string;
    title: string;
    description: string;
  }>;
}

export interface QardConfig {
  baseFund?: number;
  rulesTitle?: string;
  rulesSubtitle?: string;
  rulesList?: QardRuleItem[];
  verificationNotice?: QardVerificationNotice;
  eligibilityConfig?: QardEligibilityConfig;
  minLoanAmount?: number;
  maxLoanAmount?: number;
  maxDurationMonths?: number;
  coopInstantLoanConfig?: QardCoopInstantLoanConfig;
  goldLoanConfig?: QardGoldLoanConfig;
}

export interface SamityFineTier {
  id: string;
  fromDay: number;
  toDay: number;
  rangeLabel: string;
  fineText: string;
  fineAmount: number;
  bgClass?: string;
  isDaily?: boolean;
}

export interface MonthFineExemptionConfig {
  isExempted: boolean;
  exemptUntilDay?: number; // e.g. 15, 20, 31 (full month)
  note?: string;
}

export interface SamityPolicyConfig {
  policyTitle?: string;
  policySubTitle?: string;
  schemeStatusNote?: string;
  fixedAmountTitle?: string;
  fixedAmountNote?: string;
  penaltyTitle?: string;
  penaltyTiers?: SamityFineTier[];
  customRules?: string[];
  pausePenaltyUntil15th?: boolean;
  penaltyExemptionUntilDay?: number;
  penaltyExemptionNote?: string;
  defaultGracePeriodDays?: number; // default 9 (1-9th free)
  exemptedMonths?: Record<string, boolean>; // e.g. { "2026-08": true, "2026-09": true }
  exemptedMonthsConfig?: Record<string, MonthFineExemptionConfig>;
}

export type SamityInvestmentCategory = 'gold' | 'land' | 'agro' | 'business' | 'other';
export type SamityInvestmentStatus = 'active' | 'sold' | 'new';

export interface SamityInvestmentComment {
  id: string;
  userId: string;
  userName: string;
  userPhone?: string;
  comment: string;
  createdAt: string;
  editedAt?: string;
}

export interface SamityInvestment {
  id: string;
  title: string;
  category: SamityInvestmentCategory;
  categoryLabel?: string;
  status: SamityInvestmentStatus; // active = চলমান, sold = সফল বিক্রয় ও লাভ, new = নতুন শুরু
  description: string; // ফেসবুক পোস্টের মতো ক্যাপশন ও বিস্তারিত বর্ণনা
  imageUrl?: string;
  imageUrls?: string[];
  buyAmount: number; // ক্রয় মূল্য / ইনভেস্টের টাকা
  sellAmount?: number; // বিক্রয় মূল্য / বর্তমান বাজারদর
  profitAmount?: number; // অর্জিত মুনাফা / লাভ
  roiPercentage?: number; // লভ্যাংশ শতকরা হার (%)
  location?: string; // প্রজেক্ট লোকেশন / স্থান
  investmentDate?: string; // ইনভেস্টের তারিখ
  saleDate?: string; // বিক্রয়ের তারিখ
  durationText?: string; // মেয়াদকাল (যেমন: ৬ মাস, ১ বছর)
  likesCount?: number;
  likedBy?: string[]; // user UIDs
  likedUsers?: { uid: string; name: string; memberId?: string; photoURL?: string; reactedAt?: string }[];
  dislikesCount?: number;
  dislikedBy?: string[]; // user UIDs
  dislikedUsers?: { uid: string; name: string; memberId?: string; photoURL?: string; reactedAt?: string }[];
  viewsCount?: number;
  comments?: SamityInvestmentComment[];
  authorName?: string; // ডিফল্ট: "BNB ইনভেস্টমেন্ট বোর্ড / ম্যানেজমেন্ট"
  authorRole?: string; // ডিফল্ট: "সেন্ট্রাল ম্যানেজমেন্ট"
  authorAvatar?: string;
  isPinned?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface AppConfig {
  customGridIcons?: Record<string, string>;
  adminPin?: string; // Master admin PIN override
  allowProfileSelfEdit?: boolean; // Whether members are allowed to edit/update their own profile info
  emailMigrationPopupEnabled?: boolean; // Admin ON/OFF switch for old account recovery / email migration pop-up
  memberLoginPolicy?: 'otp' | 'password' | 'both'; // Global login method control managed by Admin
  phoneChangeConfig?: {
    enabled?: boolean;
    freeDaysAfterRegistration?: number;
    freeAttempts?: number;
    feeIncrement?: number;
    maxFee?: number;
  };
  telecomReportResetAt?: string;
  manualApprovalEnabled?: boolean;
  autoApproveSomiti?: boolean;
  autoApproveSamity?: boolean;
  autoApproveDeviceLocks?: boolean;
  autoApprovePhoneChange?: boolean;
  autoApproveAgentRequests?: boolean;
  autoApproveSamityTxs?: boolean;
  allowManualAgentLocation?: boolean;
  historyRetentionDays?: number; // Configurable History Retention Period (e.g. 30, 90, 180, 365)
  sectionNotices?: Record<string, string>;
  receiptConfig?: ReceiptConfig;
  appName: string;
  personalMfsNumber: string;
  personalBankCard: string;
  supportPhone: string;
  supportEmail?: string;
  telecomHelplinePhone?: string;
  telecomHelplineFacebook?: string;
  telecomHelplineNotice?: string;
  telecomEnabled?: boolean;
  telecomRules?: string;
  telecomMinRecharge?: number;
  telecomMaxRecharge?: number;
  samityTerms: string;
  autoFineEnabled?: boolean; // Global automatic fine system ON/OFF switch
  lateFineEnabled?: boolean; // Global fine system switch alias
  fineStartDay?: number;
  fineDeadlineDay?: number;
  lateFineAmount?: number;
  lateFineType?: 'fixed' | 'per_day';
  lateFineNoticeText?: string;
  samityPolicyConfig?: SamityPolicyConfig;
  tickerText: string;
  noticeText?: string;
  initialCompanyFund?: number;
  samityTicker?: string;
  qardTicker?: string;
  qardConfig?: QardConfig;
  qardBaseFund?: number;
  generalCharityTotal?: number;
  generalCharityDisbursed?: number;
  telecomTicker?: string;
  safiTicker?: string;
  escrowTicker?: string;
  rationTicker?: string;
  agentTicker?: string;
  courierTicker?: string;
  gatewayTicker?: string;
  autoRechargeTicker?: string;
  salaryTicker?: string;
  billPayTicker?: string;
  corporateTicker?: string;
  bankingTicker?: string;
  zinipayApiKey?: string;
  zinipayBrandUrl?: string;
  exchangeRatePerThousand: number;
  exchangeRateSaudi?: number;
  // NEW FIELDS
  addMoneyBankCashbackPerThousand?: number;
  sendMoneyMobileBankFlatCharge?: number;
  sendMoneyMobileBankServiceChargePerThousand?: number;
  sendMoneyBankFlatCharge?: number;
  sendMoneyBankServiceChargePerThousand?: number;
  internationalExchangeRate?: number;
  remittanceFee?: number; // Remittance transfer fee / charge (e.g. 10 BDT or 15 BDT)
  companyReserveFund?: number; // Company Gross Starting Reserve Capital
  companyFundAccounts?: CompanyFundAccount[]; // Detailed account breakdown (e.g. spouse, brother, personal, bank)
  masterFundAccounts?: MasterFundAccount[]; // Master Fund detailed account breakdown
  samityFundAccounts?: any[]; // Samity Fund asset custody & holding ledger (land, gold, bank, bkash/nagad, cash, business)
  samityCapitalOverrides?: Record<string, number | null>; // Samity 8-card manual tune overrides
  manualFundAdjustments?: Record<string, number>; // Manual overrides/adjustments for company fund balance modules
  sectionAuditOverrides?: Record<string, {
    revenue?: number | null;
    profit?: number | null;
    loss?: number | null;
    expense?: number | null;
  }>; // Per-section manual balance tune/overrides across the 12 admin sections
  // END NEW FIELDS
  logoUrl?: string;
  appLogoUrl?: string;
  serviceStatus?: Record<string, boolean>;
  dashboardBanners?: { id: number; tag: string; title: string; description: string; bgGradient: string; image: string; }[];
  bottomBanners?: { id: number; tag: string; title: string; description: string; bgGradient: string; image: string; }[];
  qardBanners?: { id: number; tag: string; title: string; description: string; bgGradient: string; image: string; }[];
  samityBanners?: { id: number; tag: string; title: string; description: string; bgGradient: string; image: string; }[];
  telecomBanners?: { id: number; tag: string; title: string; description: string; bgGradient: string; image: string; }[];
  moneyExchangeBanners?: { id: number; tag: string; title: string; description: string; bgGradient: string; image: string; }[];
  rationBanners?: { id: number; tag: string; title: string; description: string; bgGradient: string; image: string; }[];
  safiBanners?: { id: number; tag: string; title: string; description: string; bgGradient: string; image: string; }[];
  agentBanners?: { id: number; tag: string; title: string; description: string; bgGradient: string; image: string; }[];
  courierBanners?: { id: number; tag: string; title: string; description: string; bgGradient: string; image: string; }[];
  rationMaxSelectLimit?: number;
  rationTitleText?: string;
  rationTotalItemsText?: string;
  escrowCoverUrl?: string;
  safeDealsBanners?: { id: number; tag?: string; title?: string; description?: string; bgGradient?: string; image: string; }[];
  safeDealsConfig?: {
    enabled?: boolean;
    feeMode: 'free' | 'percent' | 'fixed' | 'both';
    feePercent: number;
    feeFixed: number;
    feeBearer: 'buyer' | 'seller';
    minAmount: number;
    maxAmount: number;
    supportWhatsapp?: string;
    allowBuyerSend?: boolean;
    allowSellerCancel?: boolean;
    allowBuyerDispute?: boolean;
    rulesSummary?: string;
  };
  mobileRechargePercent?: number;
  alaapRechargePercent?: number;
  brilliantRechargePercent?: number;
  rechargeCashbackRules?: { id?: string; amount: number; cashback: number; operator?: string }[];
  telecomDefaultSlabs?: { amount: number; cashback: number }[];
  telecomOperatorCashbacks?: Record<string, { slab1: number; slab2: number; slab3: number; slab4: number }>;
  mfsBkashNumber?: string;
  mfsBkashActive?: boolean;
  mfsNagadNumber?: string;
  mfsNagadActive?: boolean;
  mfsRocketNumber?: string;
  mfsRocketActive?: boolean;
  mfsUpayNumber?: string;
  mfsUpayActive?: boolean;
  paymentBanks?: {
    id: string;
    name: string;
    acronym: string;
    branch: string;
    routingNum: string;
    holder: string;
    accNum: string;
    visaNum?: string;
    active: boolean;
    bgClass?: string;
    textClass?: string;
    logoBgClass?: string;
    isInternational?: boolean;
    isMobileBank?: boolean;
    sendMoneyActive?: boolean;
    qrCodeUrl?: string;
    iban?: string;
    swiftCode?: string;
    currency?: string;
    country?: string;
    customRate?: number;
    exchangeRate?: number;
    transferFee?: number;
  }[];
  paymentBanksCustomized?: boolean;
  ambToAmbFreeActive?: boolean;
  ambToAmbMinLimit?: number;
  ambToAmbMaxLimit?: number;
  ambToBNBFreeActive?: boolean;
  ambToBNBMinLimit?: number;
  ambToBNBMaxLimit?: number;
  billPayActive?: boolean;
  billPayFeePercent?: number;
  salaryPayActive?: boolean;
  salaryPayFee?: number;
  remittanceRates?: Record<string, number>;
  remittanceTransferFee?: number;
  remittanceCountryFees?: Record<string, number>;
  shopCategories?: { id: string; label: string; }[];
  telecomCategories?: { id: string; label: string; }[];
  telecomServicesConfig?: Record<string, {
    title: string;
    icon?: string;
    subtitle?: string;
    isActive?: boolean;
    cashbackPercent?: number;
  }>;
  moneyExchangeRatesConfig?: {
    enabled?: boolean;
    noticeText?: string;
    flatFee?: number;
    rates?: {
      countryCode: string;
      countryName: string;
      currencyCode: string;
      flagEmoji?: string;
      bdtRate: number;
      minAmount?: number;
      maxAmount?: number;
      cashback?: number;
    }[];
  };
  coopLoanInterestRate?: number;
  remittanceFeePercent?: number;
  globalTexts?: Record<string, string>;
  tickerTextEn?: string; // English translation ticker
  maintenanceMode?: boolean;
  maintenanceTitle?: string;
  maintenanceDescription?: string;
  maintenanceEstimatedTime?: string;
  maintenanceAnimationUrl?: string;
  maintenanceLogoUrl?: string;
  maintenanceBgUrl?: string;
  forceUpdateActive?: boolean;
  minAppVersion?: string;
  latestAppVersion?: string;
  downloadLink?: string;
  updateTitle?: string;
  updateDescription?: string;
  safiProductOverrides?: Record<string, { 
    price: number; 
    stock: string; 
    name?: string; 
    desc?: string; 
    brand?: string; 
    image?: string; 
    emoji?: string; 
  }>;
  sliders?: string[];
  oneSignalAppId?: string;
  oneSignalRestApiKey?: string;
  sectionIcons?: Record<string, string>;
  ambToAmbIconUrl?: string;
  ambToBNBIconUrl?: string;
  softwareIntegrations?: Record<string, {
    sectionKey: string;
    softwareName: string;
    apiEndpoint: string;
    authToken?: string;
    webhookUrl?: string;
    requestMethod?: string;
    contentType?: string;
    customHeaders?: Record<string, string>;
    mappedFields?: Record<string, string>;
    isActive: boolean;
    lastUpdated?: string;
  }>;
  corporateGuide?: {
    rules: string;
    futurePlans: string;
    mission: string;
    feedback: string;
  };
  bannerHeightType?: 'thin' | 'medium' | 'thick' | 'custom' | '16:9' | '21:9' | '32:9';
  bannerHeightValue?: number; // Custom height in pixels (e.g. 100 to 400)
  bottomNavHeightType?: 'thin' | 'medium' | 'thick';
  bottomNavTabs?: string[]; // list of active tab keys (e.g. ['home', 'deposit', 'add_money', 'history', 'profile'])
  gridColsCount?: number; // 2, 3, 4, 5 columns
  gridIconSize?: 'small' | 'medium' | 'large' | 'custom';
  gridIconSizeValue?: number; // Icon size diameter in pixels
  mandatoryNotice?: MandatoryNoticeConsent;
  mandatoryNoticeResponses?: Record<string, {
    noticeId?: string;
    userId: string;
    userName: string;
    memberId: string;
    phone?: string;
    agreed: boolean;
    feedbackText?: string;
    respondedAt: string;
  }>;
  rationCardConfigs?: Record<string, { 
    label: string; 
    price: number; 
    colorHex: string;
    bgClass?: string;
    textPrimaryClass?: string;
    textSecondaryClass?: string;
    badgeText?: string;
    description?: string;
  }>;
  admobConfig?: {
    enabled?: boolean;
    grossRewardPerAd?: number;
    companyCommissionRate?: number;
    interstitialDailyCap?: number;
    usdToBdtRate?: number;
    minWithdrawUsd?: number;
  };
}

export interface Product {
  id: string;
  name: string;
  price: number;
  category: string;
  icon: string;
  description: string;
  rating: number;
  minOrder: string;
  supplier: string;
  flag: string;
  shipTime: string;
  createdAt?: string;
  imageUrl?: string;
  oldPrice?: number;
  latitude?: number;
  longitude?: number;
  shopAddress?: string;
}

export interface UserNotification {
  id: string;
  docId?: string;
  userId: string;
  memberId: string;
  title: string;
  body: string;
  read: boolean;
  createdAt: string;
  isPersonal?: boolean;
  isAdminBroadcast?: boolean;
  isTransactionHistory?: boolean;
  category?: string;
  notifyType?: 'info' | 'credit' | 'debit';
  amount?: number;
  type?: 'bonus' | 'fine' | 'notice' | 'general';
  message?: string;
}

export interface PaymentMethod {
  id: string;
  methodName: string; // e.g., 'bKash', 'Nagad', 'DBBL'
  accountName: string;
  accountNumber: string;
  type: 'mfs' | 'bank'; // Mobile Financial Service or Bank
  active: boolean;
}

export interface SamityExtraInvestEntry {
  id: string;
  quarterKey: string; // e.g. '2026-jan', '2026-apr', '2026-jul', '2026-oct'
  year: number;
  quarterId: string; // 'jan' | 'apr' | 'jul' | 'oct' (internal 4-slot keys)
  quarterLabel: string; // Slot label or Admin customMonth
  customMonth?: string; // Admin-set custom month label (blank = no month shown)
  amount: number; // Paid amount (0 when status === 'unpaid')
  assignedAmount?: number; // Optional fixed deposit amount set by Admin for member
  sector: string; // কোন খাতে ইনভেস্ট করেছে (Admin-written)
  details?: string; // Admin-written detailed description (জমি, স্বর্ণ, ব্যবসা ইত্যাদি)
  date: string; // YYYY-MM-DD
  status?: 'paid' | 'unpaid'; // 'unpaid' = Admin configured details/due for member to pay; 'paid' = deposited
  addedBy?: 'member' | 'admin';
  note?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface SamityFineRecord {
  id: string;
  monthKey: string; // e.g. '2026-nov'
  monthLabel: string; // e.g. 'নভেম্বর ২০২৬'
  amount: number;
  daysLate: number;
  paidAt: string;
  method: 'wallet' | 'cash' | 'auto_installment' | 'waived';
  note?: string;
}

export interface SamityFrozenFineRecord {
  id: string;
  monthKey: string; // e.g. '2026-nov'
  monthLabel: string; // e.g. 'নভেম্বর ২০২৬'
  installmentAmount: number;
  daysLate: number; // Locked days late when installment was cleared
  dailyRate: number; // Daily fine rate applied (৳1 per ৳1,000)
  amount: number; // Frozen fine amount — stops increasing once installment is paid
  frozenAt: string; // ISO timestamp when installment was paid
  status: 'due' | 'paid' | 'waived';
  note?: string;
}

export interface SamityYearlyLockMeta {
  amount: number;
  lockedAt: string;
  lockedBy: 'member' | 'admin';
  adminName?: string;
  note?: string;
}

export interface SamityProjectProfitLossEntry {
  id: string;
  projectName: string;
  type: 'profit' | 'loss';
  amount: number; // Positive number; 'type' determines + or -
  year?: number;
  date?: string;
  note?: string;
  createdAt: string;
  updatedAt?: string;
  createdBy?: string;
}

export interface MemberNominee {
  id?: string;
  name: string;
  relation?: string;
  phone?: string;
  nid?: string;
  percent?: number;
}

export interface SavedAmbCard {
  id: string;
  name: string; // e.g. "ভাইয়ের কার্ড"
  cardNumber: string;
  expiry: string; // MM/YY
  cvv: string;
}
export type SavedBNBCard = SavedAmbCard;

export const SAMITY_QUARTERLY_MONTHS = [
  { id: 'jan', quarter: '১ম বার', enQuarter: '1st', name: '১ম ইনভেস্ট', enName: '1st Invest', monthNum: 1, short: '1st', bengaliQuarter: '১ম ইনভেস্ট' },
  { id: 'apr', quarter: '২য় বার', enQuarter: '2nd', name: '২য় ইনভেস্ট', enName: '2nd Invest', monthNum: 4, short: '2nd', bengaliQuarter: '২য় ইনভেস্ট' },
  { id: 'jul', quarter: '৩য় বার', enQuarter: '3rd', name: '৩য় ইনভেস্ট', enName: '3rd Invest', monthNum: 7, short: '3rd', bengaliQuarter: '৩য় ইনভেস্ট' },
  { id: 'oct', quarter: '৪র্থ বার', enQuarter: '4th', name: '৪র্থ ইনভেস্ট', enName: '4th Invest', monthNum: 10, short: '4th', bengaliQuarter: '৪র্থ ইনভেস্ট' },
];

export const SAMITY_MONTHS = [
  { id: 'jan', monthNum: 1, name: 'জানুয়ারি', short: 'Jan' },
  { id: 'feb', monthNum: 2, name: 'ফেব্রুয়ারি', short: 'Feb' },
  { id: 'mar', monthNum: 3, name: 'মার্চ', short: 'Mar' },
  { id: 'apr', monthNum: 4, name: 'এপ্রিল', short: 'Apr' },
  { id: 'may', monthNum: 5, name: 'মে', short: 'May' },
  { id: 'jun', monthNum: 6, name: 'জুন', short: 'Jun' },
  { id: 'jul', monthNum: 7, name: 'জুলাই', short: 'Jul' },
  { id: 'aug', monthNum: 8, name: 'আগস্ট', short: 'Aug' },
  { id: 'sep', monthNum: 9, name: 'সেপ্টেম্বর', short: 'Sep' },
  { id: 'oct', monthNum: 10, name: 'অক্টোবর', short: 'Oct' },
  { id: 'nov', monthNum: 11, name: 'নভেম্বর', short: 'Nov' },
  { id: 'dec', monthNum: 12, name: 'ডিসেম্বর', short: 'Dec' },
];

export const SAMITY_YEARS = Array.from({ length: 2050 - 2026 + 1 }, (_, i) => 2026 + i);

export const getCurrentSamityMonthKey = (date: Date = new Date()): string => {
  const year = date.getFullYear();
  const monthObj = SAMITY_MONTHS[date.getMonth()];
  return `${year}-${monthObj ? monthObj.id : 'jan'}`;
};

export const getEffectivePaidMonthsList = (
  paidMonths: any = [],
  _savingsAmount?: number,
  _targetMonthlyRate?: number
): string[] => {
  let paidMonthsList: string[] = [];

  // Case 1: A User or member object was passed as the first parameter
  if (paidMonths && typeof paidMonths === 'object' && !Array.isArray(paidMonths)) {
    const u = paidMonths;
    if (Array.isArray(u.samityPaidMonths)) {
      paidMonthsList = u.samityPaidMonths;
    }
  } else if (Array.isArray(paidMonths)) {
    paidMonthsList = paidMonths;
  } else if (typeof paidMonths === 'string' && paidMonths) {
    paidMonthsList = [paidMonths];
  }

  const uniqueSet = new Set<string>();

  // Strictly preserve ONLY explicit paid month keys recorded on the member —
  // NEVER auto-fabricate earlier months (e.g. 2026-jan) from total savings and NEVER truncate saved months!
  if (Array.isArray(paidMonthsList)) {
    paidMonthsList.forEach(key => {
      if (!key || typeof key !== 'string') return;
      const raw = key.trim().toLowerCase().replace('_', '-');
      if (!raw) return;

      if (raw.includes('-')) {
        const [yrPart, mPart] = raw.split('-');
        const yrNum = parseInt(yrPart, 10);
        if (!isNaN(yrNum) && yrNum >= 2020 && yrNum <= 2100 && mPart) {
          const foundById = SAMITY_MONTHS.find(m => m.id === mPart || m.short.toLowerCase() === mPart);
          if (foundById) {
            uniqueSet.add(`${yrNum}-${foundById.id}`);
            return;
          }
          const mNum = parseInt(mPart, 10);
          if (!isNaN(mNum) && mNum >= 1 && mNum <= 12) {
            uniqueSet.add(`${yrNum}-${SAMITY_MONTHS[mNum - 1].id}`);
            return;
          }
        }
        uniqueSet.add(raw);
      } else {
        const foundById = SAMITY_MONTHS.find(m => m.id === raw || m.short.toLowerCase() === raw);
        if (foundById) {
          uniqueSet.add(`2026-${foundById.id}`);
        } else {
          const mNum = parseInt(raw, 10);
          if (!isNaN(mNum) && mNum >= 1 && mNum <= 12) {
            uniqueSet.add(`2026-${SAMITY_MONTHS[mNum - 1].id}`);
          }
        }
      }
    });
  }

  // Always return sorted chronologically for consistent UI rendering
  return Array.from(uniqueSet).sort((a, b) => {
    const [yrA, mIdA] = a.split('-');
    const [yrB, mIdB] = b.split('-');
    const yDiff = (Number(yrA) || 2026) - (Number(yrB) || 2026);
    if (yDiff !== 0) return yDiff;
    const idxA = SAMITY_MONTHS.findIndex(m => m.id === mIdA);
    const idxB = SAMITY_MONTHS.findIndex(m => m.id === mIdB);
    return idxA - idxB;
  });
};

export const getUniquePaidMonthsCount = (
  paidMonths: string[] = [],
  savingsAmount?: number,
  targetMonthlyRate?: number
): number => {
  return getEffectivePaidMonthsList(paidMonths, savingsAmount, targetMonthlyRate).length;
};

export const normalizePaidMonthsArray = (
  paidMonths: string[] = [],
  savingsAmount?: number,
  targetMonthlyRate?: number
): string[] => {
  return getEffectivePaidMonthsList(paidMonths, savingsAmount, targetMonthlyRate);
};

export const getEffectiveBalance = (userObj: any): number => {
  if (!userObj) return 0;
  const numBalance = (userObj.balance !== undefined && userObj.balance !== null && userObj.balance !== '' && Number.isFinite(Number(userObj.balance)))
    ? Number(userObj.balance)
    : null;
  const numMainBalance = (userObj.mainBalance !== undefined && userObj.mainBalance !== null && userObj.mainBalance !== '' && Number.isFinite(Number(userObj.mainBalance)))
    ? Number(userObj.mainBalance)
    : null;

  if (numBalance !== null && numMainBalance !== null) {
    // Protect against partial updates or default 0 initialization on one field when the other holds a positive balance
    if (numBalance <= 0 && numMainBalance > 0) return numMainBalance;
    if (numMainBalance <= 0 && numBalance > 0) return numBalance;
    return numBalance;
  }
  if (numBalance !== null) return Math.max(0, numBalance);
  if (numMainBalance !== null) return Math.max(0, numMainBalance);
  return 0;
};

export interface PhoneChangeRequest {
  id: string;
  userId: string;
  userName: string;
  memberId?: string;
  currentPhone: string;
  newPhone: string;
  reason?: string;
  status: 'pending' | 'approved' | 'rejected';
  requestedAt: string;
  processedAt?: string;
  rejectionReason?: string;
}

/**
 * Generates a short, easy-to-read BNB Transaction ID (maximum 5 or 6 characters total).
 * Rules: Exactly 1 or 2 letters at the beginning, followed by numbers.
 * Total characters: Strictly 5 or 6 characters (e.g., 'BN4829', 'B74921', 'BN8301', 'B5829').
 * Allows members to easily speak or read the number aloud over phone/support.
 */
export const generateBNBTrxId = (preferredPrefix?: string): string => {
  let prefix = (preferredPrefix || (Math.random() > 0.4 ? 'BN' : 'B')).toUpperCase().replace(/[^A-Z]/g, '');
  if (!prefix) prefix = 'BN';
  if (prefix.length > 2) prefix = prefix.slice(0, 2);

  // Total length: strictly 5 or 6 characters
  const totalLength = prefix.length === 1 ? (Math.random() > 0.5 ? 5 : 6) : 6;
  const numDigits = totalLength - prefix.length; // 4 digits for 2-letter prefix, 4 or 5 digits for 1-letter prefix

  const min = Math.pow(10, numDigits - 1);
  const max = Math.pow(10, numDigits) - 1;
  const randomDigits = Math.floor(min + Math.random() * (max - min + 1));
  return `${prefix}${randomDigits}`;
};

/**
 * Formats or cleans an internal BNB transaction number so that long internal IDs 
 * (such as timestamps or internal hashes) are neatly displayed as 5-6 characters (1-2 letters + numbers).
 * Note: External MFS TrxIDs provided by payment gateways (e.g. bKash 8K48AL7D9) are preserved as entered.
 */
export const formatShortTrxId = (rawId?: string): string => {
  if (!rawId) return generateBNBTrxId('BN');
  const str = String(rawId).trim().toUpperCase();

  // If already 5-6 chars with 1-2 letters and numbers, keep as-is (e.g., BN4821, B74921, B5829)
  if (/^[A-Z]{1,2}\d{3,5}$/.test(str)) {
    return str;
  }

  // If it has a known internal prefix with long timestamp like LID..., CARD..., TXN..., REC..., TX-..., ADD..., QRD...
  const internalMatch = str.match(/^(LID|CARD|TXN|REC|BNB|BNB|TX|ADD|QRD|SAM|TEL|SHOP|CORR)[\-_]?(\d+)/);
  if (internalMatch) {
    const letters = internalMatch[1].startsWith('B') ? 'BN' : internalMatch[1].slice(0, 2);
    const digits = internalMatch[2];
    const numDigits = 6 - letters.length;
    return `${letters}${digits.slice(-numDigits)}`;
  }

  // If it is pure digits longer than 6 digits (e.g. timestamp 1741420392)
  if (/^\d{7,}$/.test(str)) {
    return `BN${str.slice(-4)}`;
  }

  // If it is a typical MFS TrxID entered by user (like bKash 8K48AL7D9)
  return str;
};

export interface DetectedPayment {
  id: string; // e.g. PAY_8K9L7M6N5P4
  trxId: string;
  amount: number;
  sender: string; // e.g. 'bKash'
  senderPhone?: string;
  message?: string;
  rawMessage?: string;
  detectedAt: string;
  status: 'pending_verification' | 'verified' | 'failed' | 'duplicate';
  verificationStatus?: 'pending_review' | 'unidentified_member' | 'verified' | 'rejected' | 'duplicate';
  matchedUserId?: string | null;
  matchedMemberId?: string | null;
  matchedUserName?: string | null;
  matchedTransactionId?: string | null;
  isProcessed: boolean;
  processedAt?: string | null;
  verifiedAt?: string | null;
  verifiedBy?: string | null;
  rejectionReason?: string | null;
  rejectedAt?: string | null;
  isDuplicate?: boolean;
  duplicateAttempts?: number;
  source?: 'android_native_receiver' | 'android_webhook' | 'simulator';
  personalNotice?: string;
}





import { db } from './firebase';
import { doc, getDoc, setDoc, getDocs, collection, query, where, updateDoc } from 'firebase/firestore';
import { OFFICIAL_ADMIN_EMAIL } from './adminAccessControl';

export async function restoreAndSeedDatabase() {
  try {
    const lastCheck = localStorage.getItem('amb_db_last_seeded_ts');
    const now = Date.now();
    if (lastCheck && now - Number(lastCheck) < 6 * 60 * 60 * 1000) {
      return;
    }
    localStorage.setItem('amb_db_last_seeded_ts', String(now));

    // 1. Permanently neutralize legacy duplicate phone-based admin_master (+8801111222233 / PIN 0008).
    // Only the single Official Gmail account (networkbangladeshbnbbusiness@gmail.com) with OTP + PIN is allowed.
    try {
      const legacyAdminRef = doc(db, 'users', 'admin_master');
      const legacySnap = await getDoc(legacyAdminRef);
      if (legacySnap.exists()) {
        const legacyData = legacySnap.data() || {};
        if (!legacyData.isArchivedDuplicate || legacyData.status !== 'archived_duplicate' || legacyData.role !== 'user') {
          await updateDoc(legacyAdminRef, {
            isArchivedDuplicate: true,
            status: 'archived_duplicate',
            archivedIntoUid: 'official_gmail_admin',
            archivedReason: 'Consolidated into single Official Admin Gmail (networkbangladeshbnbbusiness@gmail.com)',
            role: 'user',
            isAdminBanned: true,
            memberId: 'ARCHIVED_ADMIN_MASTER',
            approved: false,
            pin: '',
            pinHash: '',
            appLockCode: '',
            updatedAt: new Date().toISOString()
          }).catch(() => {});
        }
      }
    } catch {
      // ignore if restricted by rules
    }

    // 2. Ensure the single Official Admin Gmail account (networkbangladeshbnbbusiness@gmail.com)
    // has consistent role: 'admin' and memberId: 'MAIN_ADMIN' without altering its PIN or balances.
    try {
      const officialSnap = await getDocs(
        query(collection(db, 'users'), where('email', '==', OFFICIAL_ADMIN_EMAIL))
      );
      if (!officialSnap.empty) {
        const primaryDoc = officialSnap.docs[0];
        const d = primaryDoc.data() || {};
        if (d.role !== 'admin' || d.memberId !== 'MAIN_ADMIN' || d.approved !== true) {
          await updateDoc(doc(db, 'users', primaryDoc.id), {
            role: 'admin',
            memberId: 'MAIN_ADMIN',
            approved: true,
            status: 'active',
            updatedAt: new Date().toISOString()
          }).catch(() => {});
        }
      }
    } catch {
      // ignore read/write error
    }

    // 3. Ensure App Config settings are seeded
    const configRef = doc(db, 'system_settings', 'app_config');
    const configSnap = await getDoc(configRef);
    if (!configSnap.exists()) {
      await setDoc(configRef, {
        appName: 'BNB BUSINESS network Bangladesh',
        appSubtitle: 'ন্যাশনাল কোঅপারেটিভ ও বিজনেস পোর্টাল',
        noticeText: 'BNB ম্যানেজমেন্ট কোম্পানি ইনভেস্টর সাধারণ ফান্ডে স্বাগতম! আপনার অ্যাকাউন্ট এবং ব্যালেন্স সম্পূর্ণ সুরক্ষিত রয়েছে।',
        helpline: '01865911728',
        bKashMerchant: '01865911728',
        nagadMerchant: '01865911728',
        rocketMerchant: '01865911728',
        bankAccountInfo: 'BNB Business Cooperative Ltd, A/C: 1150-201-998877, Islami Bank Bangladesh PLC',
        maintenanceMode: false,
        minDeposit: 100,
        minWithdraw: 500,
        profitRateYearly: 18.5
      });
    } else {
      const existingConfig = configSnap.data();
      if (existingConfig?.appName && (existingConfig.appName.toUpperCase().includes('MAYADIN') || existingConfig.appName.toUpperCase().includes('AL MAYADIN'))) {
        await setDoc(configRef, { appName: 'BNB BUSINESS network Bangladesh' }, { merge: true });
      }
    }

    // Remove legacy defaultAdmin backup cache if present
    try {
      localStorage.removeItem('amb_all_users_backup');
    } catch {}
  } catch (e) {
    console.warn('[DatabaseSeeder] Warning during sync:', e);
  }
}

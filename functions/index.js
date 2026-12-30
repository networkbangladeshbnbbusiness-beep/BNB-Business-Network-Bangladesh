const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getMessaging } = require('firebase-admin/messaging');

initializeApp();

const DATABASE_ID = 'ai-studio-120ec6e1-2db5-45d2-b1b1-46493400c959';
const OFFICIAL_ADMIN_EMAIL = 'networkbangladeshbnbbusiness@gmail.com';
const MAX_ADMIN_DEVICES = 5;

function resolveAdminTab(data = {}) {
  if (data.adminTab) return String(data.adminTab);
  const t = String(data.type || data.category || '').toLowerCase();
  const text = `${data.title || ''} ${data.message || ''} ${data.body || ''}`.toLowerCase();
  if (t.includes('add_money') || t.includes('withdraw') || text.includes('অ্যাড মানি') || text.includes('উত্তোলন')) return 'approvals';
  if (t.includes('samity') || t.includes('owner') || t.includes('share') || text.includes('সমিতি') || text.includes('সমবায়')) return 'samity';
  if (t.includes('qard') || text.includes('কর্জে হাসানা')) return 'qard_admin';
  if (t.includes('safi') || text.includes('safi') || text.includes('সাফি')) return 'safi_admin';
  if (t.includes('shop') || t.includes('order') || text.includes('সুপার শপ')) return 'shop_admin';
  if (t.includes('telecom') || t.includes('recharge') || text.includes('রিচার্জ')) return 'telecom';
  if (t.includes('safedeal') || t.includes('escrow') || text.includes('এসক্রো')) return 'safedeals_admin';
  if (t.includes('courier') || text.includes('কুরিয়ার')) return 'courier_admin';
  if (t.includes('ration') || text.includes('রেশন')) return 'ration_admin';
  if (t.includes('agent') || text.includes('এজেন্ট')) return 'agent_admin';
  return 'approvals';
}

async function fetchActiveAdminTokens(db) {
  const snap = await db
    .collection('admin_fcm_tokens')
    .where('isAdmin', '==', true)
    .where('active', '==', true)
    .get();

  const docs = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((d) => String(d.email || '').toLowerCase() === OFFICIAL_ADMIN_EMAIL && d.fcmToken)
    .sort((a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime())
    .slice(0, MAX_ADMIN_DEVICES);

  const tokens = Array.from(new Set(docs.map((d) => String(d.fcmToken)).filter(Boolean)));
  return { tokens, docs };
}

exports.onAdminNotificationCreated = onDocumentCreated(
  {
    document: 'admin_notifications/{notifId}',
    database: DATABASE_ID,
    region: 'asia-south1'
  },
  async (event) => {
    const snap = event.data;
    if (!snap) return;
    const data = snap.data() || {};
    const notifId = event.params.notifId;
    const db = getFirestore(DATABASE_ID);

    const { tokens } = await fetchActiveAdminTokens(db);
    if (!tokens.length) return;

    const adminTab = resolveAdminTab(data);
    const title = String(data.title || 'BNB Admin Alert');
    const body = String(data.message || data.body || 'নতুন রিকোয়েস্ট এসেছে। বিস্তারিত দেখতে ট্যাপ করুন।');
    const deepUrl = `/?adminTab=${encodeURIComponent(adminTab)}&notifId=${encodeURIComponent(notifId)}`;

    const message = {
      tokens,
      notification: {
        title,
        body
      },
      data: {
        notifId: String(notifId),
        adminTab,
        title,
        body,
        senderName: String(data.userName || ''),
        amount: data.amount ? String(data.amount) : '',
        category: String(data.type || data.category || 'admin_alert'),
        isAdminAlert: 'true',
        url: deepUrl
      },
      android: {
        priority: 'high',
        notification: {
          channelId: 'bnb_admin_alerts',
          sound: 'default',
          defaultSound: true,
          defaultVibrateTimings: true,
          clickAction: 'FLUTTER_NOTIFICATION_CLICK'
        }
      },
      webpush: {
        headers: {
          Urgency: 'high'
        },
        fcmOptions: {
          link: deepUrl
        }
      }
    };

    const res = await getMessaging().sendEachForMulticast(message);
    if (res.failureCount > 0) {
      res.responses.forEach(async (r, idx) => {
        const code = r.error?.code || '';
        if (code.includes('registration-token-not-registered') || code.includes('invalid-registration-token')) {
          const deadToken = tokens[idx];
          const deadSnap = await db.collection('admin_fcm_tokens').where('fcmToken', '==', deadToken).get();
          deadSnap.forEach((docSnap) => docSnap.ref.update({ active: false }).catch(() => {}));
        }
      });
    }
  }
);

exports.onPendingTransactionCreated = onDocumentCreated(
  {
    document: 'transactions/{txId}',
    database: DATABASE_ID,
    region: 'asia-south1'
  },
  async (event) => {
    const snap = event.data;
    if (!snap) return;
    const tx = snap.data() || {};
    if (String(tx.status || '').toLowerCase() !== 'pending') return;

    const db = getFirestore(DATABASE_ID);
    const { tokens } = await fetchActiveAdminTokens(db);
    if (!tokens.length) return;

    const adminTab = resolveAdminTab({ type: tx.type, title: tx.typeLabel, body: tx.description });
    const title = `🔔 নতুন ${tx.typeLabel || tx.type || 'রিকোয়েস্ট'}`;
    const amtText = tx.amount ? `৳${Number(tx.amount).toLocaleString('bn-BD')} ` : '';
    const body = `${tx.userName || 'সদস্য'} (${tx.memberId || 'N/A'}) ${amtText}- অনুমোদনের অপেক্ষায়।`;
    const deepUrl = `/?adminTab=${encodeURIComponent(adminTab)}&notifId=${encodeURIComponent(event.params.txId)}`;

    await getMessaging().sendEachForMulticast({
      tokens,
      notification: { title, body },
      data: {
        notifId: String(event.params.txId),
        adminTab,
        title,
        body,
        senderName: String(tx.userName || ''),
        amount: tx.amount ? String(tx.amount) : '',
        category: String(tx.type || 'pending_tx'),
        isAdminAlert: 'true',
        url: deepUrl
      },
      android: {
        priority: 'high',
        notification: {
          channelId: 'bnb_admin_alerts',
          sound: 'default'
        }
      },
      webpush: {
        headers: { Urgency: 'high' },
        fcmOptions: { link: deepUrl }
      }
    });
  }
);

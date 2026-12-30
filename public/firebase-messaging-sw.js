/* BNB Business Network Bangladesh - 5-Admin Real-Time Push & FCM Service Worker */
self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', function (event) {
  try {
    const payload = event.data ? event.data.json() : {};
    const data = payload?.data || {};
    const title = payload?.notification?.title || data?.title || 'BNB Admin Notification';
    const body = payload?.notification?.body || data?.body || '';
    const icon = data?.senderPhoto || payload?.notification?.icon || '/pwa-192x192.png';
    const isAdminAlert = data?.isAdminAlert === 'true';
    const notifId = data?.notifId || String(Date.now());
    const adminTab = data?.adminTab || 'approvals';
    const targetUrl = data?.url || ('/?adminTab=' + encodeURIComponent(adminTab) + '&notifId=' + encodeURIComponent(notifId));

    const options = {
      body: body,
      icon: icon,
      badge: '/pwa-192x192.png',
      tag: (isAdminAlert ? 'bnb-admin-' : 'bnb-user-') + notifId,
      renotify: true,
      requireInteraction: isAdminAlert,
      silent: false,
      vibrate: [200, 90, 200],
      timestamp: Date.now(),
      data: {
        url: targetUrl,
        adminTab: adminTab,
        notifId: notifId,
        markReadToken: data?.markReadToken || '',
        isAdminAlert: isAdminAlert
      }
    };

    if (isAdminAlert) {
      options.actions = [
        { action: 'open_admin', title: 'খুলুন (Open)' },
        { action: 'mark_read', title: 'Mark as read' }
      ];
    }

    if (title || body) {
      event.waitUntil(self.registration.showNotification(title, options));
    }
  } catch (e) {
    // Ignore non-JSON push payloads
  }
});

self.addEventListener('notificationclick', function (event) {
  const notifData = event.notification?.data || {};
  const action = event.action || 'open_admin';
  event.notification.close();

  if (action === 'mark_read' && notifData.notifId && notifData.markReadToken) {
    event.waitUntil(
      fetch('/api/admin/notifications/mark-read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          notifId: notifData.notifId,
          markReadToken: notifData.markReadToken,
          handledByName: 'Admin Push Action'
        })
      }).catch(function () {})
    );
    return;
  }

  const adminTab = notifData.adminTab || 'approvals';
  const notifId = notifData.notifId || '';
  const targetUrl = notifData.url || ('/?adminTab=' + encodeURIComponent(adminTab) + '&notifId=' + encodeURIComponent(notifId));

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (let i = 0; i < clientList.length; i++) {
        const client = clientList[i];
        if ('focus' in client) {
          client.postMessage({
            type: 'BNB_ADMIN_NOTIFICATION_CLICK',
            adminTab: adminTab,
            notifId: notifId
          });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});

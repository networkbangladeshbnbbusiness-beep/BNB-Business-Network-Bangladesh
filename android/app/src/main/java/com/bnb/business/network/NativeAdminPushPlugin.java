package com.bnb.business.network;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "NativeAdminPush",
    permissions = {
        @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications")
    }
)
public class NativeAdminPushPlugin extends Plugin {
    public static final String CHANNEL_ID = "bnb_admin_alerts";
    private static final String CHANNEL_NAME = "BNB Admin Instant Alerts";

    private void ensureHighPriorityChannel(Context ctx) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager == null) return;
            NotificationChannel existing = manager.getNotificationChannel(CHANNEL_ID);
            if (existing == null) {
                Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
                AudioAttributes audioAttributes = new AudioAttributes.Builder()
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .build();

                NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    CHANNEL_NAME,
                    NotificationManager.IMPORTANCE_HIGH
                );
                channel.setDescription("Real-time Messenger-style alerts for BNB Admin Panel");
                channel.enableLights(true);
                channel.setLightColor(Color.parseColor("#06822e"));
                channel.enableVibration(true);
                channel.setVibrationPattern(new long[]{0, 180, 90, 180});
                channel.setSound(soundUri, audioAttributes);
                channel.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
                manager.createNotificationChannel(channel);
            }
        }
    }

    @PluginMethod
    public void ensureChannelAndPermission(PluginCall call) {
        ensureHighPriorityChannel(getContext());
        if (Build.VERSION.SDK_INT >= 33) {
            if (getPermissionState("notifications") != PermissionState.GRANTED) {
                requestPermissionForAlias("notifications", call, "notificationPermCallback");
                return;
            }
        }
        JSObject ret = new JSObject();
        ret.put("granted", true);
        ret.put("channelId", CHANNEL_ID);
        call.resolve(ret);
    }

    @PermissionCallback
    private void notificationPermCallback(PluginCall call) {
        boolean granted = Build.VERSION.SDK_INT < 33 ||
            ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        ret.put("channelId", CHANNEL_ID);
        call.resolve(ret);
    }

    @PluginMethod
    public void showAdminAlert(PluginCall call) {
        Context ctx = getContext();
        ensureHighPriorityChannel(ctx);

        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            JSObject ret = new JSObject();
            ret.put("shown", false);
            call.resolve(ret);
            return;
        }

        String id = call.getString("id", String.valueOf(System.currentTimeMillis()));
        String title = call.getString("title", "BNB Admin Alert");
        String body = call.getString("body", "");
        String senderName = call.getString("senderName", "BNB Member");
        String adminTab = call.getString("adminTab", "approvals");
        String amountText = call.getString("amountText", "");
        boolean muted = Boolean.TRUE.equals(call.getBoolean("muted", false));

        Intent intent = new Intent(ctx, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.putExtra("bnb_admin_tab", adminTab);
        intent.putExtra("bnb_notif_id", id);

        int reqCode = id.hashCode();
        PendingIntent pendingIntent = PendingIntent.getActivity(
            ctx,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String displayTitle = amountText != null && !amountText.isEmpty()
            ? title + " • " + amountText
            : title;

        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, CHANNEL_ID)
            .setSmallIcon(ctx.getApplicationInfo().icon)
            .setContentTitle(displayTitle)
            .setContentText(body)
            .setSubText("BNB Admin • " + senderName)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setColor(Color.parseColor("#06822e"))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent);

        if (muted) {
            builder.setSilent(true);
        } else {
            builder.setDefaults(NotificationCompat.DEFAULT_SOUND | NotificationCompat.DEFAULT_VIBRATE | NotificationCompat.DEFAULT_LIGHTS);
        }

        NotificationManager manager = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) {
            manager.notify(reqCode, builder.build());
        }

        JSObject ret = new JSObject();
        ret.put("shown", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void markReadNative(PluginCall call) {
        String id = call.getString("id", "");
        NotificationManager manager = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) {
            if (id != null && !id.isEmpty()) {
                manager.cancel(id.hashCode());
            } else {
                manager.cancelAll();
            }
        }
        JSObject ret = new JSObject();
        ret.put("cleared", true);
        call.resolve(ret);
    }
}

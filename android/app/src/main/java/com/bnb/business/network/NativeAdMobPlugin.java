package com.bnb.business.network;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import androidx.annotation.NonNull;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.ads.AdError;
import com.google.android.gms.ads.AdRequest;
import com.google.android.gms.ads.FullScreenContentCallback;
import com.google.android.gms.ads.LoadAdError;
import com.google.android.gms.ads.MobileAds;
import com.google.android.gms.ads.OnUserEarnedRewardListener;
import com.google.android.gms.ads.interstitial.InterstitialAd;
import com.google.android.gms.ads.interstitial.InterstitialAdLoadCallback;
import com.google.android.gms.ads.rewarded.RewardItem;
import com.google.android.gms.ads.rewarded.RewardedAd;
import com.google.android.gms.ads.rewarded.RewardedAdLoadCallback;
import org.json.JSONArray;

@CapacitorPlugin(name = "NativeAdMob")
public class NativeAdMobPlugin extends Plugin {
    private static final String PREFS_NAME = "bnb_admob_prefs";
    private static final String KEY_PREFIX_INTERSTITIAL = "interstitial_ts_";
    private static final int DEFAULT_DAILY_INTERSTITIAL_CAP = 3;
    private static final long WINDOW_24H_MS = 24L * 60L * 60L * 1000L;

    // Production AdMob Ad Unit IDs
    private static final String INTERSTITIAL_AD_UNIT_ID = "ca-app-pub-3915991252409555/4485743055";
    private static final String REWARDED_AD_UNIT_ID = "ca-app-pub-3915991252409555/9929641426";

    private volatile boolean sdkInitialized = false;

    private InterstitialAd interstitialAd = null;
    private boolean isLoadingInterstitial = false;

    private RewardedAd rewardedAd = null;
    private boolean isLoadingRewarded = false;

    private String sanitizeUserKey(String userId) {
        if (userId == null || userId.trim().isEmpty()) return "guest";
        return userId.trim().replaceAll("[^a-zA-Z0-9_-]", "_");
    }

    private SharedPreferences getPrefs() {
        return getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private JSONArray getPrunedTimestamps(String userId) {
        String key = KEY_PREFIX_INTERSTITIAL + sanitizeUserKey(userId);
        String raw = getPrefs().getString(key, "[]");
        JSONArray kept = new JSONArray();
        long cutoff = System.currentTimeMillis() - WINDOW_24H_MS;
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                long ts = arr.optLong(i, 0L);
                if (ts > cutoff) {
                    kept.put(ts);
                }
            }
        } catch (Exception ignored) {}
        getPrefs().edit().putString(key, kept.toString()).apply();
        return kept;
    }

    private void recordInterstitialImpression(String userId) {
        String key = KEY_PREFIX_INTERSTITIAL + sanitizeUserKey(userId);
        JSONArray arr = getPrunedTimestamps(userId);
        arr.put(System.currentTimeMillis());
        getPrefs().edit().putString(key, arr.toString()).apply();
    }

    private void preloadInterstitialInternal() {
        final Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) return;

        activity.runOnUiThread(() -> {
            if (isLoadingInterstitial || interstitialAd != null) return;

            isLoadingInterstitial = true;
            AdRequest request = new AdRequest.Builder().build();
            InterstitialAd.load(activity, INTERSTITIAL_AD_UNIT_ID, request, new InterstitialAdLoadCallback() {
                @Override
                public void onAdLoaded(@NonNull InterstitialAd ad) {
                    interstitialAd = ad;
                    isLoadingInterstitial = false;
                }

                @Override
                public void onAdFailedToLoad(@NonNull LoadAdError loadAdError) {
                    interstitialAd = null;
                    isLoadingInterstitial = false;
                }
            });
        });
    }

    private void preloadRewardedInternal() {
        final Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) return;

        activity.runOnUiThread(() -> {
            if (isLoadingRewarded || rewardedAd != null) return;

            isLoadingRewarded = true;
            AdRequest request = new AdRequest.Builder().build();
            RewardedAd.load(activity, REWARDED_AD_UNIT_ID, request, new RewardedAdLoadCallback() {
                @Override
                public void onAdLoaded(@NonNull RewardedAd ad) {
                    rewardedAd = ad;
                    isLoadingRewarded = false;
                }

                @Override
                public void onAdFailedToLoad(@NonNull LoadAdError loadAdError) {
                    rewardedAd = null;
                    isLoadingRewarded = false;
                }
            });
        });
    }

    @PluginMethod
    public void initialize(PluginCall call) {
        final Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                if (!sdkInitialized) {
                    MobileAds.initialize(activity, initializationStatus -> {
                        sdkInitialized = true;
                        preloadInterstitialInternal();
                        preloadRewardedInternal();
                        JSObject ret = new JSObject();
                        ret.put("initialized", true);
                        call.resolve(ret);
                    });
                } else {
                    preloadInterstitialInternal();
                    preloadRewardedInternal();
                    JSObject ret = new JSObject();
                    ret.put("initialized", true);
                    call.resolve(ret);
                }
            } catch (Exception e) {
                call.reject("AdMob initialize failed: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void getInterstitialQuota(PluginCall call) {
        String userId = call.getString("userId", "guest");
        int cap = call.getInt("dailyCap", DEFAULT_DAILY_INTERSTITIAL_CAP);
        if (cap <= 0) cap = DEFAULT_DAILY_INTERSTITIAL_CAP;
        JSONArray arr = getPrunedTimestamps(userId);
        int count = arr.length();
        JSObject ret = new JSObject();
        ret.put("countLast24h", count);
        ret.put("dailyCap", cap);
        ret.put("remainingToday", Math.max(0, cap - count));
        call.resolve(ret);
    }

    @PluginMethod
    public void prepareInterstitial(PluginCall call) {
        preloadInterstitialInternal();
        JSObject ret = new JSObject();
        ret.put("loading", true);
        ret.put("ready", interstitialAd != null);
        call.resolve(ret);
    }

    @PluginMethod
    public void showInterstitial(PluginCall call) {
        final String userId = call.getString("userId", "guest");
        final int cap = Math.max(1, call.getInt("dailyCap", DEFAULT_DAILY_INTERSTITIAL_CAP));

        JSONArray arr = getPrunedTimestamps(userId);
        int currentCount = arr.length();
        if (currentCount >= cap) {
            JSObject ret = new JSObject();
            ret.put("shown", false);
            ret.put("blockedByCap", true);
            ret.put("countLast24h", currentCount);
            ret.put("remainingToday", 0);
            call.resolve(ret);
            return;
        }

        final Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            JSObject ret = new JSObject();
            ret.put("shown", false);
            ret.put("notReady", true);
            ret.put("countLast24h", currentCount);
            ret.put("remainingToday", Math.max(0, cap - currentCount));
            call.resolve(ret);
            return;
        }

        activity.runOnUiThread(() -> {
            if (interstitialAd == null) {
                preloadInterstitialInternal();
                JSObject ret = new JSObject();
                ret.put("shown", false);
                ret.put("notReady", true);
                ret.put("countLast24h", currentCount);
                ret.put("remainingToday", Math.max(0, cap - currentCount));
                call.resolve(ret);
                return;
            }

            final InterstitialAd adToShow = interstitialAd;
            interstitialAd = null;

            adToShow.setFullScreenContentCallback(new FullScreenContentCallback() {
                @Override
                public void onAdShowedFullScreenContent() {
                    recordInterstitialImpression(userId);
                }

                @Override
                public void onAdDismissedFullScreenContent() {
                    preloadInterstitialInternal();
                    JSONArray updated = getPrunedTimestamps(userId);
                    JSObject ret = new JSObject();
                    ret.put("shown", true);
                    ret.put("blockedByCap", false);
                    ret.put("countLast24h", updated.length());
                    ret.put("remainingToday", Math.max(0, cap - updated.length()));
                    ret.put("adUnitId", INTERSTITIAL_AD_UNIT_ID);
                    call.resolve(ret);
                }

                @Override
                public void onAdFailedToShowFullScreenContent(@NonNull AdError adError) {
                    preloadInterstitialInternal();
                    JSObject ret = new JSObject();
                    ret.put("shown", false);
                    ret.put("error", adError.getMessage());
                    ret.put("countLast24h", currentCount);
                    ret.put("remainingToday", Math.max(0, cap - currentCount));
                    call.resolve(ret);
                }
            });

            adToShow.show(activity);
        });
    }

    @PluginMethod
    public void prepareRewarded(PluginCall call) {
        preloadRewardedInternal();
        JSObject ret = new JSObject();
        ret.put("loading", true);
        ret.put("ready", rewardedAd != null);
        call.resolve(ret);
    }

    @PluginMethod
    public void showRewarded(PluginCall call) {
        final Activity activity = getActivity();

        if (activity == null || activity.isFinishing()) {
            call.reject("Activity unavailable");
            return;
        }

        activity.runOnUiThread(() -> {
            if (!sdkInitialized) {
                MobileAds.initialize(activity, status -> sdkInitialized = true);
            }

            if (rewardedAd != null) {
                final RewardedAd readyAd = rewardedAd;
                rewardedAd = null;
                presentRewardedAd(activity, readyAd, call);
                return;
            }

            AdRequest request = new AdRequest.Builder().build();
            isLoadingRewarded = true;
            RewardedAd.load(activity, REWARDED_AD_UNIT_ID, request, new RewardedAdLoadCallback() {
                @Override
                public void onAdLoaded(@NonNull RewardedAd loadedAd) {
                    isLoadingRewarded = false;
                    presentRewardedAd(activity, loadedAd, call);
                }

                @Override
                public void onAdFailedToLoad(@NonNull LoadAdError loadAdError) {
                    isLoadingRewarded = false;
                    rewardedAd = null;
                    JSObject ret = new JSObject();
                    ret.put("rewarded", false);
                    ret.put("cancelled", false);
                    ret.put("loadFailed", true);
                    ret.put("error", loadAdError.getMessage());
                    ret.put("errorCode", loadAdError.getCode());
                    ret.put("adUnitId", REWARDED_AD_UNIT_ID);
                    call.resolve(ret);
                }
            });
        });
    }

    private void presentRewardedAd(
        final Activity activity,
        final RewardedAd ad,
        final PluginCall call
    ) {
        final boolean[] rewardEarned = new boolean[] { false };
        final int[] rewardAmount = new int[] { 0 };
        final String[] rewardType = new String[] { "" };
        final boolean[] resolved = new boolean[] { false };

        ad.setFullScreenContentCallback(new FullScreenContentCallback() {
            @Override
            public void onAdDismissedFullScreenContent() {
                preloadRewardedInternal();
                if (resolved[0]) return;
                resolved[0] = true;
                JSObject ret = new JSObject();
                ret.put("rewarded", rewardEarned[0]);
                ret.put("cancelled", !rewardEarned[0]);
                ret.put("rewardAmount", rewardAmount[0]);
                ret.put("rewardType", rewardType[0]);
                ret.put("adUnitId", REWARDED_AD_UNIT_ID);
                call.resolve(ret);
            }

            @Override
            public void onAdFailedToShowFullScreenContent(@NonNull AdError adError) {
                preloadRewardedInternal();
                if (resolved[0]) return;
                resolved[0] = true;
                JSObject ret = new JSObject();
                ret.put("rewarded", false);
                ret.put("cancelled", false);
                ret.put("showFailed", true);
                ret.put("error", adError.getMessage());
                ret.put("adUnitId", REWARDED_AD_UNIT_ID);
                call.resolve(ret);
            }
        });

        ad.show(activity, new OnUserEarnedRewardListener() {
            @Override
            public void onUserEarnedReward(@NonNull RewardItem rewardItem) {
                rewardEarned[0] = true;
                rewardAmount[0] = rewardItem.getAmount();
                rewardType[0] = rewardItem.getType() != null ? rewardItem.getType() : "reward";
            }
        });
    }
}

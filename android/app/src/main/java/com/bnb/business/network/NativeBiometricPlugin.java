package com.bnb.business.network;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.util.UUID;

@CapacitorPlugin(name = "NativeBiometric")
public class NativeBiometricPlugin extends Plugin {
    private static final String KEYSTORE_ALIAS_PREFIX = "BNB_BIOMETRIC_KEY_";
    private static final String PREF_NAME = "bnb_native_bio_prefs";
    private static final int STRONG_AUTH = BiometricManager.Authenticators.BIOMETRIC_STRONG;
    private static final int ANY_BIOMETRIC_AUTH = BiometricManager.Authenticators.BIOMETRIC_STRONG
            | BiometricManager.Authenticators.BIOMETRIC_WEAK;

    private String getStoredKeyAlias(String uid) {
        if (uid == null || uid.isEmpty()) return null;
        SharedPreferences prefs = getContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
        return prefs.getString("alias_" + uid, null);
    }

    private void storeKeyAlias(String uid, String alias) {
        if (uid == null || uid.isEmpty() || alias == null || alias.isEmpty()) return;
        SharedPreferences prefs = getContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
        prefs.edit().putString("alias_" + uid, alias).apply();
    }

    private void clearStoredKeyAlias(String uid) {
        if (uid == null || uid.isEmpty()) return;
        SharedPreferences prefs = getContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
        prefs.edit().remove("alias_" + uid).apply();
    }

    private void deleteKeystoreAliasQuietly(String alias) {
        if (alias == null || alias.isEmpty()) return;
        try {
            KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
            keyStore.load(null);
            if (keyStore.containsAlias(alias)) {
                keyStore.deleteEntry(alias);
            }
        } catch (Exception ignored) {
        }
    }

    private boolean isKeyValidForSigning(String alias) throws KeyPermanentlyInvalidatedException {
        if (alias == null || alias.isEmpty()) return false;
        try {
            KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
            keyStore.load(null);
            if (!keyStore.containsAlias(alias)) return false;
            PrivateKey privateKey = (PrivateKey) keyStore.getKey(alias, null);
            if (privateKey == null) return false;
            Signature signature = Signature.getInstance("SHA256withECDSA");
            signature.initSign(privateKey);
            return true;
        } catch (KeyPermanentlyInvalidatedException e) {
            throw e;
        } catch (Exception e) {
            return false;
        }
    }

    private String getUnavailableReasonBn(int canAuth) {
        if (canAuth == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED) {
            return "ফোনের সেটিংসে কোনো ফিঙ্গারপ্রিন্ট সেট করা নেই। অনুগ্রহ করে ৪ সংখ্যার পিন ব্যবহার করুন।";
        }
        if (canAuth == BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE ||
                canAuth == BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE ||
                canAuth == BiometricManager.BIOMETRIC_ERROR_UNSUPPORTED) {
            return "এই ডিভাইসে হার্ডওয়্যার ফিঙ্গারপ্রিন্ট সেন্সর সক্রিয় পাওয়া যায়নি। ৪ সংখ্যার পিন ব্যবহার করুন।";
        }
        if (canAuth == BiometricManager.BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED) {
            return "ডিভাইসের বায়োমেট্রিক সিকিউরিটি আপডেট প্রয়োজন। এখন ৪ সংখ্যার পিন ব্যবহার করুন।";
        }
        return "এই ডিভাইসে সিস্টেম ফিঙ্গারপ্রিন্ট বায়োমেট্রিক সচল নয়। ৪ সংখ্যার পিন ব্যবহার করুন।";
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            BiometricManager biometricManager = BiometricManager.from(getContext());
            int canStrongAuth = biometricManager.canAuthenticate(STRONG_AUTH);
            int canAnyAuth = biometricManager.canAuthenticate(ANY_BIOMETRIC_AUTH);
            boolean strongAvailable = (canStrongAuth == BiometricManager.BIOMETRIC_SUCCESS);
            boolean deviceAvailable = (canAnyAuth == BiometricManager.BIOMETRIC_SUCCESS);
            ret.put("available", strongAvailable);
            ret.put("deviceBiometricAvailable", deviceAvailable);
            ret.put("status", canAnyAuth);
            ret.put("strongStatus", canStrongAuth);
            ret.put("biometryType", "fingerprint");
            ret.put("noneEnrolled", canAnyAuth == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED);
            if (!deviceAvailable) {
                ret.put("reason", getUnavailableReasonBn(canAnyAuth));
            } else if (!strongAvailable) {
                ret.put("reason", getUnavailableReasonBn(canStrongAuth));
            }
            call.resolve(ret);
        } catch (Exception e) {
            ret.put("available", false);
            ret.put("deviceBiometricAvailable", false);
            ret.put("error", e.getMessage());
            ret.put("reason", "এই ফোনে ফিঙ্গারপ্রিন্ট সুবিধা পাওয়া যায়নি। PIN ব্যবহার করুন।");
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void verifyDeviceBiometric(PluginCall call) {
        String title = call.getString("title", "BNB");
        String subtitle = call.getString("subtitle", "");
        String negativeText = call.getString("negativeText", "PIN ব্যবহার করুন");

        BiometricManager biometricManager = BiometricManager.from(getContext());
        int canAuth = biometricManager.canAuthenticate(ANY_BIOMETRIC_AUTH);
        if (canAuth != BiometricManager.BIOMETRIC_SUCCESS) {
            JSObject ret = new JSObject();
            ret.put("verified", false);
            ret.put("unsupported", true);
            ret.put("noneEnrolled", canAuth == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED);
            ret.put("message", canAuth == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED
                    ? "এই ফোনে কোনো ফিঙ্গারপ্রিন্ট সেট করা নেই। PIN ব্যবহার করুন।"
                    : "এই ফোনে ফিঙ্গারপ্রিন্ট সেন্সর পাওয়া যায়নি। PIN ব্যবহার করুন।");
            call.resolve(ret);
            return;
        }

        if (!(getBridge().getActivity() instanceof FragmentActivity)) {
            JSObject ret = new JSObject();
            ret.put("verified", false);
            ret.put("unsupported", true);
            ret.put("message", "এই ফোনে ফিঙ্গারপ্রিন্ট চালু করা যায়নি। PIN ব্যবহার করুন।");
            call.resolve(ret);
            return;
        }

        final boolean[] settled = new boolean[]{false};

        getBridge().getActivity().runOnUiThread(() -> {
            try {
                BiometricPrompt.PromptInfo.Builder promptBuilder = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle(title)
                        .setNegativeButtonText(negativeText)
                        .setAllowedAuthenticators(ANY_BIOMETRIC_AUTH);
                if (subtitle != null && !subtitle.trim().isEmpty()) {
                    promptBuilder.setSubtitle(subtitle);
                }
                BiometricPrompt.PromptInfo promptInfo = promptBuilder.build();

                BiometricPrompt biometricPrompt = new BiometricPrompt(
                        (FragmentActivity) getBridge().getActivity(),
                        ContextCompat.getMainExecutor(getContext()),
                        new BiometricPrompt.AuthenticationCallback() {
                            @Override
                            public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                                super.onAuthenticationError(errorCode, errString);
                                if (settled[0]) return;
                                settled[0] = true;
                                boolean usePin = (errorCode == BiometricPrompt.ERROR_NEGATIVE_BUTTON);
                                boolean cancelled = usePin
                                        || errorCode == BiometricPrompt.ERROR_USER_CANCELED
                                        || errorCode == BiometricPrompt.ERROR_CANCELED;
                                boolean noHardware = errorCode == BiometricPrompt.ERROR_NO_BIOMETRICS
                                        || errorCode == BiometricPrompt.ERROR_HW_NOT_PRESENT
                                        || errorCode == BiometricPrompt.ERROR_HW_UNAVAILABLE;
                                JSObject errRet = new JSObject();
                                errRet.put("verified", false);
                                errRet.put("usePin", usePin);
                                errRet.put("cancelled", cancelled);
                                errRet.put("unsupported", noHardware);
                                errRet.put("errorCode", errorCode);
                                if (usePin) {
                                    errRet.put("message", "PIN ব্যবহার করুন।");
                                } else if (noHardware) {
                                    errRet.put("message", "এই ফোনে ফিঙ্গারপ্রিন্ট সুবিধা পাওয়া যায়নি। PIN ব্যবহার করুন।");
                                } else if (cancelled) {
                                    errRet.put("message", "ফিঙ্গারপ্রিন্ট যাচাই বাতিল হয়েছে। আবার চেষ্টা করুন অথবা PIN ব্যবহার করুন।");
                                } else {
                                    errRet.put("message", "ফিঙ্গারপ্রিন্ট মেলেনি। আবার চেষ্টা করুন অথবা PIN ব্যবহার করুন।");
                                }
                                call.resolve(errRet);
                            }

                            @Override
                            public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                                super.onAuthenticationSucceeded(result);
                                if (settled[0]) return;
                                settled[0] = true;
                                JSObject ret = new JSObject();
                                ret.put("verified", true);
                                call.resolve(ret);
                            }

                            @Override
                            public void onAuthenticationFailed() {
                                super.onAuthenticationFailed();
                            }
                        });

                biometricPrompt.authenticate(promptInfo);
            } catch (Exception e) {
                if (settled[0]) return;
                settled[0] = true;
                JSObject errRet = new JSObject();
                errRet.put("verified", false);
                errRet.put("unsupported", true);
                errRet.put("message", "এই ফোনে ফিঙ্গারপ্রিন্ট চালু করা যায়নি। PIN ব্যবহার করুন।");
                call.resolve(errRet);
            }
        });
    }

    @PluginMethod
    public void hasCredential(PluginCall call) {
        String uid = call.getString("uid");
        JSObject ret = new JSObject();
        if (uid == null || uid.isEmpty()) {
            ret.put("exists", false);
            call.resolve(ret);
            return;
        }
        String alias = getStoredKeyAlias(uid);
        if (alias == null || alias.isEmpty()) {
            ret.put("exists", false);
            call.resolve(ret);
            return;
        }
        try {
            boolean valid = isKeyValidForSigning(alias);
            if (!valid) {
                deleteKeystoreAliasQuietly(alias);
                clearStoredKeyAlias(uid);
                ret.put("exists", false);
                call.resolve(ret);
                return;
            }
            ret.put("exists", true);
            ret.put("credentialId", alias);
            call.resolve(ret);
        } catch (KeyPermanentlyInvalidatedException e) {
            deleteKeystoreAliasQuietly(alias);
            clearStoredKeyAlias(uid);
            ret.put("exists", false);
            ret.put("invalidated", true);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void createCredential(PluginCall call) {
        String uid = call.getString("uid");
        String challenge = call.getString("challenge");
        String title = call.getString("title", "ফিঙ্গারপ্রিন্ট নিরাপত্তা যুক্ত করুন");
        String subtitle = call.getString("subtitle", "ফোনের ফিঙ্গারপ্রিন্ট সেন্সরে আঙুল স্পর্শ করে নিশ্চিত করুন");
        String negativeText = call.getString("negativeText", "বাতিল করুন");

        if (uid == null || uid.isEmpty()) {
            call.reject("User UID is required");
            return;
        }
        if (challenge == null || challenge.isEmpty()) {
            call.reject("Server challenge is required");
            return;
        }

        BiometricManager biometricManager = BiometricManager.from(getContext());
        int canAuth = biometricManager.canAuthenticate(STRONG_AUTH);
        if (canAuth != BiometricManager.BIOMETRIC_SUCCESS) {
            JSObject ret = new JSObject();
            ret.put("success", false);
            ret.put("unsupported", true);
            ret.put("message", getUnavailableReasonBn(canAuth));
            call.resolve(ret);
            return;
        }

        if (!(getBridge().getActivity() instanceof FragmentActivity)) {
            call.reject("BiometricPrompt requires FragmentActivity");
            return;
        }

        final String previousAlias = getStoredKeyAlias(uid);
        final String alias = KEYSTORE_ALIAS_PREFIX + UUID.randomUUID().toString();

        getBridge().getActivity().runOnUiThread(() -> {
            try {
                KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
                keyStore.load(null);

                KeyPairGenerator keyPairGenerator = KeyPairGenerator.getInstance(
                        KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore");

                KeyGenParameterSpec.Builder builder = new KeyGenParameterSpec.Builder(
                        alias,
                        KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY)
                        .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                        .setDigests(KeyProperties.DIGEST_SHA256)
                        .setUserAuthenticationRequired(true)
                        .setInvalidatedByBiometricEnrollment(true);

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    builder.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
                }

                keyPairGenerator.initialize(builder.build());
                KeyPair keyPair = keyPairGenerator.generateKeyPair();
                PrivateKey privateKey = keyPair.getPrivate();
                PublicKey publicKey = keyPair.getPublic();
                final String pubKeyBase64 = Base64.encodeToString(publicKey.getEncoded(), Base64.NO_WRAP);

                Signature signature = Signature.getInstance("SHA256withECDSA");
                signature.initSign(privateKey);

                BiometricPrompt.CryptoObject cryptoObject = new BiometricPrompt.CryptoObject(signature);
                BiometricPrompt.PromptInfo promptInfo = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle(title)
                        .setSubtitle(subtitle)
                        .setNegativeButtonText(negativeText)
                        .setAllowedAuthenticators(STRONG_AUTH)
                        .build();

                BiometricPrompt biometricPrompt = new BiometricPrompt(
                        (FragmentActivity) getBridge().getActivity(),
                        ContextCompat.getMainExecutor(getContext()),
                        new BiometricPrompt.AuthenticationCallback() {
                            @Override
                            public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                                super.onAuthenticationError(errorCode, errString);
                                deleteKeystoreAliasQuietly(alias);
                                boolean cancelled = errorCode == BiometricPrompt.ERROR_USER_CANCELED
                                        || errorCode == BiometricPrompt.ERROR_NEGATIVE_BUTTON
                                        || errorCode == BiometricPrompt.ERROR_CANCELED;
                                JSObject errRet = new JSObject();
                                errRet.put("success", false);
                                errRet.put("cancelled", cancelled);
                                errRet.put("errorCode", errorCode);
                                errRet.put("message", cancelled
                                        ? "ফিঙ্গারপ্রিন্ট যুক্ত করা বাতিল করা হয়েছে। আপনি ৪ সংখ্যার পিন ব্যবহার করতে পারেন।"
                                        : "ফিঙ্গারপ্রিন্ট যাচাই সম্পন্ন হয়নি (" + errString + ")। পিন ব্যবহার করুন।");
                                call.resolve(errRet);
                            }

                            @Override
                            public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                                super.onAuthenticationSucceeded(result);
                                try {
                                    BiometricPrompt.CryptoObject resultCrypto = result.getCryptoObject();
                                    if (resultCrypto == null || resultCrypto.getSignature() == null) {
                                        deleteKeystoreAliasQuietly(alias);
                                        JSObject errRet = new JSObject();
                                        errRet.put("success", false);
                                        errRet.put("message", "বায়োমেট্রিক ক্রিপ্টো অবজেক্ট পাওয়া যায়নি।");
                                        call.resolve(errRet);
                                        return;
                                    }

                                    Signature sig = resultCrypto.getSignature();
                                    sig.update(challenge.getBytes(StandardCharsets.UTF_8));
                                    byte[] signedBytes = sig.sign();
                                    String signatureBase64 = Base64.encodeToString(signedBytes, Base64.NO_WRAP);

                                    if (previousAlias != null && !previousAlias.equals(alias)) {
                                        deleteKeystoreAliasQuietly(previousAlias);
                                    }
                                    storeKeyAlias(uid, alias);

                                    JSObject ret = new JSObject();
                                    ret.put("success", true);
                                    ret.put("credentialId", alias);
                                    ret.put("publicKey", pubKeyBase64);
                                    ret.put("signature", signatureBase64);
                                    ret.put("challenge", challenge);
                                    call.resolve(ret);
                                } catch (Exception e) {
                                    deleteKeystoreAliasQuietly(alias);
                                    call.reject("Failed to sign registration challenge: " + e.getMessage());
                                }
                            }

                            @Override
                            public void onAuthenticationFailed() {
                                super.onAuthenticationFailed();
                            }
                        });

                biometricPrompt.authenticate(promptInfo, cryptoObject);
            } catch (Exception e) {
                deleteKeystoreAliasQuietly(alias);
                call.reject("Failed to create biometric credential: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void authenticate(PluginCall call) {
        String uid = call.getString("uid");
        String challenge = call.getString("challenge");
        String title = call.getString("title", "ফিঙ্গারপ্রিন্ট যাচাই");
        String subtitle = call.getString("subtitle", "নিরাপত্তা নিশ্চিত করতে ফোনের ফিঙ্গারপ্রিন্ট সেন্সরে আঙুল দিন");
        String negativeText = call.getString("negativeText", "পিন ব্যবহার করুন");

        if (uid == null || uid.isEmpty()) {
            call.reject("User UID is required");
            return;
        }
        if (challenge == null || challenge.isEmpty()) {
            call.reject("Server challenge is required");
            return;
        }

        BiometricManager biometricManager = BiometricManager.from(getContext());
        int canAuth = biometricManager.canAuthenticate(STRONG_AUTH);
        if (canAuth != BiometricManager.BIOMETRIC_SUCCESS) {
            JSObject ret = new JSObject();
            ret.put("verified", false);
            ret.put("unsupported", true);
            ret.put("message", getUnavailableReasonBn(canAuth));
            call.resolve(ret);
            return;
        }

        String alias = getStoredKeyAlias(uid);
        if (alias == null || alias.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("verified", false);
            ret.put("noCredential", true);
            ret.put("message", "এই ডিভাইসে এখনও ফিঙ্গারপ্রিন্ট সক্রিয় করা হয়নি। ৪ সংখ্যার পিন ব্যবহার করুন।");
            call.resolve(ret);
            return;
        }

        if (!(getBridge().getActivity() instanceof FragmentActivity)) {
            call.reject("BiometricPrompt requires FragmentActivity");
            return;
        }

        getBridge().getActivity().runOnUiThread(() -> {
            try {
                KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
                keyStore.load(null);
                if (!keyStore.containsAlias(alias)) {
                    clearStoredKeyAlias(uid);
                    JSObject ret = new JSObject();
                    ret.put("verified", false);
                    ret.put("noCredential", true);
                    ret.put("message", "এই ডিভাইসের ফিঙ্গারপ্রিন্ট কী পাওয়া যায়নি। ৪ সংখ্যার পিন ব্যবহার করুন।");
                    call.resolve(ret);
                    return;
                }

                PrivateKey privateKey = (PrivateKey) keyStore.getKey(alias, null);
                if (privateKey == null) {
                    deleteKeystoreAliasQuietly(alias);
                    clearStoredKeyAlias(uid);
                    JSObject ret = new JSObject();
                    ret.put("verified", false);
                    ret.put("noCredential", true);
                    ret.put("message", "বায়োমেট্রিক কী পাওয়া যায়নি। ৪ সংখ্যার পিন ব্যবহার করুন।");
                    call.resolve(ret);
                    return;
                }

                Signature signature = Signature.getInstance("SHA256withECDSA");
                try {
                    signature.initSign(privateKey);
                } catch (KeyPermanentlyInvalidatedException invalidated) {
                    deleteKeystoreAliasQuietly(alias);
                    clearStoredKeyAlias(uid);
                    JSObject ret = new JSObject();
                    ret.put("verified", false);
                    ret.put("invalidated", true);
                    ret.put("noCredential", true);
                    ret.put("message", "ফোনের ফিঙ্গারপ্রিন্ট পরিবর্তন হওয়ায় নিরাপত্তা কী রিসেট হয়েছে। পিন দিয়ে প্রবেশ করলে আবার সক্রিয় করা যাবে।");
                    call.resolve(ret);
                    return;
                }

                BiometricPrompt.CryptoObject cryptoObject = new BiometricPrompt.CryptoObject(signature);

                BiometricPrompt.PromptInfo promptInfo = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle(title)
                        .setSubtitle(subtitle)
                        .setNegativeButtonText(negativeText)
                        .setAllowedAuthenticators(STRONG_AUTH)
                        .build();

                BiometricPrompt biometricPrompt = new BiometricPrompt(
                        (FragmentActivity) getBridge().getActivity(),
                        ContextCompat.getMainExecutor(getContext()),
                        new BiometricPrompt.AuthenticationCallback() {
                            @Override
                            public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                                super.onAuthenticationError(errorCode, errString);
                                boolean cancelled = errorCode == BiometricPrompt.ERROR_USER_CANCELED
                                        || errorCode == BiometricPrompt.ERROR_NEGATIVE_BUTTON
                                        || errorCode == BiometricPrompt.ERROR_CANCELED;
                                JSObject errRet = new JSObject();
                                errRet.put("verified", false);
                                errRet.put("cancelled", cancelled);
                                errRet.put("errorCode", errorCode);
                                errRet.put("message", cancelled
                                        ? "ফিঙ্গারপ্রিন্ট যাচাই বাতিল করা হয়েছে। অনুগ্রহ করে ৪ সংখ্যার পিন দিন।"
                                        : "ফিঙ্গারপ্রিন্ট যাচাই ব্যর্থ হয়েছে (" + errString + ")। অনুগ্রহ করে ৪ সংখ্যার পিন দিন।");
                                call.resolve(errRet);
                            }

                            @Override
                            public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                                super.onAuthenticationSucceeded(result);
                                try {
                                    BiometricPrompt.CryptoObject resultCrypto = result.getCryptoObject();
                                    if (resultCrypto != null && resultCrypto.getSignature() != null) {
                                        Signature sig = resultCrypto.getSignature();
                                        sig.update(challenge.getBytes(StandardCharsets.UTF_8));
                                        byte[] signedBytes = sig.sign();
                                        String signatureBase64 = Base64.encodeToString(signedBytes, Base64.NO_WRAP);

                                        JSObject ret = new JSObject();
                                        ret.put("verified", true);
                                        ret.put("credentialId", alias);
                                        ret.put("signature", signatureBase64);
                                        ret.put("challenge", challenge);
                                        call.resolve(ret);
                                    } else {
                                        JSObject errRet = new JSObject();
                                        errRet.put("verified", false);
                                        errRet.put("message", "বায়োমেট্রিক স্বাক্ষর পাওয়া যায়নি। ৪ সংখ্যার পিন ব্যবহার করুন।");
                                        call.resolve(errRet);
                                    }
                                } catch (Exception e) {
                                    call.reject("Signature signing error: " + e.getMessage());
                                }
                            }

                            @Override
                            public void onAuthenticationFailed() {
                                super.onAuthenticationFailed();
                            }
                        });

                biometricPrompt.authenticate(promptInfo, cryptoObject);
            } catch (Exception e) {
                call.reject("Biometric authentication error: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void removeCredential(PluginCall call) {
        String uid = call.getString("uid");
        String requestedCredId = call.getString("credentialId");
        try {
            if (uid != null && !uid.isEmpty()) {
                String alias = getStoredKeyAlias(uid);
                if (requestedCredId != null && !requestedCredId.isEmpty()) {
                    deleteKeystoreAliasQuietly(requestedCredId);
                    if (requestedCredId.equals(alias)) {
                        clearStoredKeyAlias(uid);
                    }
                } else {
                    if (alias != null) {
                        deleteKeystoreAliasQuietly(alias);
                    }
                    clearStoredKeyAlias(uid);
                }
            }
            JSObject ret = new JSObject();
            ret.put("success", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to remove credential: " + e.getMessage());
        }
    }
}

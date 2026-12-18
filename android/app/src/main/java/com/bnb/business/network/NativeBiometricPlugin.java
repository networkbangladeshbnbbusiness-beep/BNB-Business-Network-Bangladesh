package com.bnb.business.network;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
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
import java.util.Base64;
import java.util.UUID;

@CapacitorPlugin(name = "NativeBiometric")
public class NativeBiometricPlugin extends Plugin {
    private static final String KEYSTORE_ALIAS_PREFIX = "BNB_BIOMETRIC_KEY_";
    private static final String PREF_NAME = "bnb_native_bio_prefs";

    private String getStoredKeyAlias(String uid) {
        if (uid == null || uid.isEmpty()) return null;
        SharedPreferences prefs = getContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
        return prefs.getString("alias_" + uid, null);
    }

    private void storeKeyAlias(String uid, String alias) {
        if (uid == null || uid.isEmpty()) return;
        SharedPreferences prefs = getContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
        prefs.edit().putString("alias_" + uid, alias).apply();
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            BiometricManager biometricManager = BiometricManager.from(getContext());
            int canAuth = biometricManager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.BIOMETRIC_WEAK);
            boolean available = (canAuth == BiometricManager.BIOMETRIC_SUCCESS);
            ret.put("available", available);
            ret.put("status", canAuth);
            call.resolve(ret);
        } catch (Exception e) {
            ret.put("available", false);
            ret.put("error", e.getMessage());
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void createCredential(PluginCall call) {
        String uid = call.getString("uid");
        if (uid == null || uid.isEmpty()) {
            call.reject("User UID is required");
            return;
        }

        try {
            String alias = KEYSTORE_ALIAS_PREFIX + UUID.randomUUID().toString();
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

            storeKeyAlias(uid, alias);

            PublicKey publicKey = keyPair.getPublic();
            String pubKeyBase64 = "";
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                pubKeyBase64 = Base64.getEncoder().encodeToString(publicKey.getEncoded());
            }

            JSObject ret = new JSObject();
            ret.put("success", true);
            ret.put("credentialId", alias);
            ret.put("publicKey", pubKeyBase64);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to create biometric credential: " + e.getMessage());
        }
    }

    @PluginMethod
    public void authenticate(PluginCall call) {
        String uid = call.getString("uid");
        String challenge = call.getString("challenge");
        String title = call.getString("title", "ফিঙ্গারপ্রিন্ট যাচাই");
        String subtitle = call.getString("subtitle", "নিরাপত্তা নিশ্চিত করতে আপনার আঙুল স্ক্যান করুন");
        String negativeText = call.getString("negativeText", "পিন ব্যবহার করুন");

        if (uid == null || uid.isEmpty()) {
            call.reject("User UID is required");
            return;
        }

        String alias = getStoredKeyAlias(uid);
        if (alias == null) {
            call.reject("No biometric credential enrolled for this user");
            return;
        }

        getBridge().getActivity().runOnUiThread(() -> {
            try {
                KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
                keyStore.load(null);
                PrivateKey privateKey = (PrivateKey) keyStore.getKey(alias, null);

                if (privateKey == null) {
                    call.reject("Biometric key not found in Keystore");
                    return;
                }

                Signature signature = Signature.getInstance("SHA256withECDSA");
                signature.initSign(privateKey);

                BiometricPrompt.CryptoObject cryptoObject = new BiometricPrompt.CryptoObject(signature);

                BiometricPrompt.PromptInfo promptInfo = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle(title)
                        .setSubtitle(subtitle)
                        .setNegativeButtonText(negativeText)
                        .build();

                BiometricPrompt biometricPrompt = new BiometricPrompt(
                        (FragmentActivity) getBridge().getActivity(),
                        ContextCompat.getMainExecutor(getContext()),
                        new BiometricPrompt.AuthenticationCallback() {
                            @Override
                            public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                                super.onAuthenticationError(errorCode, errString);
                                JSObject errRet = new JSObject();
                                errRet.put("verified", false);
                                errRet.put("cancelled", errorCode == BiometricPrompt.ERROR_USER_CANCELED || errorCode == BiometricPrompt.ERROR_NEGATIVE_BUTTON);
                                errRet.put("message", errString.toString());
                                call.resolve(errRet);
                            }

                            @Override
                            public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                                super.onAuthenticationSucceeded(result);
                                try {
                                    BiometricPrompt.CryptoObject resultCrypto = result.getCryptoObject();
                                    if (resultCrypto != null && resultCrypto.getSignature() != null) {
                                        Signature sig = resultCrypto.getSignature();
                                        byte[] challengeBytes = (challenge != null ? challenge : "bnb_default_challenge").getBytes(StandardCharsets.UTF_8);
                                        sig.update(challengeBytes);
                                        byte[] signedBytes = sig.sign();

                                        String signatureBase64 = "";
                                        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                                            signatureBase64 = Base64.getEncoder().encodeToString(signedBytes);
                                        }

                                        JSObject ret = new JSObject();
                                        ret.put("verified", true);
                                        ret.put("credentialId", alias);
                                        ret.put("signature", signatureBase64);
                                        ret.put("challenge", challenge);
                                        call.resolve(ret);
                                    } else {
                                        call.reject("Crypto signature object missing");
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
        try {
            if (uid != null && !uid.isEmpty()) {
                String alias = getStoredKeyAlias(uid);
                if (alias != null) {
                    KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
                    keyStore.load(null);
                    if (keyStore.containsAlias(alias)) {
                        keyStore.deleteEntry(alias);
                    }
                    SharedPreferences prefs = getContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
                    prefs.edit().remove("alias_" + uid).apply();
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

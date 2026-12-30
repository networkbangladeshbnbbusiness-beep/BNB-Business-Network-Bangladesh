package com.bnb.business.network;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import com.google.android.gms.tasks.CancellationTokenSource;

@CapacitorPlugin(
    name = "NativeGps",
    permissions = {
        @Permission(
            alias = "location",
            strings = {
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
            }
        )
    }
)
public class NativeGpsPlugin extends Plugin {

    private FusedLocationProviderClient fusedLocationClient;

    @Override
    public void load() {
        super.load();
        fusedLocationClient = LocationServices.getFusedLocationProviderClient(getContext());
    }

    private boolean isLocationServiceEnabled() {
        Context ctx = getContext();
        if (ctx == null) return false;
        LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return false;
        boolean gpsEnabled = false;
        boolean networkEnabled = false;
        try {
            gpsEnabled = lm.isProviderEnabled(LocationManager.GPS_PROVIDER);
        } catch (Exception ignored) {}
        try {
            networkEnabled = lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
        } catch (Exception ignored) {}
        if (gpsEnabled || networkEnabled) {
            return true;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try {
                return lm.isLocationEnabled();
            } catch (Exception ignored) {}
        }
        try {
            int mode = Settings.Secure.getInt(ctx.getContentResolver(), Settings.Secure.LOCATION_MODE);
            return mode != Settings.Secure.LOCATION_MODE_OFF;
        } catch (Exception ignored) {}
        return false;
    }

    private boolean hasLocationPermissionGranted() {
        Context ctx = getContext();
        if (ctx == null) return false;
        boolean fine = ActivityCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean coarse = ActivityCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        return fine || coarse;
    }

    private JSObject buildStatusObject() {
        Context ctx = getContext();
        LocationManager lm = ctx != null ? (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE) : null;
        boolean gpsProvider = false;
        boolean networkProvider = false;
        if (lm != null) {
            try { gpsProvider = lm.isProviderEnabled(LocationManager.GPS_PROVIDER); } catch (Exception ignored) {}
            try { networkProvider = lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER); } catch (Exception ignored) {}
        }

        boolean fine = ctx != null && ActivityCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean coarse = ctx != null && ActivityCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean granted = fine || coarse;
        boolean gpsOn = isLocationServiceEnabled();
        String permStateStr = granted ? "granted" : "prompt";
        boolean permanentlyDenied = false;

        if (!granted) {
            PermissionState capPerm = getPermissionState("location");
            if (capPerm != null && "denied".equalsIgnoreCase(capPerm.toString())) {
                permStateStr = "denied";
                if (getActivity() != null) {
                    boolean showFine = ActivityCompat.shouldShowRequestPermissionRationale(getActivity(), Manifest.permission.ACCESS_FINE_LOCATION);
                    boolean showCoarse = ActivityCompat.shouldShowRequestPermissionRationale(getActivity(), Manifest.permission.ACCESS_COARSE_LOCATION);
                    permanentlyDenied = !showFine && !showCoarse;
                }
            }
        }

        JSObject ret = new JSObject();
        ret.put("gpsEnabled", gpsOn);
        ret.put("gpsProviderEnabled", gpsProvider);
        ret.put("networkProviderEnabled", networkProvider);
        ret.put("finePermissionGranted", fine);
        ret.put("coarsePermissionGranted", coarse);
        ret.put("permissionGranted", granted);
        ret.put("permissionState", permStateStr);
        ret.put("permanentlyDenied", permanentlyDenied);
        return ret;
    }

    @PluginMethod
    public void checkStatus(PluginCall call) {
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void getDeviceInfo(PluginCall call) {
        Context ctx = getContext();
        String manufacturer = Build.MANUFACTURER != null ? Build.MANUFACTURER.trim() : "";
        String model = Build.MODEL != null ? Build.MODEL.trim() : "";
        String brand = Build.BRAND != null ? Build.BRAND.trim() : "";
        String deviceCode = Build.DEVICE != null ? Build.DEVICE.trim() : "";
        String product = Build.PRODUCT != null ? Build.PRODUCT.trim() : "";
        String release = Build.VERSION.RELEASE != null ? Build.VERSION.RELEASE.trim() : "";

        String customName = "";
        if (ctx != null) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N_MR1) {
                    String globalName = Settings.Global.getString(ctx.getContentResolver(), Settings.Global.DEVICE_NAME);
                    if (globalName != null && !globalName.trim().isEmpty()) {
                        customName = globalName.trim();
                    }
                }
            } catch (Exception ignored) {}
            if (customName.isEmpty()) {
                try {
                    String btName = Settings.Secure.getString(ctx.getContentResolver(), "bluetooth_name");
                    if (btName != null && !btName.trim().isEmpty()) {
                        customName = btName.trim();
                    }
                } catch (Exception ignored) {}
            }
        }

        // Ignore customName when OEM merely echoed the raw hardware model code (e.g., "V2239")
        String meaningfulCustomName = (!customName.isEmpty()
            && !customName.equalsIgnoreCase(model)
            && !customName.equalsIgnoreCase(deviceCode))
            ? customName
            : "";

        String capManufacturer = manufacturer.isEmpty()
            ? ""
            : manufacturer.substring(0, 1).toUpperCase() + manufacturer.substring(1);
        String capBrand = brand.isEmpty()
            ? capManufacturer
            : brand.substring(0, 1).toUpperCase() + brand.substring(1);

        String displayName;
        if (!meaningfulCustomName.isEmpty()) {
            displayName = meaningfulCustomName;
        } else if (!capManufacturer.isEmpty() && !model.isEmpty()) {
            displayName = model.toLowerCase().startsWith(capManufacturer.toLowerCase())
                ? model
                : (capManufacturer + " " + model);
        } else if (!model.isEmpty()) {
            displayName = model;
        } else if (!capBrand.isEmpty()) {
            displayName = capBrand;
        } else {
            displayName = "Android Smartphone";
        }

        JSObject ret = new JSObject();
        ret.put("manufacturer", capManufacturer);
        ret.put("brand", capBrand);
        ret.put("model", model.isEmpty() ? displayName : model);
        ret.put("rawModel", model);
        ret.put("device", deviceCode);
        ret.put("product", product);
        ret.put("customDeviceName", meaningfulCustomName);
        ret.put("deviceName", displayName);
        ret.put("androidVersion", release.isEmpty() ? "Android" : ("Android " + release));
        call.resolve(ret);
    }

    @PluginMethod
    public void requestLocationPermission(PluginCall call) {
        if (hasLocationPermissionGranted()) {
            call.resolve(buildStatusObject());
            return;
        }
        requestPermissionForAlias("location", call, "locationPermsCallback");
    }

    @PermissionCallback
    private void locationPermsCallback(PluginCall call) {
        JSObject status = buildStatusObject();
        boolean granted = hasLocationPermissionGranted();
        if (!granted && getActivity() != null) {
            boolean shouldShowFine = ActivityCompat.shouldShowRequestPermissionRationale(getActivity(), Manifest.permission.ACCESS_FINE_LOCATION);
            boolean shouldShowCoarse = ActivityCompat.shouldShowRequestPermissionRationale(getActivity(), Manifest.permission.ACCESS_COARSE_LOCATION);
            status.put("permanentlyDenied", !shouldShowFine && !shouldShowCoarse);
        } else {
            status.put("permanentlyDenied", false);
        }
        call.resolve(status);
    }

    @PluginMethod
    public void openLocationSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject res = new JSObject();
            res.put("opened", true);
            call.resolve(res);
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
                JSObject res = new JSObject();
                res.put("opened", true);
                call.resolve(res);
            } catch (Exception e2) {
                call.reject("LOCATION_SETTINGS_OPEN_FAILED", e2);
            }
        }
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            Uri uri = Uri.fromParts("package", getContext().getPackageName(), null);
            intent.setData(uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject res = new JSObject();
            res.put("opened", true);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("APP_SETTINGS_OPEN_FAILED", e);
        }
    }

    @PluginMethod
    public void getCurrentLocation(PluginCall call) {
        if (!isLocationServiceEnabled()) {
            call.reject("GPS_DISABLED", "GPS_DISABLED");
            return;
        }
        if (!hasLocationPermissionGranted()) {
            call.reject("PERMISSION_DENIED", "PERMISSION_DENIED");
            return;
        }

        Context ctx = getContext();
        if (ctx == null) {
            call.reject("LOCATION_UNAVAILABLE", "LOCATION_UNAVAILABLE");
            return;
        }

        boolean hasPlayServices = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(ctx) == ConnectionResult.SUCCESS;

        if (hasPlayServices && fusedLocationClient != null) {
            fetchViaFusedLocation(call);
        } else {
            fetchViaAndroidLocationManager(call);
        }
    }

    private void resolveLocation(@NonNull PluginCall call, @NonNull Location loc, @NonNull String source) {
        JSObject ret = new JSObject();
        ret.put("latitude", loc.getLatitude());
        ret.put("longitude", loc.getLongitude());
        ret.put("accuracy", loc.hasAccuracy() ? loc.getAccuracy() : 25.0);
        ret.put("altitude", loc.hasAltitude() ? loc.getAltitude() : null);
        ret.put("speed", loc.hasSpeed() ? loc.getSpeed() : null);
        ret.put("timestamp", loc.getTime() > 0 ? loc.getTime() : System.currentTimeMillis());
        ret.put("provider", source);
        ret.put("isRealGPS", true);
        call.resolve(ret);
    }

    @SuppressWarnings("MissingPermission")
    private void fetchViaFusedLocation(PluginCall call) {
        if (!hasLocationPermissionGranted()) {
            call.reject("PERMISSION_DENIED", "PERMISSION_DENIED");
            return;
        }

        try {
            final Handler mainHandler = new Handler(Looper.getMainLooper());
            final boolean[] resolved = {false};
            final Location[] bestLocation = {null};

            LocationRequest request = new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 1000L)
                .setMinUpdateIntervalMillis(500L)
                .setWaitForAccurateLocation(true)
                .setMaxUpdateDelayMillis(1500L)
                .build();

            final LocationCallback callback = new LocationCallback() {
                @Override
                public void onLocationResult(@NonNull LocationResult result) {
                    if (resolved[0]) return;
                    for (Location loc : result.getLocations()) {
                        if (loc == null) continue;
                        if (bestLocation[0] == null || loc.getAccuracy() < bestLocation[0].getAccuracy()) {
                            bestLocation[0] = loc;
                        }
                        // Exact satellite lock achieved (<= 25 meters accuracy)
                        if (loc.hasAccuracy() && loc.getAccuracy() <= 25.0f) {
                            resolved[0] = true;
                            try { fusedLocationClient.removeLocationUpdates(this); } catch (Exception ignored) {}
                            resolveLocation(call, loc, "fused_satellite_exact");
                            return;
                        }
                    }
                }
            };

            fusedLocationClient.requestLocationUpdates(request, callback, Looper.getMainLooper())
                .addOnFailureListener(err -> {
                    if (resolved[0]) return;
                    resolved[0] = true;
                    fetchViaFusedSingleShot(call);
                });

            // Wait up to 9 seconds for satellite lock, then return the sharpest reading collected
            mainHandler.postDelayed(() -> {
                if (resolved[0]) return;
                resolved[0] = true;
                try { fusedLocationClient.removeLocationUpdates(callback); } catch (Exception ignored) {}
                if (bestLocation[0] != null) {
                    resolveLocation(call, bestLocation[0], "fused_high_accuracy");
                } else {
                    fetchViaFusedSingleShot(call);
                }
            }, 9000L);
        } catch (SecurityException se) {
            if (!hasLocationPermissionGranted()) {
                call.reject("PERMISSION_DENIED", "PERMISSION_DENIED");
            } else {
                fetchViaAndroidLocationManager(call);
            }
        } catch (Exception e) {
            fetchViaAndroidLocationManager(call);
        }
    }

    @SuppressWarnings("MissingPermission")
    private void fetchViaFusedSingleShot(PluginCall call) {
        try {
            final CancellationTokenSource cts = new CancellationTokenSource();
            final Handler timeoutHandler = new Handler(Looper.getMainLooper());
            final Runnable cancelTask = () -> {
                try { cts.cancel(); } catch (Exception ignored) {}
            };
            timeoutHandler.postDelayed(cancelTask, 7000L);

            fusedLocationClient
                .getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, cts.getToken())
                .addOnSuccessListener(location -> {
                    timeoutHandler.removeCallbacks(cancelTask);
                    if (location != null) {
                        resolveLocation(call, location, "fused_high_accuracy");
                        return;
                    }
                    fusedLocationClient.getLastLocation()
                        .addOnSuccessListener(lastLoc -> {
                            if (lastLoc != null) {
                                resolveLocation(call, lastLoc, "fused_last_known");
                            } else {
                                fetchViaAndroidLocationManager(call);
                            }
                        })
                        .addOnFailureListener(err -> fetchViaAndroidLocationManager(call));
                })
                .addOnFailureListener(err -> {
                    timeoutHandler.removeCallbacks(cancelTask);
                    fetchViaAndroidLocationManager(call);
                });
        } catch (Exception e) {
            fetchViaAndroidLocationManager(call);
        }
    }

    @SuppressWarnings("MissingPermission")
    private void fetchViaAndroidLocationManager(PluginCall call) {
        if (!hasLocationPermissionGranted()) {
            call.reject("PERMISSION_DENIED", "PERMISSION_DENIED");
            return;
        }

        Context ctx = getContext();
        LocationManager lm = ctx != null ? (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE) : null;
        if (lm == null) {
            call.reject("LOCATION_UNAVAILABLE", "LOCATION_UNAVAILABLE");
            return;
        }

        try {
            boolean gpsOn = lm.isProviderEnabled(LocationManager.GPS_PROVIDER);
            boolean netOn = lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
            if (!gpsOn && !netOn) {
                call.reject("GPS_DISABLED", "GPS_DISABLED");
                return;
            }

            final Handler handler = new Handler(Looper.getMainLooper());
            final boolean[] finished = {false};
            final Location[] bestLocation = {null};

            final LocationListener listener = new LocationListener() {
                @Override
                public void onLocationChanged(@NonNull Location location) {
                    if (finished[0]) return;
                    if (bestLocation[0] == null || location.getAccuracy() < bestLocation[0].getAccuracy()) {
                        bestLocation[0] = location;
                    }
                    boolean isExactGps = LocationManager.GPS_PROVIDER.equals(location.getProvider()) &&
                        (!location.hasAccuracy() || location.getAccuracy() <= 30.0f);
                    boolean isSharp = location.hasAccuracy() && location.getAccuracy() <= 25.0f;
                    if (isExactGps || isSharp) {
                        finished[0] = true;
                        try { lm.removeUpdates(this); } catch (Exception ignored) {}
                        resolveLocation(call, location, "native_gps_exact");
                    }
                }

                @Override
                public void onStatusChanged(String p, int status, Bundle extras) {}

                @Override
                public void onProviderEnabled(@NonNull String p) {}

                @Override
                public void onProviderDisabled(@NonNull String p) {}
            };

            handler.post(() -> {
                try {
                    if (gpsOn) {
                        lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 500L, 0f, listener, Looper.getMainLooper());
                    }
                    if (netOn) {
                        lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 500L, 0f, listener, Looper.getMainLooper());
                    }
                } catch (Exception e) {
                    if (!finished[0]) {
                        finished[0] = true;
                        call.reject("LOCATION_UNAVAILABLE", "LOCATION_UNAVAILABLE");
                    }
                }
            });

            handler.postDelayed(() -> {
                if (finished[0]) return;
                finished[0] = true;
                try { lm.removeUpdates(listener); } catch (Exception ignored) {}
                if (bestLocation[0] != null) {
                    resolveLocation(call, bestLocation[0], "native_" + bestLocation[0].getProvider());
                    return;
                }
                Location lastGps = null;
                Location lastNet = null;
                try { lastGps = lm.getLastKnownLocation(LocationManager.GPS_PROVIDER); } catch (Exception ignored) {}
                try { lastNet = lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER); } catch (Exception ignored) {}
                Location best = lastGps != null ? lastGps : lastNet;
                if (best != null) {
                    resolveLocation(call, best, "native_last_known");
                } else {
                    call.reject("TIMEOUT", "LOCATION_TIMEOUT");
                }
            }, 9000L);
        } catch (SecurityException se) {
            call.reject("PERMISSION_DENIED", "PERMISSION_DENIED");
        } catch (Exception e) {
            call.reject("LOCATION_UNAVAILABLE", "LOCATION_UNAVAILABLE");
        }
    }
}

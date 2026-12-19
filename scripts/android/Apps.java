package dev.hitools.device;

import android.app.usage.StorageStats;
import android.app.usage.StorageStatsManager;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.os.Looper;
import android.os.UserHandle;
import android.util.Base64;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.security.MessageDigest;
import java.util.Collections;
import java.util.List;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONObject;

/** One read-only inventory request, run as the adb shell user. No service or installed APK. */
@SuppressWarnings("deprecation")
public final class Apps {
    public static void main(String[] args) throws Exception {
        int user = Integer.parseInt(args[0]);
        String filter = args[1];
        // Only the desktop holds cached images. A blank line ends its list of known revisions.
        Set<String> known = new HashSet<>();
        BufferedReader input = new BufferedReader(new InputStreamReader(System.in, "UTF-8"));
        for (String key; (key = input.readLine()) != null && !key.isEmpty();) known.add(key);
        Looper.prepareMainLooper();
        Class<?> thread = Class.forName("android.app.ActivityThread");
        Object host = thread.getMethod("systemMain").invoke(null);
        Context system = (Context) thread.getMethod("getSystemContext").invoke(host);
        UserHandle handle = (UserHandle) UserHandle.class.getMethod("of", int.class).invoke(null, user);
        Context context = (Context) Context.class.getMethod("createPackageContextAsUser",
                String.class, int.class, UserHandle.class).invoke(system, "com.android.shell", 0, handle);
        PackageManager pm = context.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28
                ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        List<PackageInfo> packages = filter.equals("all") || filter.equals("user")
                ? pm.getInstalledPackages(flags) : Collections.singletonList(pm.getPackageInfo(filter, flags));
        android.content.res.Configuration config = context.getResources().getConfiguration();
        String resources = config.getLocales().toLanguageTags() + ":" + config.densityDpi + ":" + config.uiMode;
        boolean sentDefault = false;
        for (PackageInfo pkg : packages) {
            ApplicationInfo app = pkg.applicationInfo;
            if (app == null) continue;
            boolean builtIn = (app.flags & ApplicationInfo.FLAG_SYSTEM) != 0;
            if (builtIn && filter.equals("user")) continue;
            JSONObject row = new JSONObject();
            row.put("id", pkg.packageName);
            long apkSize = app.sourceDir == null ? 0 : new File(app.sourceDir).length();
            long version = Build.VERSION.SDK_INT >= 28 ? pkg.getLongVersionCode() : pkg.versionCode;
            String key = pkg.packageName + ":" + version + ":" + pkg.firstInstallTime + ":" + pkg.lastUpdateTime
                    + ":" + apkSize + ":" + app.enabled + ":" + resources;
            row.put("key", key);
            boolean hit = known.contains(key);
            if (!hit) {
                metadata(row, pkg, app, builtIn, apkSize);
                try {
                    row.put("label", app.labelRes == 0 && app.nonLocalizedLabel == null
                            ? pkg.packageName : app.loadLabel(pm).toString());
                    if (app.icon == 0) {
                        if (!sentDefault) {
                            System.out.println("DEFAULT " + icon(pm.getDefaultActivityIcon()));
                            sentDefault = true;
                        }
                        row.put("icon", "*");
                    } else {
                        row.put("icon", icon(app.loadIcon(pm)));
                    }
                } catch (RuntimeException ignored) {
                    // A missing resource must not prevent reading other apps. Retry on the next scan.
                }
            }
            if (Build.VERSION.SDK_INT >= 26) {
                try {
                    StorageStats stats = context.getSystemService(StorageStatsManager.class)
                            .queryStatsForPackage(app.storageUuid, pkg.packageName, handle);
                    row.put("appSize", stats.getAppBytes());
                    // Android includes cache in dataBytes. Report disjoint sizes.
                    row.put("dataSize", Math.max(0, stats.getDataBytes() - stats.getCacheBytes()));
                    row.put("cacheSize", stats.getCacheBytes());
                } catch (Exception ignored) {}
            }
            System.out.println((hit ? "HIT " : "APP ") + row);
        }
        System.out.println("END " + user);
        System.out.flush();
        // app_process can otherwise wait for Android framework threads long after the last row.
        System.exit(0);
    }

    private static void metadata(JSONObject row, PackageInfo pkg, ApplicationInfo app,
                                 boolean builtIn, long apkSize) throws Exception {
        row.put("system", builtIn);
        row.put("enabled", app.enabled);
        row.put("version", pkg.versionName == null ? String.valueOf(pkg.versionCode) : pkg.versionName);
        row.put("installed", pkg.firstInstallTime);
        row.put("updated", pkg.lastUpdateTime);
        row.put("minSdk", app.minSdkVersion);
        row.put("targetSdk", app.targetSdkVersion);
        if (apkSize > 0) row.put("apkSize", apkSize);
        Signature[] signatures = Build.VERSION.SDK_INT >= 28 && pkg.signingInfo != null
                ? pkg.signingInfo.getApkContentsSigners() : pkg.signatures;
        if (signatures != null && signatures.length > 0) {
            byte[] digest = MessageDigest.getInstance("MD5").digest(signatures[0].toByteArray());
            StringBuilder hex = new StringBuilder();
            for (byte b : digest) hex.append(Integer.toHexString((b & 255) | 256).substring(1));
            row.put("signature", hex.toString());
        }
    }

    private static String icon(Drawable image) {
        Bitmap bitmap = Bitmap.createBitmap(96, 96, Bitmap.Config.ARGB_8888);
        try {
            image.setBounds(0, 0, 96, 96);
            image.draw(new Canvas(bitmap));
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, bytes);
            return Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
        } finally {
            bitmap.recycle();
        }
    }
}

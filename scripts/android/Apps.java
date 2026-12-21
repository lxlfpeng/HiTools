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
import android.system.Os;
import android.system.OsConstants;
import android.system.StructStat;
import android.util.Base64;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/** Read-only package service. The owning ADB shell is its only transport and lifetime. */
@SuppressWarnings("deprecation")
public final class Apps {
    public static void main(String[] args) throws Exception {
        Looper.prepareMainLooper();
        Class<?> thread = Class.forName("android.app.ActivityThread");
        Object host = thread.getMethod("systemMain").invoke(null);
        Context system = (Context) thread.getMethod("getSystemContext").invoke(host);
        BufferedReader input = new BufferedReader(new InputStreamReader(System.in, "UTF-8"));
        try {
            // Each request has a user/filter header, known revision keys and a blank terminator.
            for (String header; (header = input.readLine()) != null;) {
                String[] request = header.split(" ", 2);
                int user = Integer.parseInt(request[0]);
                Set<String> known = new HashSet<>();
                for (String key; (key = input.readLine()) != null && !key.isEmpty();) known.add(key);
                try {
                    inventory(system, user, request[1], known);
                    System.out.println("END " + user);
                } catch (Exception error) {
                    System.out.println("ERROR " + user);
                }
                System.out.flush();
            }
        } finally {
            // Framework threads may otherwise outlive the ADB connection.
            System.exit(0);
        }
    }

    private static void inventory(Context system, int user, String filter, Set<String> known) throws Exception {
        UserHandle handle = (UserHandle) UserHandle.class.getMethod("of", int.class).invoke(null, user);
        Context context = (Context) Context.class.getMethod("createPackageContextAsUser",
                String.class, int.class, UserHandle.class).invoke(system, "com.android.shell", 0, handle);
        prepareProcessName(context);
        PackageManager pm = context.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28
                ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        boolean list = filter.equals("all") || filter.equals("user");
        List<PackageInfo> packages = list
                ? pm.getInstalledPackages(flags) : Collections.singletonList(pm.getPackageInfo(filter, flags));
        freezeSnapshot(context, user);
        android.content.res.Configuration config = context.getResources().getConfiguration();
        String resources = "v2:" + config.getLocales().toLanguageTags() + ":" + config.densityDpi + ":" + config.uiMode;
        Icons icons = new Icons(pm);
        File dir = cacheDirectory(user);
        Set<String> installed = new HashSet<>();
        for (PackageInfo pkg : packages) {
            ApplicationInfo app = pkg.applicationInfo;
            if (app == null) continue;
            String fileName = pkg.packageName + ".json";
            installed.add(fileName);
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
                if (pkg.packageName.matches("[a-zA-Z0-9_.]+")) {
                    loadIcon(icons, app, row, dir == null ? null : new File(dir, fileName), key);
                }
            }
            // Owner inventories use one diskstats snapshot on the desktop. The snapshot
            // has no user IDs, so never apply it to another Android profile.
            if ((!list || user != 0 || known.contains("usage " + pkg.packageName))
                    && Build.VERSION.SDK_INT >= 26) {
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
        if (list && dir != null) {
            File[] files = dir.listFiles();
            if (files != null) for (File file : files) {
                if (file.getName().endsWith(".json") && !installed.contains(file.getName())) file.delete();
            }
        }
    }

    // Read a fresh, user-scoped snapshot even when every icon is a cache hit.
    // Leave out the header on unsupported ROMs so the host can use dumpsys.
    private static void freezeSnapshot(Context context, int user) {
        try {
            Class<?> type = Class.forName("android.content.pm.OplusPackageManager");
            Object manager = type.getConstructor(Context.class).newInstance(context);
            Object result = type.getMethod("getOplusFreezedPackageList", int.class).invoke(manager, user);
            if (result instanceof List<?>) {
                System.out.println("FREEZE " + user + " " + new JSONArray((List<?>) result));
            }
        } catch (Exception | LinkageError ignored) {
            // Optional vendor API. Never interrupt the package inventory.
        }
    }

    private static void prepareProcessName(Context shell) {
        // Some MediaTek drawable caches dereference this process-local field even
        // in app_process, where systemMain() leaves it unset.
        try {
            Context current = (Context) Class.forName("android.app.ActivityThread")
                    .getMethod("currentApplication").invoke(null);
            if (current == null) return;
            ApplicationInfo info = current.getApplicationInfo();
            if (info.processName == null) {
                String name = shell.getApplicationInfo().processName;
                info.processName = name == null ? shell.getPackageName() : name;
            }
        } catch (Exception ignored) {
            // A restricted framework must still be able to list packages.
        }
    }

    private static final class Icons {
        final PackageManager pm;
        private String defaultImage;

        Icons(PackageManager pm) {
            this.pm = pm;
        }

        String read(ApplicationInfo app) throws Exception {
            if (app.icon == 0) return "*";
            try {
                String image = icon(app.loadIcon(pm));
                // loadIcon can silently substitute the same system icon for every APK.
                if (defaultImage == null) defaultImage = icon(pm.getDefaultActivityIcon());
                if (!image.equals(defaultImage)) return image;
            } catch (Exception ignored) {
                // Try the resource ID directly, bypassing launcher/theme substitution.
            }
            // Android assembles resources from the base APK and its installed splits.
            return icon(pm.getResourcesForApplication(app).getDrawable(app.icon, null));
        }
    }

    private static File cacheDirectory(int user) {
        File dir = new File("/data/local/tmp/hitools-icons-v2-" + user);
        try {
            // The shell starts with umask 077. Never follow a pre-existing directory link.
            dir.mkdir();
            StructStat stat = Os.lstat(dir.getPath());
            if (OsConstants.S_ISDIR(stat.st_mode) && stat.st_uid == Os.getuid()
                    && (stat.st_mode & 0077) == 0) return dir;
        } catch (Exception ignored) {
            // Devices with restricted access can serve icons without a disk cache.
        }
        return null;
    }

    private static void loadIcon(Icons icons, ApplicationInfo app, JSONObject row,
                                 File file, String key) {
        if (file != null && file.isFile()) try (FileInputStream in = new FileInputStream(file)) {
            long length = in.getChannel().size();
            if (length > 0 && length <= 256 * 1024) {
                byte[] bytes = new byte[(int) length];
                new DataInputStream(in).readFully(bytes);
                JSONObject cache = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
                if (key.equals(cache.getString("key"))) {
                    row.put("label", cache.getString("label"));
                    row.put("icon", cache.getString("icon"));
                    return;
                }
            }
        } catch (Exception ignored) {
            // A missing, stale or unreadable cache entry is rebuilt from the APK.
        }
        File temp = null;
        try {
            String label = app.labelRes == 0 && app.nonLocalizedLabel == null
                    ? app.packageName : app.loadLabel(icons.pm).toString();
            row.put("label", label);
            String image = icons.read(app);
            row.put("icon", image);
            if (file == null) return;
            JSONObject cache = new JSONObject().put("key", key).put("label", label).put("icon", image);
            temp = File.createTempFile("icon-", ".tmp", file.getParentFile());
            try (FileOutputStream out = new FileOutputStream(temp)) {
                out.write(cache.toString().getBytes(StandardCharsets.UTF_8));
            }
            if (temp.renameTo(file)) temp = null;
        } catch (Exception ignored) {
            // Cache writes and broken app resources must not abort the rest of the list.
        } finally {
            if (temp != null) temp.delete();
        }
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

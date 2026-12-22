package dev.hitools.device;

import java.io.File;
import java.lang.reflect.Method;
import java.nio.file.Files;

// Host-side check using android.jar for type resolution. No device or app install required.
public final class RevisionCheck {
    private static String revision(String... paths) throws Exception {
        Method method = Apps.class.getDeclaredMethod("splitRevision", String[].class);
        method.setAccessible(true);
        return (String) method.invoke(null, (Object) paths);
    }

    public static void main(String[] args) throws Exception {
        File split = File.createTempFile("split", ".apk");
        String path = split.getPath();
        try {
            if (!revision((String[]) null).isEmpty() || !revision().isEmpty())
                throw new AssertionError("A standalone APK should retain its existing key");
            String added = revision(path);
            if (added.isEmpty() || !added.equals(revision(path)))
                throw new AssertionError("Unstable split revision");
            String other = path + ".config.apk";
            if (added.equals(revision(other)) || added.equals(revision(path, other))
                    || !revision(path, other).equals(revision(other, path)))
                throw new AssertionError("The key should depend on the set of split paths");
            Files.write(split.toPath(), new byte[]{1, 2});
            String changed = revision(path);
            if (changed.equals(added)) throw new AssertionError("Split size change was ignored");
            if (!split.setLastModified(split.lastModified() + 10000) || changed.equals(revision(path)))
                throw new AssertionError("Split modification time change was ignored");
            System.out.println("Split APK revision checks passed");
        } finally {
            Files.deleteIfExists(split.toPath());
        }
    }
}

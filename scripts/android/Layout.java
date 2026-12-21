package dev.hitools.device;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.UiAutomation;
import android.graphics.Point;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Display;
import android.view.accessibility.AccessibilityNodeInfo;
import java.io.File;

/** One-shot ADB shell entry point. Use the device's own XML writer, without waitForIdle. */
@SuppressWarnings("deprecation")
public final class Layout {
    public static void main(String[] args) {
        Looper.prepareMainLooper();
        HandlerThread thread = new HandlerThread("HiToolsLayout");
        thread.start();
        int status = 1;
        try {
            // These shell APIs aren't exposed in android.jar. Unsupported ROMs use the CLI fallback.
            Class<?> connection = Class.forName("android.app.IUiAutomationConnection");
            Object link = Class.forName("android.app.UiAutomationConnection").getConstructor().newInstance();
            UiAutomation ui = UiAutomation.class.getConstructor(Looper.class, connection)
                    .newInstance(thread.getLooper(), link);
            UiAutomation.class.getMethod("connect", int.class)
                    .invoke(ui, UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
            try {
                dump(ui, new File(args[0]));
                status = 0;
            } finally {
                UiAutomation.class.getMethod("disconnect").invoke(ui);
            }
        } catch (Exception e) {
            e.printStackTrace(System.err);
        } finally {
            thread.quitSafely();
            System.exit(status);
        }
    }

    private static void dump(UiAutomation ui, File output) throws Exception {
        AccessibilityServiceInfo info = ui.getServiceInfo();
        info.flags |= AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
                | AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS;
        ui.setServiceInfo(info);

        Class<?> displays = Class.forName("android.hardware.display.DisplayManagerGlobal");
        Object manager = displays.getMethod("getInstance").invoke(null);
        Display display = (Display) displays.getMethod("getRealDisplay", int.class)
                .invoke(manager, Display.DEFAULT_DISPLAY);
        Point size = new Point();
        display.getRealSize(size);

        // Window transitions can briefly leave the active window without a root.
        AccessibilityNodeInfo root = ui.getRootInActiveWindow();
        for (int i = 0; root == null && i < 3; i++) {
            SystemClock.sleep(120);
            root = ui.getRootInActiveWindow();
        }
        if (root == null) throw new IllegalStateException("No active window");
        Class.forName("com.android.uiautomator.core.AccessibilityNodeInfoDumper")
                .getMethod("dumpWindowToFile", AccessibilityNodeInfo.class, File.class,
                        int.class, int.class, int.class)
                .invoke(null, root, output, display.getRotation(), size.x, size.y);
    }
}

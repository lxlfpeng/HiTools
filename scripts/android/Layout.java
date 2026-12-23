package dev.hitools.device;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.UiAutomation;
import android.content.res.FontScaleConverter;
import android.graphics.Point;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.util.DisplayMetrics;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Display;
import android.view.accessibility.AccessibilityNodeInfo;
import java.io.File;
import java.util.Locale;
import org.json.JSONObject;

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
                read(ui, args);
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

    private static void read(UiAutomation ui, String[] args) throws Exception {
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
        if ("style".equals(args[0])) {
            JSONObject result = new JSONObject();
            if (Build.VERSION.SDK_INT >= 30) {
                readStyle(root, args[1], display, args[2], result);
            }
            System.out.println(result);
            return;
        }
        File output = new File(args[0]);
        Class.forName("com.android.uiautomator.core.AccessibilityNodeInfoDumper")
                .getMethod("dumpWindowToFile", AccessibilityNodeInfo.class, File.class,
                        int.class, int.class, int.class)
                .invoke(null, root, output, display.getRotation(), size.x, size.y);
    }

    // Follow the original child indices, including any gaps for invisible nodes omitted by the dumper.
    private static void readStyle(AccessibilityNodeInfo node, String route, Display display,
                                  String scale, JSONObject out) throws Exception {
        String[] indices = route.split("[.]");
        for (int i = 1; i < indices.length; i++) {
            int index = Integer.parseInt(indices[i]);
            if (index >= node.getChildCount()) return;
            node = node.getChild(index);
            if (node == null) return;
        }
        if (node.isPassword() || !node.refreshWithExtraData(
                AccessibilityNodeInfo.EXTRA_DATA_RENDERING_INFO_KEY, new Bundle())) return;
        AccessibilityNodeInfo.ExtraRenderingInfo info = node.getExtraRenderingInfo();
        if (info == null || node.isPassword() || node.getText() == null) return;

        Rect bounds = new Rect();
        node.getBoundsInScreen(bounds);
        DisplayMetrics metrics = new DisplayMetrics();
        display.getRealMetrics(metrics);
        if (!bounds.intersect(0, 0, metrics.widthPixels, metrics.heightPixels)) return;
        out.put("bounds", bounds.toShortString());
        out.put("type", node.getClassName());
        out.put("pkg", node.getPackageName());
        out.put("id", node.getViewIdResourceName() == null ? "" : node.getViewIdResourceName());
        out.put("text", node.getText().toString());
        float px = info.getTextSizeInPx();
        if (px > 0) {
            out.put("px", px);
            if (scale.matches("[0-9]+([.][0-9]+)?") && metrics.density > 0) {
                float factor = Float.parseFloat(scale);
                if (factor > 0 && factor <= 10) {
                    float dp = px / metrics.density;
                    if (Build.VERSION.SDK_INT >= 35) {
                        FontScaleConverter converter = FontScaleConverter.forScale(factor);
                        out.put("sp", converter == null ? dp / factor : converter.convertDpToSp(dp));
                    } else if (Build.VERSION.SDK_INT < 34 || factor <= 1) {
                        out.put("sp", dp / factor);
                    }
                }
            }
        }
        // Keep the SDK 36 build usable while taking advantage of newer devices.
        if (Build.VERSION.SDK_INT >= 37) {
            color(info, "getTextColor", "textColor", out);
            color(info, "getBackgroundColor", "backgroundColor", out);
        }
    }

    private static void color(Object info, String method, String name, JSONObject out) throws Exception {
        try {
            int argb = (int) info.getClass().getMethod(method).invoke(info);
            if ((argb >>> 24) == 0) return;
            boolean opaque = (argb >>> 24) == 255;
            out.put(name, String.format(Locale.ROOT, opaque ? "#%06X" : "#%08X",
                    opaque ? argb & 0xffffff : argb));
        } catch (ReflectiveOperationException ignored) {
            // Some builds omit these optional fields.
        }
    }
}

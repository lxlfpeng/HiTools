package dev.hitools.device;

import android.graphics.Point;
import android.graphics.Rect;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Display;
import android.view.Surface;
import java.io.Closeable;
import java.nio.ByteBuffer;

/** One bounded, video-only capture. The controlling ADB shell owns stdin and the output directory. */
@SuppressWarnings("deprecation")
public final class Record {
    private static volatile boolean stop;

    public static void main(String[] args) {
        Looper.prepareMainLooper();
        try {
            Thread input = new Thread(() -> {
                try { System.in.read(); } catch (Exception ignored) {}
                stop = true;
            });
            input.setDaemon(true);
            input.start();
            capture(args[0], Integer.parseInt(args[1]), Integer.parseInt(args[2]), Integer.parseInt(args[3]));
            System.exit(0);
        } catch (Throwable error) {
            error.printStackTrace(System.err);
            System.exit(1);
        }
    }

    private static void capture(String file, int shortEdge, int mbps, int seconds) throws Exception {
        Class<?> displays = Class.forName("android.hardware.display.DisplayManagerGlobal");
        Object manager = displays.getMethod("getInstance").invoke(null);
        Display display = (Display) displays.getMethod("getRealDisplay", int.class)
                .invoke(manager, Display.DEFAULT_DISPLAY);
        Point size = new Point();
        display.getRealSize(size);
        double scale = shortEdge == 0 ? 1 : Math.min(1, (double) shortEdge / Math.min(size.x, size.y));
        int width = ((int) (size.x * scale)) & ~1;
        int height = ((int) (size.y * scale)) & ~1;
        MediaFormat format = MediaFormat.createVideoFormat("video/avc", width, height);
        format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
        format.setInteger(MediaFormat.KEY_BIT_RATE, mbps * 1000000);
        format.setInteger(MediaFormat.KEY_FRAME_RATE, 30);
        format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1);
        format.setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER, 100000L);
        format.setFloat("max-fps-to-encoder", 30f);
        MediaCodec codec = MediaCodec.createEncoderByType("video/avc");
        try {
            codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            Surface surface = codec.createInputSurface();
            codec.start();
            try (Closeable mirror = mirror(display, size, surface, width, height)) {
                MediaMuxer movie = new MediaMuxer(file, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
                try {
                    encode(codec, movie, width, height, seconds);
                    movie.stop();
                } finally {
                    movie.release();
                }
            } finally {
                surface.release();
            }
        } finally {
            codec.release();
        }
    }

    private static void encode(MediaCodec codec, MediaMuxer movie, int width, int height, int seconds) throws Exception {
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        int track = -1;
        long started = 0, first = 0, draining = 0, bytes = 0, lastUs = 0;
        long init = SystemClock.elapsedRealtime();
        while (true) {
            long now = SystemClock.elapsedRealtime();
            if (started == 0 && (stop || now - init > 8000)) throw new IllegalStateException("No video frames");
            if (draining != 0 && now - draining > 4000) throw new IllegalStateException("Encoder timed out");
            if (started != 0 && draining == 0 && (stop || now - started >= seconds * 1000L || bytes >= 250L * 1024 * 1024)) {
                codec.signalEndOfInputStream();
                draining = now;
            }
            int index = codec.dequeueOutputBuffer(info, 50000);
            if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                track = movie.addTrack(codec.getOutputFormat());
                movie.start();
            }
            if (index < 0) continue;
            boolean end = (info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
            try {
                if (info.size > 0 && (info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0) {
                    ByteBuffer data = codec.getOutputBuffer(index);
                    if (started == 0) {
                        first = info.presentationTimeUs;
                        started = SystemClock.elapsedRealtime();
                        System.out.println("READY " + width + " " + height);
                        System.out.flush();
                    }
                    info.presentationTimeUs -= first;
                    lastUs = Math.max(lastUs, info.presentationTimeUs);
                    movie.writeSampleData(track, data, info);
                    bytes += info.size;
                }
            } finally {
                codec.releaseOutputBuffer(index, false);
            }
            if (end) {
                // Static screens may emit no frames for many seconds. Explicitly
                // end the last sample at the stop time, not the last repaint.
                long endUs = Math.max(lastUs + 33333L, (draining - started) * 1000L);
                info.set(0, 0, endUs, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                movie.writeSampleData(track, ByteBuffer.allocateDirect(0), info);
                return;
            }
        }
    }

    private static Closeable mirror(Display display, Point size, Surface surface, int w, int h) throws Exception {
        // Android's shell display-mirroring API moved from SurfaceControl to DisplayManager.
        try {
            VirtualDisplay virtual = (VirtualDisplay) DisplayManager.class.getMethod("createVirtualDisplay",
                    String.class, int.class, int.class, int.class, Surface.class)
                    .invoke(null, "HiTools", w, h, display.getDisplayId(), surface);
            if (virtual != null) return virtual::release;
        } catch (ReflectiveOperationException ignored) {}
        Class<?> sc = Class.forName("android.view.SurfaceControl");
        IBinder token = (IBinder) sc.getMethod("createDisplay", String.class, boolean.class)
                .invoke(null, "HiTools", false);
        if (token == null) throw new IllegalStateException("Display unavailable");
        Closeable release = () -> {
            try { sc.getMethod("destroyDisplay", IBinder.class).invoke(null, token); }
            catch (ReflectiveOperationException ignored) {}
        };
        try {
            int stack = (int) Display.class.getMethod("getLayerStack").invoke(display);
            sc.getMethod("openTransaction").invoke(null);
            try {
                sc.getMethod("setDisplaySurface", IBinder.class, Surface.class).invoke(null, token, surface);
                sc.getMethod("setDisplayProjection", IBinder.class, int.class, Rect.class, Rect.class)
                        .invoke(null, token, Surface.ROTATION_0, new Rect(0, 0, size.x, size.y), new Rect(0, 0, w, h));
                sc.getMethod("setDisplayLayerStack", IBinder.class, int.class).invoke(null, token, stack);
            } finally {
                sc.getMethod("closeTransaction").invoke(null);
            }
        } catch (Exception error) {
            release.close();
            throw error;
        }
        return release;
    }
}

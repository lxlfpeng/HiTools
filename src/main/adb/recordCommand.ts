import type { RecordSettings } from '../../shared/adb'

// The MP4 stays in a private directory until MediaMuxer finalizes it. Restore
// the selected user's original touch indicator before streaming the file.
export function command(program: string, options: RecordSettings) {
  const { size, bitrate, seconds, touches } = options
  const lines = [
    'umask 077; changed=',
    'dir=$(mktemp -d /data/local/tmp/hitools-record.XXXXXX) || exit 1',
    `restore() {
      [ -n "$changed" ] || return 0
      for attempt in 1 2 3; do
        if [ "$old" = null ]; then
          settings --user "$user" delete system show_touches >/dev/null 2>&1
        else
          settings --user "$user" put system show_touches "$old" >/dev/null 2>&1
        fi
        if [ "$(settings --user "$user" get system show_touches 2>/dev/null)" = "$old" ]; then
          changed=
          return 0
        fi
      done
      return 1
    }`,
    `trap 'restore; rm -f "$dir/video.mp4" ${program}; rmdir "$dir"' EXIT`,
    "trap 'exit 1' HUP INT TERM",
    'chmod 400 ' + program + ' || exit 1'
  ]
  if (touches)
    lines.push(
      'user=$(am get-current-user)',
      'old=$(settings --user "$user" get system show_touches 2>/dev/null)',
      'case "$old" in 0|null) settings --user "$user" put system show_touches 1 >/dev/null 2>&1 && changed=1 ;; esac',
      '[ "$(settings --user "$user" get system show_touches 2>/dev/null)" = 1 ] || echo TOUCHES_OFF'
    )
  lines.push(
    'status=0',
    `CLASSPATH=${program} app_process / dev.hitools.device.Record "$dir/video.mp4" ${size} ${bitrate} ${seconds} || status=$?`,
    'restore || echo TOUCHES_RESTORE_FAILED',
    '[ "$status" = 0 ] || exit "$status"',
    'echo "MP4 $(stat -c %s "$dir/video.mp4")"',
    'cat "$dir/video.mp4"'
  )
  return lines.join('\n')
}

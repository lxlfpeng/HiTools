#!/bin/sh
# Isolated ADB fixture for adbRegressions.mjs. Never contact the host's ADB server.
set -eu
cd "$(dirname "$0")"
if [ "$1" = devices ]; then
  if [ -f slow-scan ]; then
    mv slow-scan scanning
    while [ -f scanning ]; do sleep 0.02; done
    exit 0
  fi
  echo '192.168.0.2:5555 offline transport_id:2'
  echo 'review device model:Review transport_id:1'
  exit
fi
if [ "$1" = disconnect ]; then
  echo "$*" >> commands
  echo "disconnected $2"
  exit 0
fi
[ "$1" = -s ] && [ "$2" = review ] || exit 2
shift 2
echo "$*" >> commands
delay_if_requested() {
  if [ -e hold ]; then
    touch pending
    while [ -e hold ]; do sleep 0.02; done
    touch released
  fi
}
case "$1" in
  install) echo Success ;;
  pull)
    case "$3" in "$PWD/"*) ;; *) exit 2 ;; esac
    printf downloaded > "$3"
    if [ -f local-race ]; then printf concurrent > output; fi ;;
  push)
    case "$3" in
      /data/local/tmp/*.dex) exit 0 ;;
      "$PWD/device/"*)
        if [ -e interrupt ]; then
          echo partial > "$3"
          echo 'transfer interrupted' >&2
          exit 1
        fi
        if [ -e race ]; then printf concurrent > "device/$(cat race)"; fi
        cp "$2" "$3" ;;
      *) exit 2 ;;
    esac ;;
  logcat)
    echo '12-01 11:12:13.222 123 456 D tag: preserved'
    if [ -f new-log ]; then cat new-log; echo; fi
    cat >/dev/null ;;
  shell)
    if [ "$2" = "-e" ]; then echo 'Ready for input'; cat; exit; fi
    [ "$2" = -T ] || exit 2
    case "$3" in
      'am get-current-user') cat user ;;
      *app_process*)
        echo 'APP {"id":"dev.a","label":"First","enabled":true,"system":false}'
        echo 'APP {"id":"dev.b","label":"Second","enabled":true,"system":false}'
        echo "END $(cat user)" ;;
      'pm uninstall '*|'pm clear '*|'am force-stop '*|'pm enable '*|'pm disable-user '*)
        echo "$3" >> mutations
        echo Success ;;
      'dumpsys package '*) delay_if_requested; echo "details for $3" ;;
      'settings put system font_scale '*) echo "$3" >> mutations ;;
      'pm path '*) echo 'package:/data/app/dev.a/base.apk' ;;
      'ps -A '*) if [ -f ps ]; then cat ps; else printf '1 10001 u0_a1 10 00:00:00 dev.a\n2 1010001 u10_a1 10 00:00:00 dev.a\n'; fi ;;
      'pm list packages '*)
        case "$3" in
          *-U*)
            if [ -e no-uid ]; then echo 'Unknown option: -U' >&2; exit 1; fi
            delay_if_requested
            printf 'package:dev.a uid:10001\npackage:dev.b uid:10002\n' ;;
          *) printf 'package:dev.a\npackage:dev.b\n' ;;
        esac ;;
      *'find . -mindepth'*) printf '81b4|10|20|./A.txt\n81b4|10|20|./B.txt\n' ;;
      'head -c '*) delay_if_requested; echo "preview of $3" ;;
      *"$PWD/device/"*)
        # macOS mv lacks Android toybox's -T (treat destination as a file).
        /bin/sh -c 'mv() { if [ "$1" = -T ]; then shift; fi; /bin/mv "$@"; }
        '"$3" ;;
      'getprop;'*) echo 'test device' ;;
      *) echo "unexpected fixture command: $3" >&2; exit 2 ;;
    esac ;;
  *) exit 2 ;;
esac

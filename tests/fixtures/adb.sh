#!/bin/sh
# Isolated ADB fixture for adbRegressions.mjs. Never contact the host's ADB server.
set -eu
cd "$(dirname "$0")"
if [ "$1" = version ]; then
  echo 'Android Debug Bridge version 1.0.41'
  exit 0
fi
if [ "$1" = devices ]; then
  if [ -e scan-error ]; then exit 1; fi
  if [ -f slow-scan ]; then
    mv slow-scan scanning
    while [ -f scanning ]; do sleep 0.02; done
    exit 0
  fi
  echo '192.168.0.2:5555 offline transport_id:2'
  if [ -e reused ]; then echo 'phoneB device model:Review transport_id:1'
  elif [ -e rooted ] && [ -e reconnect-root ]; then echo 'review device model:Review transport_id:7'
  else echo 'review device model:Review transport_id:1'; fi
  if [ -e wireless ]; then
    if [ -e wifi-delay ]; then
      rm -f wifi-delay
      echo '192.168.0.3:5555 offline transport_id:3'
    elif [ -e next-device ]; then echo '192.168.0.3:5555 device model:Review transport_id:42'
    else echo '192.168.0.3:5555 device model:Review transport_id:3'; fi
  fi
  exit
fi
if [ "$1" = kill-server ] || [ "$1" = start-server ]; then
  echo "$1" >> commands
  exit 0
fi
if [ "$1" = mdns ] && [ "$2" = services ]; then
  echo "$*" >> commands
  if [ -f no-mdns ]; then echo "unknown command mdns" >&2; exit 1; fi
  echo "List of discovered mdns services"
  if [ -f qr-name ]; then
    echo "$(cat qr-name) _adb-tls-pairing._tcp. 192.168.0.3:40801"
    echo 'adb-review-test _adb-tls-connect._tcp. 192.168.0.3:5555'
  fi
  exit 0
fi
if [ "$1" = pair ]; then
  read -r pass
  if [ -f qr-secret ]; then
    [ "$pass" = "$(cat qr-secret)" ] && [ "$#" = 2 ] || exit 1
    echo "$*" >> commands
    echo "Successfully paired to $2 [guid=adb-review-test]"
    exit 0
  fi
  [ "$pass" = 123456 ] && [ "$#" = 2 ] || exit 1
  echo "$*" >> commands
  echo "Successfully paired to $2"
  exit 0
fi
if [ "$1" = connect ]; then
  [ "$2" = 192.168.0.3:5555 ] || exit 1
  if [ -e wireless ]; then echo "retry $2" >> commands; echo "already connected to $2"; exit 0; fi
  touch wireless
  echo "$*" >> commands
  echo "connected to $2"
  exit 0
fi
if [ "$1" = disconnect ]; then
  if [ "$2" = 192.168.0.3:5555 ]; then rm -f wireless; fi
  echo "$*" >> commands
  echo "disconnected $2"
  exit 0
fi
[ "$1" = -t ] || exit 2
transport="$2"
case "$2" in
  1) if [ -e rooted ] && [ -e reconnect-root ]; then exit 2; fi ;;
  7) [ -e rooted ] && [ -e reconnect-root ] || exit 2 ;;
  3) [ -e wireless ] && [ ! -e next-device ] || exit 2 ;;
  42) [ -e wireless ] && [ -e next-device ] || exit 2 ;;
  *) exit 2 ;;
esac
shift 2
if [ "$transport" = 1 ] && [ -e reused ]; then echo "phoneB received $*" >> recipient; fi
echo "$*" >> commands
binary_output=false
if [ "$1" = exec-out ] && [ "$2" != screencap ]; then
  binary_output=true
  case "$2" in
    *'exec logcat') shift 2; set -- logcat "$@" ;;
    *) set -- shell -T "${2#exec 2>/dev/null; }" ;;
  esac
fi
host_output() {
  if "$binary_output"; then cat; else perl -pe 's/\n/\r\n/g'; fi
}
delay_if_requested() {
  if [ -e hold ]; then
    touch pending
    while [ -e hold ]; do sleep 0.02; done
    touch released
  fi
}
quick_value() {
  if [ -f quick-state ] && grep -q "^$1=" quick-state; then
    grep "^$1=" quick-state | tail -1 | cut -d= -f2
  else
    case "$1" in
      show_touches) echo 0 ;;
      pointer_location|accelerometer_rotation) echo 1 ;;
      debug.layout) echo false ;;
      night) echo auto ;;
      screen_off_timeout) echo 45000 ;;
    esac
  fi
}
case "$1" in
  root)
    if [ -e no-root ]; then echo 'adbd cannot run as root in production builds'; exit 0; fi
    touch rooted
    echo 'restarting adbd as root' ;;
  forward|reverse)
    case "$2" in
      --list)
        if [ "$1" = forward ]; then echo 'other tcp:1111 tcp:2222'; fi
        if [ -e "$1" ]; then cat "$1"; fi ;;
      --no-rebind)
        if [ "$1" = reverse ]; then owner=UsbFfs; else owner=review; fi
        echo "$owner $3 $4" > "$1" ;;
      --remove) rm -f "$1" ;;
      *) exit 2 ;;
    esac ;;
  tcpip) echo 'restarting in TCP mode port: 5555' ;;
  exec-out) cat screen.png ;;
  install|install-multiple)
    if [ -e switch-install ]; then echo 10 > user; fi
    if [ -e reassign ]; then touch reused; fi
    echo Success ;;
  pull)
    case "$3" in "$PWD/"*) ;; *) exit 2 ;; esac
    if [ -f installed-paths ]; then
      if [ -e wait-apk ]; then touch pulling-apk; while [ -e wait-apk ]; do sleep 0.02; done; fi
      case "$2" in
        /data/app/dev.b/base.apk) cat installed-other > "$3"; exit 0 ;;
        /data/app/dev.a/base.apk) cat installed-base > "$3"; exit 0 ;;
        /data/app/dev.a/split_config.en.apk)
          if [ -e fail-apk ]; then exit 1; fi
          cat installed-split > "$3"; exit 0 ;;
      esac
    fi
    if [ -e reused ]; then printf otherphone > "$3"; exit 0; fi
    if [ -e apk-update-on-pull ]; then touch updated-path; fi
    if [ -e change-on-pull ]; then touch new-inode; fi
    if [ -e swap-on-pull ]; then touch new-hardware; fi
    if [ -e partial-apk ]; then cat partial-apk > "$3"; exit 0; fi
    case "$2" in
      /sdcard/d.png|/sdcard/e4.png) dd if=/dev/zero of="$3" bs=14336 count=1 2>/dev/null ;;
      /sdcard/DCIM/Camera_0000.jpg) dd if=/dev/zero of="$3" bs=1500000 count=1 2>/dev/null ;;
      *) printf downloaded > "$3" ;;
    esac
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
        cp "$2" "$3"
        if [ -e short-push ]; then printf x > "$3"; fi
        if [ -e change-source ]; then printf 'new-content' > "$2"; fi ;;
      *) exit 2 ;;
    esac ;;
  logcat)
    [ "$2" = -B ] || exit 2
    host_output < initial-log
    if [ -e waitlog ]; then
      while [ -e waitlog ]; do sleep 0.02; done
      host_output < delayed-log
    fi
    if [ -f new-log ]; then host_output < new-log; fi
    cat >/dev/null ;;
  shell)
    if [ "$2" = "-e" ]; then echo 'Ready for input'; tee -a terminal-input; exit; fi
    [ "$2" = -T ] || exit 2
    case "$3" in
      'echo; '*) printf '\r\n'; set -- "$1" "$2" "${3#echo; }" ;;
    esac
    # Emulate the device-side checks without running Android commands on the host.
    case "$3" in
      's=$(getprop ro.serialno); '*)
        if [ -e new-hardware ] || [ -e reused ] || [ -e late-swap ]; then
          echo '设备身份已变化' >&2
          exit 1
        fi
        case "$3" in
          *"= 'TEST01' ]"*) ;;
          *) echo 'identity mismatch' >&2; exit 1 ;;
        esac
        set -- "$1" "$2" "${3#*'; }; '}"
        case "$3" in
          '[ "$(am get-current-user)"'*)
            case "$3" in
              *"= '$(cat user)' ]"*) set -- "$1" "$2" "${3#*'; }; '}" ;;
              *) echo 'user mismatch' >&2; exit 1 ;;
            esac ;;
        esac
        ;;
    esac
    case "$3" in
      *'dev.hitools.device.Record '*)
        if [ -e late-ready ]; then
          touch pending
          read -r stop || exit 1
          printf 'READY 300 150\r\n'
        else
          printf 'READY 300 150\r\n'
          read -r stop || exit 1
        fi
        if [ -e restore-error ]; then printf 'TOUCHES_RESTORE_FAILED\r\n'; fi
        [ "$stop" = STOP ] || exit 1
        printf 'MP4 %s\r\n' "$(wc -c <movie.mp4 | tr -d ' ')"
        host_output < movie.mp4
        if [ -e fail-final ]; then touch probe-error; fi
        if [ -e late-exit ]; then exit 1; fi ;;
      "stat -Lc '%f|%s|%Y|%d:%i:%y:%z' '/data/app/dev.b/base.apk'")
        echo "81a4|$(wc -c < installed-other | tr -d ' ')|20|1:20:20:20" ;;
      "stat -Lc '%f|%s|%Y|%d:%i:%y:%z' '/data/app/dev.a/base.apk'"*)
        echo "81a4|$(wc -c < installed-base | tr -d ' ')|20|1:17:20:20"
        inode=18
        if [ -e new-inode ]; then inode=19; fi
        case "$3" in *split_config*) echo "81a4|$(wc -c < installed-split | tr -d ' ')|20|1:$inode:20:20" ;; esac ;;
      "stat -Lc '%f|%s|%Y|%d:%i:%y:%z' '/link.txt'")
        if [ -e target-changed ]; then echo '81b4|10|20|1:35:20:20'
        else echo '81b4|10|20|1:34:20:20'; fi ;;
      "stat -c '%f|%s|%Y|%d:%i:%y:%z' '/sample."*|"exec 3< '/sample."*)
        case "$3" in
          *sample.png*) sample=sample.png ;;
          *sample.mp4*) sample=sample.mp4 ;;
          *sample.pdf*) sample=sample.pdf ;;
          *sample.webm*) sample=sample.webm ;;
          *sample.wav*) sample=sample.wav ;;
          *) exit 2 ;;
        esac
        if [ "$(uname)" = Darwin ]; then identity=$(stat -f '%z|20|1:%i:20:20' "$sample")
        else identity=$(stat -c '%s|20|1:%i:20:20' "$sample"); fi
        case "$3" in
          'stat -c '*) echo "81b4|$identity" ;;
          *) # Run the actual range guard and pipeline with a local sample descriptor.
            identity="$identity" /bin/sh -c '
              stat() { [ "$3" = /proc/self/fd/0 ] && echo "81b4|$identity"; }
              exec 3< "$1" || exit 1; '"${3#*; }" sh "$sample" | host_output ;;
        esac ;;
      "stat -c '%f|%s|%Y|%d:%i:%y:%z' "*|"current=\$(stat -c '%f|%s|%Y|%d:%i:%y:%z' "*)
        # Exercise the actual comparison and command choice with simulated lstat and removal.
        version='81b4|10|20|1:17:20:20'
        if [ -e replaced ]; then version='41ed|4096|70|1:18:70:70'; fi
        if [ -e new-inode ]; then version='81b4|10|20|1:18:20:20'; fi
        if [ -e modified ]; then version='81b4|10|20|1:17:20.1:20.1'; fi
        if [ -e link-entry ]; then version='a1ff|10|20|1:17:20:20'; fi
        version="$version" PATH=/nonexistent /bin/sh -c '
          stat() { echo "$version"; }
          rm() { echo "rm $*" >> mutations; }
        '"$3" ;;
      'rm -r '*|"rm '"*|'logcat -c') echo "$3" >> mutations ;;
      'dumpsys window displays '*) if [ -e display ]; then cat display; fi ;;
      *'dev.hitools.device.Layout style '*)
        if [ -f text-style ]; then cat text-style; else echo '{}'; fi ;;
      *'dev.hitools.device.Layout '*)
        delay_if_requested
        if [ -e rotated ]; then cat rotated; rm -f rotated; exit 0; fi
        [ ! -e legacy-layout ] || exit 1
        cat hierarchy.xml ;;
      *'uiautomator dump '*)
        if [ -e layout-busy ]; then echo 'ERROR: could not get idle state.'; else cat hierarchy.xml; fi ;;
      'getprop ro.serialno; getprop ro.boot.serialno')
        if [ -e probe-error ]; then echo 'probe failed' >&2; exit 1; fi
        if [ "$transport" = 3 ] && [ -e wireless-hold ]; then delay_if_requested; fi
        if [ "$transport" = 3 ] && [ -e swap-wireless ]; then touch next-device; fi
        if [ "$transport" = 3 ] && [ -e read-error ]; then echo 'hardware lookup failed' >&2; exit 1; fi
        if [ -e new-hardware ] || { [ "$transport" = 3 ] && [ -e wrong-wireless ]; }; then
          echo TEST02
        else echo TEST01; fi ;;
      'getprop') printf '[ro.serialno]: [TEST01]\n[ro.product.marketname]: [Review Phone]\n[ro.build.version.release]: [15]\n[ro.build.version.sdk]: [35]\n' ;;
      'ip -4 addr show wlan0')
        if [ -e changed-ip ]; then echo 'inet 192.168.0.4/24 scope global wlan0'
        else echo 'inet 192.168.0.3/24 scope global wlan0'; fi ;;
      'am get-current-user')
        if [ -e slow-owner ]; then delay_if_requested; fi
        cat user ;;
      'cat /proc/uptime;'*)
        printf '90061.5 500\nMemTotal: 4096000 kB\nMemAvailable: 1024000 kB\n'
        printf 'cpu0 10 0 0 30 0 0 0\ncpu1 10 0 0 30 0 0 0\n'
        echo '/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq:1555500'
        echo '/sys/devices/system/cpu/cpu1/cpufreq/scaling_cur_freq:2200000'
        printf '__CPU_END__\ncpu0 11 0 0 33 0 0 0\ncpu1 13 0 0 31 0 0 0\n'
        printf 'level: 83\ntemperature: 343\nvoltage: 4123\n'
        echo 'Temperature{mValue=44.5, mType=0, mName=CPU0, mStatus=0}'
        echo "__USER__$(cat user)"
        echo "ResumedActivity: ActivityRecord{ab u$(cat user) dev.a/.Main}" ;;
      'echo __GFX__;'*|'echo __NET__;'*|'echo __MEM'*)
        case "$3" in *'gfxinfo dev.a framestats'*)
          printf '__GFX__\nStats since: 10ns\nTotal frames rendered: 20\nFlags,IntendedVsync,FrameInterval,FrameCompleted,\n0,1000000,16666666,24000000,\n' ;; esac
        case "$3" in *'echo __NET__;'*) printf '__NET__\nmAppUidStatsMap:\n uid rxBytes rxPackets txBytes txPackets\n 10001 1024 10 2048 20\n' ;; esac
        for pid in 42 43; do
          case "$3" in *"echo __MEM${pid}__;"*) printf '__MEM%s__\nJava Heap: 15360 30000\nNative Heap: 12000\nGraphics: 0\nTOTAL PSS: 51200 TOTAL RSS: 52000\n' "$pid" ;; esac
        done
        echo __PROFILE__
        cat user ;;
      'dumpsys SurfaceFlinger '*) echo 'flips=1000' ;;
      *'dumpsys package '*'ofs='*) if [ -f frozen ]; then cat frozen; else echo STANDARD; fi ;;
      'dumpsys diskstats')
        echo 'Package Names: ["dev.a","dev.b"]'
        echo 'App Sizes: [1048576,10485760]'
        if [ -e stale-size ]; then echo 'App Data Sizes: [3145728,0]'; else echo 'App Data Sizes: [768,0]'; fi
        echo 'Cache Sizes: [256,0]' ;;
      *app_process*)
        while IFS=' ' read -r owner filter; do
          echo "query $owner $filter" >> commands
          : > known-keys
          while IFS= read -r key && [ -n "$key" ]; do echo "$key" >> known-keys; done
          if [ -e service-error ]; then exit 1; fi
          if [ "$filter" = '@tools' ]; then
            granted=false
            if [ -e camera-granted ]; then granted=true; fi
            printf 'TOOLS {"id":"dev.a","permissions":[{"name":"android.permission.CAMERA","label":"相机","granted":%s,"fixed":false},{"name":"android.permission.READ_CONTACTS","label":"读取通讯录","granted":false,"fixed":true}],"activities":[{"name":"dev.a.Main","exported":true,"enabled":true,"allowed":true},{"name":"dev.a.Private","exported":false,"enabled":true,"allowed":true},{"name":"dev.a.Disabled","exported":true,"enabled":false,"allowed":true},{"name":"dev.a.Protected","exported":true,"enabled":true,"allowed":false,"permission":"dev.a.ADMIN"}]}\n' "$granted"
            echo "END $owner"
            continue
          fi
          if [ "$filter" = '@features' ]; then
            if [ ! -f fast-rows ]; then echo "ERROR $owner"; continue; fi
            if [ -f hold-features ]; then
              if grep -Fqx "$(cat hold-features)" known-keys; then
                while [ -f hold-features ]; do sleep 0.02; done
              fi
              sleep 0.2
            fi
            while read -r pkg; do grep -F '"id":"'"$pkg"'"' fast-rows; done < known-keys
            echo "END $owner"
            continue
          fi
          if [ -f freeze-list ]; then echo "FREEZE $owner $(cat freeze-list)"; fi
          if [ -e packages ]; then
            cat packages > rows
          else
            echo 'APP {"id":"dev.a","label":"First","enabled":true,"system":false,"version":"1.0","apkSize":10,"appSize":1048576,"dataSize":512,"cacheSize":256}' > rows
            echo 'APP {"id":"dev.b","label":"Second","enabled":true,"system":false}' >> rows
          fi
          for pkg in dev.a dev.b; do
            if [ -f "$pkg.state" ]; then
              sed "/\"id\":\"$pkg\"/s/\"enabled\":[a-z]*/\"enabled\":$(cat "$pkg.state")/" rows > next-rows
              mv next-rows rows
            fi
          done
          if [ -e fast-rows ]; then sed 's/"enabled":true/"enabled":true,"key":"test-rev"/' rows; else cat rows; fi
          if [ -e packages ]; then
            delay_if_requested
            echo 'APP {"id":"dev.last","label":"Last","enabled":true,"system":false}'
          fi
          echo "END $owner"
        done ;;
      'cmd package resolve-activity '*) if [ -e no-launcher ]; then echo 'No activity found'; else echo "${3##* }/.Main"; fi ;;
      'pm grant '*|'pm revoke '*)
        echo "$3" >> mutations
        if [ ! -e ignore-change ]; then
          case "$3" in
            'pm grant '*) touch camera-granted ;;
            *) rm -f camera-granted ;;
          esac
        fi ;;
      'am start '*demo://unresolved*)
        case "$3" in
          *'2>&1') echo 'Error: Activity not started, unable to resolve Intent' ;;
          *) echo 'Error: Activity not started, unable to resolve Intent' >&2 ;;
        esac ;;
      'am start '*) echo "$3" >> mutations
        if [ -e freeze-list ] && [ ! -e ignore-change ]; then
          case "$3" in *dev.a/.Main*) echo true > dev.a.state; echo '[]' > freeze-list ;; esac
        fi ;;
      'pm uninstall '*|'pm clear '*|'am force-stop '*|'pm enable '*|'pm disable-user '*)
        echo "$3" >> mutations
        if [ -e reassign ]; then touch reused; fi
        if [ -e swap-hardware ]; then touch new-hardware; fi
        if [ -e delay-action ]; then
          touch doing
          while [ -e delay-action ]; do sleep 0.02; done
        fi
        if [ -e switch-after-first ]; then echo 10 > user; fi
        if [ -e fail-first ] && [ "${3##* }" = dev.a ]; then echo 'Failure: protected'; exit; fi
        if [ ! -e ignore-change ]; then
          case "$3" in
            'pm enable '*) echo true > "${3##* }.state" ;;
            'pm disable-user '*) echo false > "${3##* }.state" ;;
          esac
        fi
        echo Success ;;
      'dumpsys package '*) delay_if_requested; echo "details for $3" ;;
      'settings --user '*" put system "*|'cmd uimode night '*|'setprop debug.layout '*)
        echo "$3" >> mutations
        if [ -e deny-setting ]; then echo 'SecurityException: permission denied' >&2; exit 1; fi
        case "$3" in
          'settings --user '*)
            key=$(echo "$3" | cut -d' ' -f6)
            val=$(echo "$3" | cut -d' ' -f7)
            [ "$3" = "settings --user $(cat user) put system $key $val && settings --user $(cat user) get system $key" ] || exit 3 ;;
          'cmd uimode night '*)
            key=night
            val=$(echo "$3" | cut -d' ' -f4)
            [ "$3" = "cmd uimode night $val >/dev/null && cmd uimode night" ] || exit 3 ;;
          'setprop debug.layout '*)
            key=debug.layout
            val=$(echo "$3" | cut -d' ' -f3)
            case "$3" in *"service call activity 1599295570"*"getprop debug.layout"*) ;; *) exit 3 ;; esac ;;
        esac
        if [ ! -e ignore-change ]; then echo "$key=$val" >> quick-state; fi
        if [ "$key" = night ]; then printf 'Night mode: '; fi
        quick_value "$key" ;;
      'settings put system font_scale '*) echo "$3" >> mutations ;;
      'pm path '*)
        if [ -f installed-other ] && [ "${3##* }" = dev.b ]; then echo 'package:/data/app/dev.b/base.apk'
        elif [ -f installed-paths ]; then cat installed-paths
        elif [ -f updated-path ]; then echo 'package:/data/app/updated/base.apk'
        else echo 'package:/data/app/dev.a/base.apk'; fi ;;
      'stat -Lc %s '*/base.apk*) echo 10 ;;
      'cat /proc/42/status') printf 'State: S (sleeping)\nPPid: 12\nThreads: 18\n' ;;
      "cd '/data/data/dev.a' && [ -r . ] && [ -x . ] && echo readable") echo readable ;;
      'kill -0 42 || exit 1; '*) echo 123456 ;;
      'stat=$(cat /proc/42/stat)'*'kill -TERM 42')
        case "$3" in
          *"= '123456' ]"*) echo 'kill -TERM 42' >> mutations ;;
          *) exit 1 ;;
        esac ;;
      'top -b '*) if [ -f top ]; then cat top; else exit 1; fi ;;
      'top -n 1') exit 1 ;;
      'ps -A '*) if [ -f ps ]; then cat ps; else printf '1 10001 u0_a1 10 00:00:00 dev.a\n2 1010001 u10_a1 10 00:00:00 dev.a\n'; fi ;;
      'pm list packages '*)
        case "$3" in
          *" -d"|*" -s") exit 0 ;;
          *-U*)
            if [ -e no-uid ]; then echo 'Unknown option: -U' >&2; exit 1; fi
            delay_if_requested
            printf 'package:dev.a uid:10001\npackage:dev.b uid:10002\n' ;;
          *) printf 'package:dev.a\npackage:dev.b\n' ;;
        esac ;;
      *'find . -mindepth'*)
        if [ -f unavailable-folder ]; then
          case "$3" in
            *"cd '$(cat unavailable-folder)'"*) echo '目录不存在或无权访问'; exit 1 ;;
          esac
        fi
        if [ -e listing ]; then cat listing; else printf '81b4|10|20|./A.txt\n81b4|10|20|./B.txt\n'; fi ;;
      'head -c '*) delay_if_requested; if [ -e new-inode ]; then echo "new-secret"; elif [ -f preview-text ]; then host_output < preview-text; else echo "preview of $3"; fi ;;
      *"$PWD/device/"*)
        # macOS mv lacks Android toybox's -T (treat destination as a file).
        /bin/sh -c 'stat() {
          if [ "$2" = "%f|%s|%Y|%d:%i:%y:%z" ]; then
            if [ -d "$3" ]; then echo "41ed|4096|70|1:18:70:70"
            elif [ -f "$3" ]; then echo "81b4|6|20|1:17:20:20"
            else return 1; fi
          elif [ "$(uname)" != Darwin ]; then /usr/bin/stat "$@"
          elif [ "$2" = "%s" ]; then /usr/bin/stat -f "%z" "$3"
          else /usr/bin/stat -f "%d:%i:%z:%Fm:%Fc" "$3"; fi
        }
        mv() {
          if [ -e rename-race ]; then printf concurrent > "$PWD/device/renamed.txt"; fi
          if [ "$1" = -T ] && [ "$(uname)" = Darwin ]; then shift; fi
          /bin/mv "$@"
        }
        '"$3" ;;
      'id -u') if [ -e rooted ]; then echo 0; else echo 2000; fi ;;
      'input keyevent '*) echo "$3" >> mutations ;;
      'getprop;'*)
        if [ -e rooted ]; then aid=0; else aid=2000; fi
        cat <<EOF
[ro.product.model]: [Review Phone]
[debug.layout]: [$(quick_value debug.layout)]
[ro.build.fingerprint]: [review/phone/test:15/release/123456789:user/release-keys]
__HITOOLS_size__
Physical size: 1080x2160
__HITOOLS_density__
Physical density: 440
__HITOOLS_system__
font_scale=1.0
show_touches=$(quick_value show_touches)
pointer_location=$(quick_value pointer_location)
accelerometer_rotation=$(quick_value accelerometer_rotation)
screen_off_timeout=$(quick_value screen_off_timeout)
__HITOOLS_night__
Night mode: $(quick_value night)
__HITOOLS_user__
$(cat user)
__HITOOLS_kernel__
5.1
__HITOOLS_cores__
8
__HITOOLS_storage__
/dev/data 10485760 5242880 5242880 50% /data
__HITOOLS_ip__
inet 192.168.0.3/24
__HITOOLS_mem__
MemTotal: 4194304 kB
MemAvailable: 2097152 kB
__HITOOLS_battery__
level: 80
__HITOOLS_uptime__
5000 0
__HITOOLS_uid__
$aid
EOF
        ;;
      *) echo "unexpected fixture command: $3" >&2; exit 2 ;;
    esac ;;
  *) exit 2 ;;
esac

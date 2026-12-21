import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { command } from '../src/main/adb/recordCommand.ts'

for (const failure of ['once', 'always', 'ignored']) {
  test(
    'touch setting restoration verifies the original value and retries when writes fail: ' + failure,
    { skip: process.platform === 'win32' },
    () => {
      const script = command('fixture.dex', { size: 480, bitrate: 4, seconds: 15, touches: true })
      const output = execFileSync(
        '/bin/sh',
        [
          '-c',
          `
      value=0
      tries=0
      am() { echo 10; }
      settings() {
        [ "$2" = 10 ] || exit 2
        if [ "$3" = get ]; then echo "$value"; return; fi
        if [ "$6" = 0 ]; then
          tries=$((tries+1))
          [ "$failure" = ignored ] && return 0
          if [ "$failure" = always ] || [ "$tries" = 1 ]; then return 1; fi
        fi
        value="$6"
      }
      mktemp() { echo dummy; }
      chmod() { :; }
      rm() { :; }
      rmdir() { :; }
      app_process() { [ "$value" = 1 ] || exit 3; echo "READY 480 720"; }
      stat() { echo 1; }
      cat() { echo "result $value $tries"; }
      ${script}
    `
        ],
        { encoding: 'utf8', env: { failure } }
      )
      if (failure === 'once') {
        assert.match(output, /result 0 2/)
        assert.doesNotMatch(output, /TOUCHES_RESTORE_FAILED/)
      } else {
        assert.match(output, /TOUCHES_RESTORE_FAILED\nMP4/)
        assert.match(output, /result 1 [2-9]/)
      }
    }
  )
}

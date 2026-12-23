import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pairViaQr } from '../src/main/adb/qrPairing.ts'

const host = '192.168.0.3'
const guid = 'adb-test123-aBcDef'
const paired = 'Enter pairing code: Successfully paired to ' + host + ':40801 [guid=' + guid + ']'
function fixture(reply = paired) {
  const states = [],
    commands = []
  let name, secret
  const report = (event) => {
    states.push(event.stage)
    if (event.stage === 'waiting') {
      const fields = /^WIFI:T:ADB;S:(studio-[a-zA-Z0-9_-]{10});P:([a-zA-Z0-9_-]{12,});;$/.exec(event.payload)
      assert.ok(fields)
      ;[, name, secret] = fields
    }
  }
  const services = () =>
    [
      'List of discovered mdns services',
      'studio-other _adb-tls-pairing._tcp 192.168.0.2:40801',
      name + ' _adb-tls-pairing._tcp. ' + host + ':40801',
      'adb-other _adb-tls-connect._tcp ' + host + ':12345',
      guid + ' _adb-tls-connect._tcp. ' + host + ':40500'
    ].join('\r\n')
  const run = async (args, timeout, input) => {
    commands.push(args.join(' '))
    assert.ok(timeout > 0)
    assert.ok(!args.join(' ').includes(secret))
    if (args[0] === 'mdns') return services()
    if (args[0] === 'pair') {
      assert.equal(input, secret + '\n')
      return reply
    }
    if (args[0] === 'devices') return guid + '._adb-tls-connect._tcp device transport_id:7'
    throw Error('unexpected command')
  }
  return { states, commands, run, report, services }
}

test('pair only the scanned QR name, send the secret through stdin and recognize ADB auto-connect', async () => {
  const f = fixture()
  const result = await pairViaQr(f.run, f.report, new AbortController().signal)
  assert.deepEqual(result, { host, serial: guid + '._adb-tls-connect._tcp' })
  assert.deepEqual(f.states, ['waiting', 'pairing', 'connecting'])
  assert.deepEqual(
    f.commands.filter((c) => !c.startsWith('mdns') && !c.startsWith('devices')),
    ['pair ' + host + ':40801']
  )
})
test('connect only the matching TLS endpoint when the automatic connection has not appeared', async () => {
  const f = fixture()
  let connected = false
  const result = await pairViaQr(
    async (args, ...rest) => {
      if (args[0] === 'devices') return connected ? host + ':40500 device' : 'unrelated device'
      if (args[0] === 'connect') {
        assert.equal(args[1], host + ':40500')
        connected = true
        return 'connected to ' + args[1]
      }
      return f.run(args, ...rest)
    },
    f.report,
    new AbortController().signal
  )
  assert.equal(result.serial, host + ':40500')
})
test('missing device identity after pairing does not select an unrelated service', async () => {
  const f = fixture('Successfully paired to ' + host + ':40801')
  assert.deepEqual(await pairViaQr(f.run, f.report, new AbortController().signal), { host })
})
test('a pairing error cannot expose the code in ADB output', async () => {
  const f = fixture()
  await assert.rejects(
    pairViaQr(
      async (args, t, input) => {
        if (input) throw Error('leaked secret ' + input)
        return f.run(args, t)
      },
      f.report,
      new AbortController().signal
    ),
    (e) => /配对失败/.test(e.message) && !e.message.includes('leaked')
  )
})
test('closing or expiring the QR while discovering devices prevents a late pair', async () => {
  for (const cancel of [false, true]) {
    const f = fixture(),
      controller = new AbortController()
    await assert.rejects(
      pairViaQr(
        async (args, t) => {
          const reply = await f.run(args, t)
          if (cancel) controller.abort()
          else await new Promise((resolve) => setTimeout(resolve, 25))
          return reply
        },
        f.report,
        controller.signal,
        15
      ),
      cancel ? /abort|取消/i : /过期/
    )
    assert.deepEqual(f.commands, ['mdns services'])
  }
})
test('ambiguous pairing matches fail without contacting either endpoint', async () => {
  const f = fixture()
  await assert.rejects(
    pairViaQr(
      async (args, t) => {
        const services = await f.run(args, t)
        return services + '\n' + services.split('\r\n')[2].replace(host, '192.168.0.4')
      },
      f.report,
      new AbortController().signal
    ),
    /多个/
  )
  assert.deepEqual(f.commands, ['mdns services'])
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { formatColor, parseColor } from '../src/renderer/src/features/color/convert.ts'

function convert(format, text) {
  const color = parseColor(format, text)
  assert.ok(color, text)
  return formatColor(color)
}

test('CSS short hex expands each channel and Android stores alpha first', () => {
  assert.deepEqual(convert('hex', ' #3aF0 '), {
    hex: '#33AAFF00',
    rgb: 'rgba(51, 170, 255, 0)',
    hsl: 'hsla(205, 100%, 60%, 0)',
    hsv: 'hsva(205, 80%, 100%, 0)',
    argb: '#0033AAFF'
  })
  assert.equal(convert('argb', '#03af').hex, '#33AAFF00')
  assert.equal(convert('argb', '0x80FF0000').hex, '#FF000080')
  assert.equal(convert('hex', 'abc').argb, '#FFAABBCC')
})

test('RGB numbers, percentages and slash alpha produce the correct bytes', () => {
  assert.equal(convert('rgb', '255, 128, 0').hex, '#FF8000')
  assert.equal(convert('rgb', 'RGB(100% 50% 0% / 50%)').hex, '#FF800080')
  assert.equal(convert('rgb', 'rgba(0, 255, 0, .5)').hsl, 'hsla(120, 100%, 50%, 0.5)')
})

test('HSL lightness and HSV brightness are distinct, including grayscale endpoints', () => {
  assert.equal(convert('hsl', 'hsl(-120deg 100% 50%)').hex, '#0000FF')
  assert.equal(convert('hsv', '240, 100, 50').hex, '#000080')
  assert.equal(convert('hsl', 'hsla(60, 100%, 75%, 0.2)').hex, '#FFFF8033')
  assert.equal(convert('hsv', 'hsva(180, 50%, 80%, 25%)').hex, '#66CCCC40')
  assert.equal(convert('hex', '#000').hsl, 'hsl(0, 0%, 0%)')
  assert.equal(convert('hex', '#fff').hsv, 'hsv(0, 0%, 100%)')
  assert.equal(convert('hex', '808080').rgb, 'rgb(128, 128, 128)')
})

test('copying any output back preserves all four bytes', () => {
  for (const hex of ['#12345678', '#FE02E5FF', '#71001901', '#FFFEFD80', '#00110000', '#ABCDEF']) {
    const result = convert('hex', hex)
    for (const [format, text] of Object.entries(result)) {
      assert.equal(convert(format, text).hex, result.hex, text)
    }
  }
})

test('malformed, incomplete and out-of-range input is rejected', () => {
  for (const [format, samples] of Object.entries({
    hex: ['', '#12', '#12345', '#1234567', '#00ffgg', '##fff'],
    argb: ['#abc', '0xabcde', '#123456'],
    rgb: [
      '256,0,0',
      '-1,0,0',
      '1,,2',
      'rgb(0 0)',
      'rgb(0,0,0',
      'rgba(1,2,3,1.1)',
      '0 0 0 / -1',
      '0 0 NaN',
      'rgb(0, 0 0)',
      '1 2 3 4'
    ],
    hsl: ['hsl(0, 101%, 0%)', 'hsl(0, 0%, -5%)', '0%, 50%, 50%'],
    hsv: ['0 30 120', 'hsl(120, 50%, 50%)', 'hsv(0 10 20 / 101%)']
  })) {
    for (const text of samples) assert.equal(parseColor(format, text), null, text)
  }
})

test('near-white HSV values always produce a valid HSL saturation', () => {
  for (const saturation of ['0.000000000000001', '0.000000000001', '0.000001']) {
    const { hsl } = convert('hsv', 'hsv(100, ' + saturation + '%, 100%)')
    assert.equal(convert('hsl', hsl).hex, '#FFFFFF')
  }
})

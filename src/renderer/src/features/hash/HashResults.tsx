import { useState } from 'react'
import { algorithms, type Digests } from '../../../../shared/hash'
import { Copy } from '../shared'

interface Props {
  result?: Digests
  expected: string
  verify: (value: string) => void
}
export function HashResults({ result, expected, verify }: Props) {
  const [upper, setUpper] = useState(false)
  const value = (name: string) => (upper ? result?.values[name].toUpperCase() : result?.values[name])
  const match = algorithms.find((name) => result?.values[name] === expected.trim().toLowerCase())
  return (
    <div className="hash-results">
      <div className="flat-row">
        <b>哈希结果</b>
        {result?.historyFailed && (
          <span className="error" role="alert">
            记录保存失败，请检查本机存储权限和可用空间
          </span>
        )}
        <div className="space" />
        <label>
          <input type="checkbox" checked={upper} onChange={(e) => setUpper(e.target.checked)} /> 大写
        </label>
        <Copy label="复制全部" value={result ? algorithms.map((a) => a + '  ' + value(a)).join('\n') : ''} />
      </div>
      {algorithms.map((name) => (
        <div key={name} className="flat-row tone">
          <b>{name}</b>
          <output aria-label={name}>{value(name)}</output>
          <Copy value={value(name) || ''} />
        </div>
      ))}
      <div className="flat-row">
        校验
        <input
          type="text"
          value={expected}
          placeholder="粘贴预期哈希值，自动匹配算法（可选）"
          onChange={(e) => verify(e.target.value)}
        />
        {result && expected.trim() && (
          <span className={match ? 'success' : 'error'}>{match ? match + ' 匹配' : '不匹配'}</span>
        )}
      </div>
    </div>
  )
}

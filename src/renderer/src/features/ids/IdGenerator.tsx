import { useState } from 'react'
import {
  Copy as CopyIcon,
  Database,
  Fingerprint,
  Hash,
  RefreshCw,
  Sparkles,
  Zap,
  type LucideIcon
} from 'lucide-react'
import { Copy } from '../shared'
import { generateIds, validCount, type IdType } from './generate'
import './ids.scss'

const types: { id: IdType; name: string; icon: LucideIcon; description: string }[] = [
  {
    id: 'uuid4',
    name: 'UUID v4',
    icon: Fingerprint,
    description: '基于随机数生成的 128 位标识符，是最常用的 UUID 版本。'
  },
  {
    id: 'uuid1',
    name: 'UUID v1',
    icon: Fingerprint,
    description: '使用时间戳、时钟序列和随机节点标识生成，不读取设备的 MAC 地址。'
  },
  {
    id: 'nanoid',
    name: 'NanoID',
    icon: Sparkles,
    description: '由字母、数字、短横线和下划线组成的 21 位随机 ID，可直接用于网址。'
  },
  { id: 'cuid2', name: 'CUID2', icon: Hash, description: '以小写字母开头，包含小写字母和数字，共 24 位。' },
  {
    id: 'ulid',
    name: 'ULID',
    icon: Zap,
    description: '使用 26 个 Base32 字符编码时间戳和随机数，按字典序即可按生成时间排序。'
  },
  {
    id: 'snowflake',
    name: 'Snowflake (雪花算法)',
    icon: Hash,
    description: '由毫秒时间戳、节点号和序列号组成。节点号随机分配，跨设备或重启后可能重复。'
  },
  {
    id: 'objectId',
    name: 'MongoDB ObjectId',
    icon: Database,
    description: '由秒级时间戳、随机值和计数器组成，显示为 24 位十六进制字符串。'
  }
]

function generate(type: IdType, count = 1) {
  try {
    return generateIds(type, count)
  } catch {
    return []
  }
}

function Results({
  type,
  count,
  setCount
}: {
  type: (typeof types)[number]
  count: string
  setCount: (value: string) => void
}) {
  const [value, setValue] = useState(() => generate(type.id)[0] ?? '')
  const [batch, setBatch] = useState<string[]>()
  const valid = validCount(Number(count))
  return (
    <div className="id-results">
      <section>
        <header>
          <h2>
            <type.icon size={20} />
            {type.name}
          </h2>
          <p>{type.description}</p>
        </header>
        <div className="id-preview">
          {value ? (
            <output aria-label="当前 ID">{value}</output>
          ) : (
            <span role="alert">生成失败，请检查系统时间或重试</span>
          )}
          <div className="actions">
            <button className="id-primary" onClick={() => setValue(generate(type.id)[0] ?? '')}>
              <RefreshCw size={16} />
              重新生成
            </button>
            <Copy key={value} value={value} icon={<CopyIcon size={16} />} />
          </div>
        </div>
      </section>
      <section className="id-batch">
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (valid) setBatch(generate(type.id, Number(count)))
          }}
        >
          <div>
            <h2>批量生成</h2>
            <p>一次生成多个 {type.name}。</p>
          </div>
          <div className="actions">
            <label>
              数量
              <input
                type="number"
                value={count}
                min={1}
                max={1000}
                required
                aria-invalid={!valid}
                onChange={(event) => setCount(event.target.value)}
              />
            </label>
            <button className="id-primary" disabled={!valid}>
              生成列表
            </button>
          </div>
        </form>
        {!valid && <p role="alert">请输入 1 到 1000 之间的整数</p>}
        {batch?.length === 0 && <p role="alert">生成失败，请检查系统时间或重试</p>}
        {batch && batch.length > 0 && (
          <div className="id-list">
            <div>
              <span>共 {batch.length} 个</span>
              <Copy key={batch[0]} value={batch.join('\n')} label="复制全部" icon={<CopyIcon size={15} />} />
            </div>
            <textarea
              aria-label="生成列表结果"
              readOnly
              spellCheck={false}
              value={batch.join('\n')}
              rows={Math.min(10, batch.length)}
            />
          </div>
        )}
      </section>
    </div>
  )
}

export default function IdGenerator() {
  const [type, setType] = useState(types[0])
  const [count, setCount] = useState('10')
  return (
    <div className="tool id-page">
      <header>
        <span className="tile purple">
          <Fingerprint />
        </span>
        <div>
          <h1>ID 生成器</h1>
          <p>支持生成 UUID、NanoID、CUID2、Snowflake 等常用 ID</p>
        </div>
      </header>
      <div className="id-layout">
        <div className="id-types" role="group" aria-label="选择 ID 类型">
          <h3>选择 ID 类型</h3>
          {types.map((item) => (
            <button key={item.id} aria-pressed={item === type} onClick={() => setType(item)}>
              <span>
                <item.icon size={17} />
              </span>
              {item.name}
            </button>
          ))}
        </div>
        <Results key={type.id} type={type} count={count} setCount={setCount} />
      </div>
    </div>
  )
}

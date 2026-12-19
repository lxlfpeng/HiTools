import { useState } from 'react'
import { Button, InputNumber } from 'antd'
import { Result } from '../components/Editor'

export default function Uuid() {
  const [count, setCount] = useState<number | null>(1)
  const [value, setValue] = useState('')
  return (
    <>
      <div className="actions">
        数量
        <InputNumber aria-label="数量" value={count} min={1} max={1000} precision={0} onChange={setCount} />
        <Button
          type="primary"
          disabled={!count || count < 1 || count > 1000}
          onClick={() => setValue(Array.from({ length: count! }, () => crypto.randomUUID()).join('\n'))}
        >
          生成 UUID
        </Button>
      </div>
      <Result value={value} title="UUID v4" />
    </>
  )
}

export interface Session {
  selected: number
  tabs: { created: number; name: string; text: string }[]
}
export function validateSession(value: Session) {
  if (
    !Number.isInteger(value?.selected) ||
    value.selected < 0 ||
    !Array.isArray(value.tabs) ||
    value.selected >= Math.max(1, value.tabs.length) ||
    !value.tabs.every(
      (t) =>
        typeof t?.text === 'string' &&
        typeof t.name === 'string' &&
        Number.isFinite(new Date(t.created).getTime()) &&
        typeof t.created === 'number'
    )
  )
    throw Error('会话格式错误')
  return value
}

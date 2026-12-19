export function parseLine(raw: string, id: number) {
  const m = raw.match(/^\d\d-\d\d\s+\S+\s+(\d+)\s+\d+\s+([VDIWEF])\s+([^:]+):\s?(.*)$/)
  return {
    raw,
    id,
    pid: m?.[1] || '',
    level: m?.[2] || 'V',
    tag: m?.[3].trim() || '',
    short: m ? m[2] + '/' + m[3].trim() + ': ' + m[4] : raw
  }
}

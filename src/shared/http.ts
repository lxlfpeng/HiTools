export const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const
export interface HttpRequest {
  method: (typeof methods)[number]
  url: string
  headers: [string, string][]
  body?: string
  timeout: number
}
export interface HttpResponse {
  status: number
  statusText: string
  headers: [string, string][]
  body: string | null
  bytes: number
  elapsed: number
  truncated: boolean
}
export interface HttpBridge {
  send: (request: HttpRequest) => Promise<HttpResponse | { error: string }>
  cancel: () => void
}

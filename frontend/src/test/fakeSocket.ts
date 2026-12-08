import type { ServerMessage } from '@grooveboard/shared'
import type { SocketLike } from '../realtime/session'

/** Stands in for the browser WebSocket in tests. */
export class FakeSocket implements SocketLike {
  static last: FakeSocket | null = null
  readyState = 0
  sent: string[] = []
  onopen: ((ev?: unknown) => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  onclose: ((ev?: unknown) => void) | null = null
  onerror: ((ev?: unknown) => void) | null = null

  constructor(public url: string) {
    FakeSocket.last = this
  }
  send(data: string) {
    this.sent.push(data)
  }
  close() {
    this.readyState = 3
    this.onclose?.()
  }
  open() {
    this.readyState = 1
    this.onopen?.()
  }
  receive(msg: ServerMessage) {
    this.onmessage?.({ data: JSON.stringify(msg) })
  }
  messages() {
    return this.sent.map(s => JSON.parse(s) as { type: string } & Record<string, unknown>)
  }
  /** Opens and answers hello the way the service does. */
  join(items: Extract<ServerMessage, { type: 'state' }>['items'] = [], peers: { id: string; name: string; color: string }[] = []) {
    this.open()
    this.receive({ type: 'welcome', you: 'me', peers, meta: { title: '', pages: 1, background: 'blank' } })
    this.receive({ type: 'state', items, done: true })
  }
}

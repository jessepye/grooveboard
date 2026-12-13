// The cost breaker: switches GrooveBoard's realtime side off when it costs more than
// you said it may. Adapted from WNIT's breaker (same idea, same knobs).
//
// AWS has no setting that caps a bill. The WebSocket API is open to anyone with a board
// link, and every message, and every copy of it sent to the others on a board, is billed.
// So every 5 minutes this reads AWS's usage counters (CloudWatch: WebSocket messages and
// connections, accounts API requests, Lambda runs and run time, DynamoDB reads and
// writes, CloudFront requests and bytes), prices them at list prices, and trips when the
// last hour or the last day comes to more than the limits in infra/deploy.sh. The
// counters lag a few minutes; the bill lags up to a day, so the bill is the backstop
// instead: an AWS Budget publishes to SNS when the month's actual GrooveBoard spending
// passes its limit, which trips it too.
//
// Tripped means:
//   - the WebSocket API's stage is throttled to 0 (API Gateway refuses every connection
//     and message before anything billable runs),
//   - the realtime Lambda may run 0 copies (a second lock on the same door),
//   - the accounts API's stage is throttled to 0 too (signing in still works, but the
//     boards list and settings stay as each device last had them).
// The website itself stays up (S3 + CloudFront cost next to nothing) and says the board
// can't connect. It stays off until someone turns it back on: the "Breaker" workflow on
// GitHub, or the payload {"action": "on"}. Turning it on starts the count again from that
// moment, so the spending that tripped it doesn't trip it again.
//
// The estimate ignores free tiers, so it runs high, never low.

export const HOUR = 3600_000
export const DAY = 24 * HOUR
export const PERIOD_S = 300 // usage is counted in 5-minute buckets

// List prices in us-east-1 (December 2026), in dollars.
export const PRICES = {
  apiMessage: 1.0 / 1e6, // WebSocket messages, each 32 KB counted as one, both directions
  httpRequest: 1.0 / 1e6, // HTTP API (the accounts API) requests
  apiConnectionMinute: 0.25 / 1e6,
  assumedMinutesPerConnection: 60, // counted from connects; generous on purpose
  lambdaGbSecond: 0.0000133334, // arm64
  lambdaRun: 0.2 / 1e6,
  logsPerRun: (0.5 / 1e9) * 300, // about 300 bytes of log per run, at $0.50 per GB
  dynamoRead: 0.125 / 1e6, // on-demand, per read unit
  dynamoWrite: 0.625 / 1e6, // per write unit
  cdnGb: 0.085, // data to visitors, North America and Europe
  cdnRequest: 0.01 / 1e4, // HTTPS
}

export interface BreakerConfig {
  apiId: string
  stage: string
  realtimeFunction: string
  realtimeMemoryMb: number
  /** Reserved concurrency to restore when switched back on; null or 0 for none. */
  realtimeConcurrency?: number | null
  tableName: string
  distributionId?: string
  /** The accounts API (an HTTP API) and its function, if there is one. */
  accountApiId?: string
  accountFunction?: string
  accountMemoryMb?: number
  hourly: number
  daily: number
  monthly?: number
  /** This function's name, for the "turn it back on" instructions. */
  functionName?: string
}

export interface Metric {
  key: string
  ns: string
  name: string
  dims: Record<string, string>
  /** CloudFront's counters live in us-east-1, whatever region the stack is in. */
  global?: boolean
}

export interface BreakerState {
  tripped: boolean
  trippedAt?: string
  reason?: string
  resetAt?: number
}

export interface BreakerAws {
  stats(metric: Metric, from: number, to: number, periodS: number): Promise<{ t: number; sum: number }[]>
  getState(): Promise<BreakerState | null>
  putState(state: BreakerState): Promise<void>
  /** off: throttle the WebSocket stage to 0; on: back to its normal limits. */
  setThrottle(on: boolean): Promise<void>
  /** The same for the accounts API's stage. */
  setAccountThrottle(on: boolean): Promise<void>
  /** n = 0 stops the function; null removes the reservation. */
  setConcurrency(fn: string, n: number | null): Promise<void>
  notify(subject: string, text: string): Promise<void>
}

export function metricsFor(cfg: BreakerConfig): Metric[] {
  const api = { ApiId: cfg.apiId, Stage: cfg.stage }
  const fn = { FunctionName: cfg.realtimeFunction }
  const table = { TableName: cfg.tableName }
  const cdn = { DistributionId: cfg.distributionId ?? '', Region: 'Global' }
  return [
    { key: 'messages', ns: 'AWS/ApiGateway', name: 'MessageCount', dims: api },
    { key: 'connects', ns: 'AWS/ApiGateway', name: 'ConnectCount', dims: api },
    { key: 'runs', ns: 'AWS/Lambda', name: 'Invocations', dims: fn },
    { key: 'ms', ns: 'AWS/Lambda', name: 'Duration', dims: fn },
    { key: 'reads', ns: 'AWS/DynamoDB', name: 'ConsumedReadCapacityUnits', dims: table },
    { key: 'writes', ns: 'AWS/DynamoDB', name: 'ConsumedWriteCapacityUnits', dims: table },
    { key: 'cdnRequests', ns: 'AWS/CloudFront', name: 'Requests', dims: cdn, global: true },
    { key: 'cdnBytes', ns: 'AWS/CloudFront', name: 'BytesDownloaded', dims: cdn, global: true },
    { key: 'accountRequests', ns: 'AWS/ApiGateway', name: 'Count', dims: { ApiId: cfg.accountApiId ?? '' } },
    { key: 'accountRuns', ns: 'AWS/Lambda', name: 'Invocations', dims: { FunctionName: cfg.accountFunction ?? '' } },
    { key: 'accountMs', ns: 'AWS/Lambda', name: 'Duration', dims: { FunctionName: cfg.accountFunction ?? '' } },
  ].filter(m => Object.values(m.dims).every(Boolean))
}

const round = (x: number) => Math.round(x * 10000) / 10000

/** Dollars for some usage: {api, lambda, table, cdn, total}. */
export function estimate(u: Record<string, number>, cfg: Pick<BreakerConfig, 'realtimeMemoryMb' | 'accountMemoryMb'>, p = PRICES) {
  const n = (k: string) => Number(u[k]) || 0
  const lambda = (runs: number, ms: number, mb: number) => runs * (p.lambdaRun + p.logsPerRun) + (ms / 1000) * (mb / 1024) * p.lambdaGbSecond
  const parts = {
    api: n('messages') * p.apiMessage + n('connects') * p.assumedMinutesPerConnection * p.apiConnectionMinute
      + n('accountRequests') * p.httpRequest,
    lambda: lambda(n('runs'), n('ms'), cfg.realtimeMemoryMb) + lambda(n('accountRuns'), n('accountMs'), cfg.accountMemoryMb ?? 256),
    table: n('reads') * p.dynamoRead + n('writes') * p.dynamoWrite,
    cdn: (n('cdnBytes') / 1e9) * p.cdnGb + n('cdnRequests') * p.cdnRequest,
  }
  const total = Object.values(parts).reduce((a, b) => a + b, 0)
  return Object.fromEntries([...Object.entries(parts), ['total', total]].map(([k, v]) => [k, round(v as number)])) as
    Record<keyof typeof parts | 'total', number>
}

/** Adds up each counter's 5-minute buckets that overlap [from, now]. */
export function totals(series: Record<string, { t: number; sum: number }[]>, from: number) {
  const out: Record<string, number> = {}
  for (const [key, points] of Object.entries(series)) {
    out[key] = points.filter(pt => pt.t + PERIOD_S * 1000 > from).reduce((a, pt) => a + (Number(pt.sum) || 0), 0)
  }
  return out
}

/** Results go somewhere public (the workflow summary); AWS errors carry ARNs. */
export const scrub = (text: string) => String(text).replace(/\b\d{12}\b/g, '<account>')

const money = (x: number) => `$${x.toFixed(2)}`

type Spending = { hour: ReturnType<typeof estimate>; day: ReturnType<typeof estimate>; since?: string }

export function createBreaker({ aws, config, now = Date.now, log = () => {} }: {
  aws: BreakerAws
  config: BreakerConfig
  now?: () => number
  log?: (...args: unknown[]) => void
}) {
  const cfg = config
  const metrics = metricsFor(cfg)

  // The switches, in the order they're flipped. Each is tried even if another fails.
  const switches: [string, (on: boolean) => Promise<void>][] = [
    ['the WebSocket API (throttled to 0)', on => aws.setThrottle(on)],
    ['the realtime function (0 copies)', on => aws.setConcurrency(cfg.realtimeFunction, on ? cfg.realtimeConcurrency || null : 0)],
    ...(cfg.accountApiId ? [['the accounts API (throttled to 0)', (on: boolean) => aws.setAccountThrottle(on)] as [string, (on: boolean) => Promise<void>]] : []),
  ]

  async function flip(on: boolean) {
    const done: string[] = []
    const failed: string[] = []
    for (const [name, set] of switches) {
      try {
        await set(on)
        done.push(name)
      } catch (err) {
        const e = err as { name?: string; message?: string }
        failed.push(scrub(`${name}: ${e?.name ?? 'Error'}: ${e?.message ?? err}`))
        log(`[breaker] couldn't switch ${on ? 'on' : 'off'} ${name}:`, err)
      }
    }
    return { done, failed }
  }

  async function spending(state: BreakerState | null): Promise<Spending> {
    const t = now()
    const resetAt = Number(state?.resetAt) || 0
    const from = Math.max(t - DAY, resetAt)
    const hourFrom = Math.max(t - HOUR, resetAt)
    // After a reset, only buckets that start after it count: the bucket straddling the
    // reset holds the spending that tripped it, and would trip it again at once.
    const series = Object.fromEntries(await Promise.all(metrics.map(async m => {
      const points = await aws.stats(m, from, t, PERIOD_S)
      return [m.key, resetAt ? points.filter(pt => pt.t >= resetAt) : points] as const
    })))
    return {
      hour: estimate(totals(series, hourFrom), cfg),
      day: estimate(totals(series, from), cfg),
      since: resetAt > t - DAY ? new Date(resetAt).toISOString() : undefined,
    }
  }

  function overLimit({ hour, day }: Spending) {
    if (cfg.hourly > 0 && hour.total > cfg.hourly) return `about ${money(hour.total)} in the last hour (the limit is ${money(cfg.hourly)})`
    if (cfg.daily > 0 && day.total > cfg.daily) return `about ${money(day.total)} in the last day (the limit is ${money(cfg.daily)})`
    return null
  }

  const limits = () => ({ hourly: cfg.hourly, daily: cfg.daily, monthly: cfg.monthly || undefined })

  async function trip(reason: string, spent?: Spending) {
    const { done, failed } = await flip(false)
    const at = new Date(now()).toISOString()
    try {
      await aws.putState({ tripped: true, trippedAt: at, reason })
    } catch (err) {
      log("[breaker] couldn't save that it tripped:", err)
    }
    const fn = cfg.functionName || '<BreakerFunctionName>'
    const lines = [
      `GrooveBoard's cost breaker switched off its realtime side at ${at}: ${reason}.`,
      '',
      `Off now: ${done.join(', ') || 'nothing'}.`,
      ...(failed.length ? ['', 'These did NOT switch off. Switch them off in the AWS console:', ...failed.map(f => `  - ${f}`)] : []),
      '',
      'The website still loads, but boards can\'t connect: nothing new is saved or shared',
      'until you turn this back on.',
      ...(spent ? ['', `Estimated from usage, before free tiers: ${money(spent.hour.total)} in the last hour, ${money(spent.day.total)} in the last day.`] : []),
      '',
      'Before turning it back on, find out what happened: infra/README.md, "The cost breaker".',
      'To turn it back on: GitHub -> Actions -> Breaker -> Run workflow -> "on".',
      'Or in AWS CloudShell:',
      `  aws lambda invoke --function-name ${fn} --payload '{"action": "on"}' --cli-binary-format raw-in-base64-out out.json && cat out.json`,
    ]
    try {
      await aws.notify('GrooveBoard switched off its realtime side', lines.join('\n'))
    } catch (err) {
      log("[breaker] couldn't send the email:", err)
    }
    log(`[breaker] TRIPPED: ${reason}`)
    return { tripped: true, trippedAt: at, reason, off: done, failed, ...(spent ?? {}), limits: limits() }
  }

  async function check({ dryRun = false } = {}) {
    const state = await aws.getState()
    if (state?.tripped) {
      // Off stays off: a deploy can put the stage's throttling back to its template values.
      if (!dryRun) await flip(false)
      return { tripped: true, trippedAt: state.trippedAt, reason: state.reason, limits: limits() }
    }
    const spent = await spending(state)
    log(JSON.stringify({ hour: spent.hour.total, day: spent.day.total }))
    const over = overLimit(spent)
    if (over && !dryRun) return trip(`estimated spending reached ${over}`, spent)
    return { tripped: false, ...spent, limits: limits(), ...(over ? { wouldTrip: over } : {}) }
  }

  async function reset() {
    const { done, failed } = await flip(true)
    const at = new Date(now()).toISOString()
    await aws.putState({ tripped: false, resetAt: now() })
    try {
      await aws.notify("GrooveBoard's realtime side is back on", [
        `Turned back on at ${at}: ${done.join(', ') || 'nothing'}.`,
        ...failed.map(f => `Couldn't turn on ${f}`),
      ].join('\n'))
    } catch (err) {
      log("[breaker] couldn't send the email:", err)
    }
    return { tripped: false, on: done, failed, countingFrom: at, limits: limits() }
  }

  async function handle(event: { action?: string; Records?: { EventSource?: string; Sns?: unknown }[] } = {}) {
    // AWS Budgets publishes to SNS when the month's bill passes the limit. Its message
    // names the account, so it isn't passed on.
    if (Array.isArray(event.Records) && event.Records.some(r => r?.Sns || r?.EventSource === 'aws:sns')) {
      const limit = cfg.monthly ? ` of ${money(Number(cfg.monthly))}` : ''
      return trip(`AWS Budgets says this month's GrooveBoard bill passed its limit${limit}`)
    }
    switch (event.action) {
      case 'check':
        return check()
      case 'status':
        return check({ dryRun: true })
      case 'off':
        return trip('switched off by hand')
      case 'on':
        return reset()
      default:
        throw new Error(`Unknown action ${JSON.stringify(event.action)}: use "status", "check", "off" or "on".`)
    }
  }

  return { handle }
}

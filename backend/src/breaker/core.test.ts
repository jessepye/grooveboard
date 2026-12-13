import { beforeEach, describe, expect, it } from 'vitest'
import { HOUR, PRICES, createBreaker, estimate, scrub, totals, type BreakerAws, type BreakerState, type Metric } from './core'

const NOW = 1_800_000_000_000

/** Fake AWS: usage per metric key, and a record of what the breaker switched. */
class FakeAws implements BreakerAws {
  usage: Record<string, { t: number; sum: number }[]> = {}
  state: BreakerState | null = null
  calls: string[] = []
  notes: { subject: string; text: string }[] = []
  failing = new Set<string>()

  async stats(m: Metric) {
    return this.usage[m.key] ?? []
  }
  async getState() {
    return this.state
  }
  async putState(s: BreakerState) {
    this.state = s
  }
  async setThrottle(on: boolean) {
    if (this.failing.has('throttle')) throw new Error('AccessDenied for arn:aws:apigateway:us-east-1:123456789012:/apis/x')
    this.calls.push(`throttle ${on ? 'on' : 'off'}`)
  }
  async setAccountThrottle(on: boolean) {
    this.calls.push(`accounts ${on ? 'on' : 'off'}`)
  }
  async setConcurrency(fn: string, n: number | null) {
    this.calls.push(`concurrency ${fn} ${n}`)
  }
  async notify(subject: string, text: string) {
    this.notes.push({ subject, text })
  }
}

const config = {
  apiId: 'api1', stage: 'live', realtimeFunction: 'rt-fn', realtimeMemoryMb: 256,
  tableName: 'tbl', distributionId: 'dist', hourly: 1, daily: 5, monthly: 20,
  functionName: 'breaker-fn',
}

describe('estimate', () => {
  it('prices WebSocket messages, Lambda, DynamoDB and CloudFront', () => {
    const e = estimate({ messages: 1e6, connects: 0, runs: 0, ms: 0, reads: 0, writes: 0, cdnRequests: 0, cdnBytes: 0 }, config)
    expect(e.api).toBeCloseTo(PRICES.apiMessage * 1e6, 4)
    expect(e.total).toBeCloseTo(1, 2)
    const lambda = estimate({ runs: 1e6, ms: 1e6 * 50 }, config)
    expect(lambda.lambda).toBeGreaterThan(0.2)
  })
})

describe('estimate, with the accounts API', () => {
  it('prices its requests and its function', () => {
    const e = estimate({ accountRequests: 1e6 }, config)
    expect(e.api).toBeCloseTo(PRICES.httpRequest * 1e6, 4)
    expect(estimate({ accountRuns: 1e6, accountMs: 1e6 * 50 }, { ...config, accountMemoryMb: 256 }).lambda).toBeGreaterThan(0.2)
  })
})

describe('totals', () => {
  it('adds up only the 5-minute buckets that overlap the window', () => {
    const series = { messages: [{ t: NOW - 2 * HOUR, sum: 100 }, { t: NOW - 10 * 60_000, sum: 5 }, { t: NOW - 60_000, sum: 7 }] }
    expect(totals(series, NOW - HOUR)).toEqual({ messages: 12 })
  })
})

describe('the cost breaker', () => {
  let aws: FakeAws
  const breaker = () => createBreaker({ aws, config, now: () => NOW })
  beforeEach(() => {
    aws = new FakeAws()
  })

  it('does nothing while spending is under the limits', async () => {
    aws.usage.messages = [{ t: NOW - 60_000, sum: 1000 }]
    const r = await breaker().handle({ action: 'check' })
    expect(r).toMatchObject({ tripped: false })
    expect(aws.calls).toEqual([])
  })

  it('switches the realtime API off when the last hour costs too much, and says so', async () => {
    aws.usage.messages = [{ t: NOW - 60_000, sum: 2e6 }] // about $2
    const r = await breaker().handle({ action: 'check' })
    expect(r).toMatchObject({ tripped: true })
    expect(aws.calls).toEqual(['throttle off', 'concurrency rt-fn 0'])
    expect(aws.state).toMatchObject({ tripped: true })
    expect(aws.notes[0].subject).toMatch(/switched off/i)
    expect(aws.notes[0].text).toContain('breaker-fn')
  })

  it('trips on the daily limit too', async () => {
    aws.usage.messages = Array.from({ length: 20 }, (_, i) => ({ t: NOW - (i + 2) * HOUR, sum: 3e5 })) // $6 over the day
    expect(await breaker().handle({ action: 'check' })).toMatchObject({ tripped: true })
  })

  it('stays off until switched back on, then counts from that moment', async () => {
    aws.usage.messages = [{ t: NOW - 60_000, sum: 2e6 }]
    await breaker().handle({ action: 'check' })
    aws.calls = []
    expect(await breaker().handle({ action: 'check' })).toMatchObject({ tripped: true })
    // While off, each check switches off again: a deploy may have reset the stage.
    expect(aws.calls).toEqual(['throttle off', 'concurrency rt-fn 0'])
    expect(aws.notes).toHaveLength(1)
    aws.calls = []

    expect(await breaker().handle({ action: 'on' })).toMatchObject({ tripped: false })
    expect(aws.calls).toEqual(['throttle on', 'concurrency rt-fn null'])
    expect(aws.state).toEqual({ tripped: false, resetAt: NOW })
    // The spending that tripped it happened before the reset, so it doesn't count.
    expect(await breaker().handle({ action: 'check' })).toMatchObject({ tripped: false })
  })

  it('reports without switching anything on "status"', async () => {
    aws.usage.messages = [{ t: NOW - 60_000, sum: 2e6 }]
    const r = await breaker().handle({ action: 'status' })
    expect(r).toMatchObject({ tripped: false, wouldTrip: expect.stringContaining('last hour') })
    expect(aws.calls).toEqual([])
  })

  it('trips when AWS Budgets says the month’s bill passed its limit', async () => {
    const r = await breaker().handle({ Records: [{ EventSource: 'aws:sns', Sns: { Message: 'account 123456789012 over budget' } }] })
    expect(r).toMatchObject({ tripped: true, reason: expect.stringContaining('$20.00') })
  })

  it('keeps switching the rest off when one switch fails, and says which failed', async () => {
    aws.failing.add('throttle')
    const r = await breaker().handle({ action: 'off' })
    expect(aws.calls).toEqual(['concurrency rt-fn 0'])
    expect(r).toMatchObject({ tripped: true, failed: [expect.stringContaining('AccessDenied')] })
  })

  it('switches the accounts API off and on with the rest, when there is one', async () => {
    const withAccounts = () => createBreaker({ aws, config: { ...config, accountApiId: 'acc1', accountFunction: 'acc-fn' }, now: () => NOW })
    aws.usage.accountRequests = [{ t: NOW - 60_000, sum: 2e6 }] // about $2 of requests
    expect(await withAccounts().handle({ action: 'check' })).toMatchObject({ tripped: true })
    expect(aws.calls).toEqual(['throttle off', 'concurrency rt-fn 0', 'accounts off'])
    aws.calls = []
    await withAccounts().handle({ action: 'on' })
    expect(aws.calls).toEqual(['throttle on', 'concurrency rt-fn null', 'accounts on'])
  })

  it('refuses unknown actions', async () => {
    await expect(breaker().handle({ action: 'explode' })).rejects.toThrow('Unknown action')
  })
})

describe('scrub', () => {
  it('keeps the AWS account id out of public output', () => {
    expect(scrub('arn:aws:lambda:us-east-1:123456789012:function:x')).toBe('arn:aws:lambda:us-east-1:<account>:function:x')
  })
})

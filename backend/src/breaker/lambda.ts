// The cost breaker wired to AWS (the logic is in core.ts). Runs every 5 minutes, on an
// AWS Budgets alarm (SNS), and by hand: {"action": "status" | "check" | "off" | "on"}.

import { ApiGatewayV2Client, UpdateStageCommand } from '@aws-sdk/client-apigatewayv2'
import { CloudWatchClient, GetMetricStatisticsCommand } from '@aws-sdk/client-cloudwatch'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DeleteFunctionConcurrencyCommand, LambdaClient, PutFunctionConcurrencyCommand } from '@aws-sdk/client-lambda'
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns'
import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb'
import { createBreaker, scrub, type BreakerAws, type BreakerState } from './core'

const env = process.env
const num = (v: string | undefined, fallback = 0) => (v === undefined || v === '' ? fallback : Number(v))

const cloudwatch = new CloudWatchClient({})
const cloudwatchGlobal = new CloudWatchClient({ region: 'us-east-1' })
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}))
const apigw = new ApiGatewayV2Client({})
const lambda = new LambdaClient({})
const sns = new SNSClient({})
const STATE_KEY = { pk: 'BREAKER', sk: 'S' }

const aws: BreakerAws = {
  async stats(m, from, to, periodS) {
    const res = await (m.global ? cloudwatchGlobal : cloudwatch).send(new GetMetricStatisticsCommand({
      Namespace: m.ns, MetricName: m.name,
      Dimensions: Object.entries(m.dims).map(([Name, Value]) => ({ Name, Value })),
      StartTime: new Date(from - periodS * 1000), EndTime: new Date(to),
      Period: periodS, Statistics: ['Sum'],
    }))
    return (res.Datapoints ?? []).map(d => ({ t: d.Timestamp!.getTime(), sum: d.Sum ?? 0 }))
  },
  async getState() {
    const res = await db.send(new GetCommand({ TableName: env.TABLE_NAME, Key: STATE_KEY, ConsistentRead: true }))
    return (res.Item?.state as BreakerState | undefined) ?? null
  },
  async putState(state) {
    await db.send(new PutCommand({ TableName: env.TABLE_NAME, Item: { ...STATE_KEY, state } }))
  },
  async setThrottle(on) {
    await apigw.send(new UpdateStageCommand({
      ApiId: env.API_ID, StageName: env.STAGE,
      DefaultRouteSettings: on
        ? { ThrottlingRateLimit: num(env.THROTTLE_RATE, 100), ThrottlingBurstLimit: num(env.THROTTLE_BURST, 200) }
        : { ThrottlingRateLimit: 0, ThrottlingBurstLimit: 0 },
    }))
  },
  async setAccountThrottle(on) {
    if (!env.ACCOUNT_API_ID) return
    await apigw.send(new UpdateStageCommand({
      ApiId: env.ACCOUNT_API_ID, StageName: '$default',
      DefaultRouteSettings: on
        ? { ThrottlingRateLimit: num(env.ACCOUNT_THROTTLE_RATE, 50), ThrottlingBurstLimit: num(env.ACCOUNT_THROTTLE_BURST, 100) }
        : { ThrottlingRateLimit: 0, ThrottlingBurstLimit: 0 },
    }))
  },
  async setConcurrency(fn, n) {
    if (n === null) await lambda.send(new DeleteFunctionConcurrencyCommand({ FunctionName: fn }))
    else await lambda.send(new PutFunctionConcurrencyCommand({ FunctionName: fn, ReservedConcurrentExecutions: n }))
  },
  async notify(subject, text) {
    if (env.NEWS_TOPIC) await sns.send(new PublishCommand({ TopicArn: env.NEWS_TOPIC, Subject: subject, Message: text }))
  },
}

const breaker = createBreaker({
  aws,
  config: {
    apiId: env.API_ID ?? '',
    stage: env.STAGE ?? '',
    realtimeFunction: env.REALTIME_FUNCTION ?? '',
    realtimeMemoryMb: num(env.REALTIME_MEMORY_MB, 256),
    realtimeConcurrency: num(env.REALTIME_CONCURRENCY) || null,
    tableName: env.TABLE_NAME ?? '',
    distributionId: env.DISTRIBUTION_ID,
    accountApiId: env.ACCOUNT_API_ID || undefined,
    accountFunction: env.ACCOUNT_FUNCTION || undefined,
    accountMemoryMb: num(env.ACCOUNT_MEMORY_MB, 256),
    hourly: num(env.HOURLY_LIMIT),
    daily: num(env.DAILY_LIMIT),
    monthly: num(env.MONTHLY_LIMIT),
    functionName: env.AWS_LAMBDA_FUNCTION_NAME,
  },
  log: (...args) => console.log(...args),
})

/** Keeps the AWS account ID out of what it returns (the workflow prints it publicly). */
export const handler = async (event: Parameters<typeof breaker.handle>[0]) =>
  JSON.parse(scrub(JSON.stringify(await breaker.handle(event))))

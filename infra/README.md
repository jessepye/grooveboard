# Running GrooveBoard on AWS

Everything is in one CloudFormation stack, `grooveboard`, in `us-east-1`
(`template.yaml`). GitHub Actions deploys it after every merge to `main`
(`.github/workflows/deploy.yml` runs `deploy.sh`).

```
browser ── https://grooveboard.online ──▶ CloudFront ──▶ S3 (the built frontend)
        └─ wss://ws.grooveboard.online ──▶ API Gateway (WebSocket) ──▶ Lambda "realtime" ──▶ DynamoDB
                                                                         └─ sends changes to the board's other connections
DynamoDB TTL (30 days) ──▶ stream ──▶ Lambda "cleanup" (deletes expired boards)
every 5 minutes ──▶ Lambda "breaker" (prices the usage; switches the realtime service off when over budget)
```

Nothing runs while nobody uses it: the bill follows use (see "What it costs").

## Deploy from GitHub (one-time setup)

1. **Make the deploy role.** Signed in to AWS as an admin, either from `infra/` in a clone
   of this repository (with the AWS CLI), or in AWS CloudShell after fetching the file into
   a folder of its own (CloudShell keeps your home folder, and other projects' files may
   have the same name):

   ```sh
   mkdir -p ~/grooveboard && cd ~/grooveboard
   curl -fsSO https://raw.githubusercontent.com/jessepye/grooveboard/main/infra/github-deploy-role.yaml
   grep RoleName github-deploy-role.yaml   # should say grooveboard-github-deploy
   ```

   Then:

   ```sh
   # An account has only one GitHub sign-in provider; another project (wnit) may have made it.
   P=$(aws iam list-open-id-connect-providers --output text | grep -q token.actions.githubusercontent.com && echo false || echo true)
   aws cloudformation deploy --region us-east-1 --template-file github-deploy-role.yaml \
     --stack-name grooveboard-github-deploy --capabilities CAPABILITY_NAMED_IAM \
     --parameter-overrides CreateGitHubProvider=$P
   aws cloudformation describe-stacks --region us-east-1 --stack-name grooveboard-github-deploy \
     --query "Stacks[0].Outputs[0].OutputValue" --output text
   ```

   The role trusts only workflow runs on `main` of `jessepye/grooveboard`.

2. **Add the repository secrets** (Settings → Secrets and variables → Actions → Secrets):
   - `AWS_DEPLOY_ROLE_ARN`: the ARN printed above. A secret, not a variable: the account
     ID in it stays out of the public logs.
   - `NOTIFY_EMAIL` (optional): where the cost breaker writes when it switches off or on.

3. **Check the domain's DNS is free.** The stack creates the records for `grooveboard.online`,
   `www.grooveboard.online` and `ws.grooveboard.online` in the Route 53 hosted zone. If one
   of them already exists (an old Netlify or relay record), the deploy stops with "already
   exists": delete that record first.

   ```sh
   Z=$(aws route53 list-hosted-zones-by-name --dns-name grooveboard.online \
     --query "HostedZones[?Name=='grooveboard.online.'] | [0].Id" --output text)
   echo "$Z"   # "None": there is no hosted zone for the domain yet (see below)
   aws route53 list-resource-record-sets --no-cli-pager --hosted-zone-id "$Z" --output table
   ```

   If there is no hosted zone, make one, then give the domain's registrar its four name
   servers (Route 53 → Registered domains → the domain → Edit name servers, if Route 53 is
   the registrar). Copy any records the domain still needs (email, for example) into it first.

   ```sh
   aws route53 create-hosted-zone --name grooveboard.online --caller-reference "grooveboard-$(date +%s)" \
     --query DelegationSet.NameServers --output text
   ```

4. **Merge to `main`** (or Actions → Deploy → Run workflow). The first deploy takes 15–30
   minutes: AWS checks the certificate through DNS, then CloudFront spreads the site.

5. **Afterwards:**
   - Click the link in the "AWS Notification – Subscription Confirmation" email, if you set `NOTIFY_EMAIL`.
   - Activate the `project` cost allocation tag (Billing → Cost allocation tags; it shows up
     a day after the first deploy). Until then the monthly budget below sees $0.

To deploy from your own computer instead: `npm ci && ./infra/deploy.sh`, signed in to AWS,
with Node 26, the AWS CLI and the SAM CLI.

## The cost breaker

Anyone can open a board, so someone could run up the bill. The breaker (`backend/src/breaker/`)
runs every 5 minutes, prices the last hour's and day's usage from CloudWatch (API Gateway
messages and connections, Lambda, DynamoDB, CloudFront), and **switches the realtime service
off** when the estimate passes **$3 in an hour** or **$10 in a day**. An AWS Budget does the
same when the month's actual bill for resources tagged `project=grooveboard` passes **$50**.
The limits are in `deploy.sh`.

"Off" means the WebSocket stage's throttling is 0 and the realtime function can't run. The
website stays up and shows "Offline"; boards are kept. While tripped, every check switches
it off again, in case something switched it back on.

Switch it from a phone: Actions → **AWS breaker** → Run workflow → `status`, `off` or `on`.
`on` starts counting again from that moment. Or:

```sh
aws lambda invoke --function-name <BreakerFunctionName output> --cli-binary-format raw-in-base64-out \
  --payload '{"action": "status"}' out.json && cat out.json
```

**Kill switch** without the breaker: deploy with `RealtimeDisabled=1` (in `deploy.sh`'s
parameters). New connections are refused at once.

## What it costs

The fixed part is the Route 53 hosted zone (~$0.50 a month). The rest follows use; most of
it is API Gateway, which bills each message, **including each copy** the service sends to
the other people on a board ($1 per million).

| | about |
|---|---|
| Nobody using it | $0 (plus the hosted zone) |
| Two people drawing for an hour | $0.05–0.10 |
| Five people drawing for an hour | $0.30–0.50 |
| A class of 25 drawing for an hour | $1.00–1.50 |
| Storage | ~$0.25 a GB-month; a busy board is under 1 MB |

The browser keeps the copies down: cursors and ink-being-drawn are paced so a whole room
sends about 40 copies a second of each, and switch off in big rooms (cursors past 9 people,
ink-in-progress past 6); finished strokes always go to everyone. Abuse is bounded by the
per-connection rate limit (200 messages per 10 s), 50 connections per IP address, 40 people
per board, the stage throttle (500 messages a second in all), and then the breaker.

## Settings worth knowing

| Where | What |
|---|---|
| `deploy.sh` | breaker limits, stage throttle, kill switch, domain |
| `shared/src/limits.ts` | board and message limits, retention days, rate limit (shared by browser and service) |
| `template.yaml` `RealtimeFunction` | memory (keep the breaker's `REALTIME_MEMORY_MB` in step) |
| `frontend/src/realtime/session.ts` | `ROOM_COPIES_PER_SECOND` and the pacing |

## Where to look when something's wrong

- **Logs:** CloudWatch → Log groups → `/aws/lambda/grooveboard-RealtimeFunction-…` (14 days).
  Refused connections and messages are logged with a reason, never with an IP address.
- **The site says "Offline" for everyone:** the breaker may have tripped (Actions → AWS
  breaker → `status`), or `RealtimeDisabled` is `1`.
- **Deploy fails at the certificate:** the hosted zone's name servers must be the ones the
  domain registrar lists (Route 53 → Hosted zones → NS record vs. Registered domains).

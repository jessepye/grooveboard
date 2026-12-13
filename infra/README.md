# Running GrooveBoard on AWS

Everything is in one CloudFormation stack, `grooveboard`, in `us-east-1`
(`template.yaml`). GitHub Actions deploys it after every merge to `main`
(`.github/workflows/deploy.yml` runs `deploy.sh`).

```
browser ── https://grooveboard.online ──▶ CloudFront ──▶ S3 (the built frontend)
        ├─ wss://ws.grooveboard.online ──▶ API Gateway (WebSocket) ──▶ Lambda "realtime" ──▶ DynamoDB
        │                                                                └─ sends changes to the board's other connections
        ├─ Cognito (sign-up, sign-in, codes by email)
        ├─ https://auth.grooveboard.online ──▶ Cognito's sign-in domain ──▶ Google ("Continue with Google", once set up)
        └─ https://api.grooveboard.online ──▶ API Gateway (HTTP, checks the Cognito token) ──▶ Lambda "account" ──▶ DynamoDB
                                                                                                  └─ closes connections to boards their owner deleted
DynamoDB TTL (30 days) ──▶ stream ──▶ Lambda "cleanup" (deletes expired boards)
every 5 minutes ──▶ Lambda "breaker" (prices the usage; switches the realtime service and accounts API off when over budget)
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
   `www.grooveboard.online`, `ws.grooveboard.online` and `api.grooveboard.online` in the
   Route 53 hosted zone. If one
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

## Accounts

Optional accounts (design: `docs/architecture.md`, "Accounts") are a Cognito user pool and
the accounts API at `https://api.grooveboard.online`: an API Gateway HTTP API that checks
the Cognito token, then one Lambda function that keeps each account's boards list and
settings in the boards' DynamoDB table, and claims, trashes, restores and deletes the boards
the account made. Their stack outputs are `UserPoolId`,
`UserPoolClientId`, `CognitoUrl`, `AccountApiUrl` and, with Google, `AuthUrl`; `deploy.sh`
builds the website with them.

- **The user pool is never deleted with the stack.** It has deletion protection and is kept
  (Retain) if the stack is deleted or the pool would be replaced, since it holds people's
  accounts. Some changes to a user pool's settings replace it: read the change set first.
  To find someone (to help them, or because they asked to be removed): Cognito → User pools
  → `grooveboard-users` → Users, by email. Deleting a user there leaves their boards list in
  the table (keyed by the user's `sub`), and their boards owned by an account nobody can sign
  in to (they still expire 30 days after the last visit); "Delete account" in the app removes
  the list, the settings and the boards.
- **Boards an account made** carry its id (`ownerId`) on their settings item, and the
  table's `owner` index (sparse: only owned boards are in it, with their title and
  `trashedAt`) lists them. The index is written only when a board is claimed, renamed,
  trashed, restored or deleted, not on every visit. When the account function deletes a
  board (to the trash, for good, or with the account), it also closes the connections of
  anyone on it, through the WebSocket API's management endpoint (`WS_MANAGEMENT_ENDPOINT`,
  allowed `execute-api:ManageConnections`).
- **The first deploy with the `owner` index** has DynamoDB build it on the existing table
  (a few minutes for a small table; the deploy waits). Until it is built, the app's list of
  owned boards and the trash read as empty.
- **Email:** Cognito sends the codes itself, from `no-reply@verificationemail.com`, and allows
  about **50 emails a day** for the whole pool. Past that, sign-ups and password resets say
  "GrooveBoard can't send any more emails today" until the next day. Some school email systems may also filter
  that sender. To lift both: verify `grooveboard.online` in SES, ask AWS to move SES out of
  its sandbox, then set the pool's `EmailConfiguration` to `DEVELOPER` with `SourceArn` (the
  SES identity) and `From` (for example `GrooveBoard <hello@grooveboard.online>`).
- **Limits:** the accounts API's stage allows 50 requests a second (bursts of 100;
  `AccountThrottleRate` and `AccountThrottleBurst` in `deploy.sh`). Cognito has its own
  per-account quotas, and locks an account out for a while after repeated wrong passwords.
- **Logs:** `/aws/lambda/grooveboard-AccountFunction-…` (14 days). Refused requests are
  logged with a reason, without board ids; the function never sees an email address.

## Sign in with Google

"Continue with Google" (design: `docs/architecture.md`, "Accounts") is off until the stack
has a Google OAuth client. Without one, nothing of it is deployed and the button doesn't
show. To turn it on, once:

1. **Google Cloud console** (console.cloud.google.com, signed in as whoever should own it):
   create a project, for example `GrooveBoard`, then open **Google Auth Platform**.
   - **Branding:** app name `GrooveBoard`, a support email, the home page
     `https://grooveboard.online`, and under authorized domains `grooveboard.online`.
   - **Audience:** External, then **Publish app** so it is "In production" (in "Testing",
     only listed test users can sign in).
   - **Data access:** nothing to add: GrooveBoard asks only for `openid` and `email`, which
     need no review.
   - **Clients → Create client:** type "Web application". Authorized JavaScript origin
     `https://auth.grooveboard.online`; authorized redirect URI
     `https://auth.grooveboard.online/oauth2/idpresponse`. Copy the client ID and secret.
2. **GitHub:** Settings → Secrets and variables → Actions: add `GOOGLE_CLIENT_ID` and
   `GOOGLE_CLIENT_SECRET`. The secret goes to the stack as a parameter CloudFormation never
   shows (NoEcho); it is never in the repository.
3. **Deploy:** Actions → Deploy → Run workflow (or merge anything). The first deploy with
   Google takes longer: it makes a certificate for `auth.grooveboard.online`, Cognito's
   sign-in domain there (which can take a while to be ready), the Google provider and the
   sign-up trigger.

Then try it: on grooveboard.online, Sign in → Continue with Google, with a new Google
account (it asks when you were born) and with the address of an existing email account
(it opens that account: the first try is turned down by Cognito after linking them, and the
browser tries again by itself; the trigger's log says `sign-in-linked`).

- **Turning it off:** set the secret `GOOGLE_CLIENT_ID` to `off` and deploy. Accounts made
  with Google stay in the pool but can't sign in until it is back on.
- **School Google accounts:** Google Workspace for Education blocks accounts its admin
  marks as under 18 from signing in to apps the school hasn't allowed. Those students see
  Google's "access blocked" page until their school's admin allows GrooveBoard (Admin
  console → Security → API controls → App access control) or lets them use apps that ask
  only for basic sign-in. Email and password still works for them.
- **Logs:** `/aws/lambda/grooveboard-SignUpFunction-…` (14 days): links (`sign-in-linked`)
  and refused email sign-ups for addresses that use Google (`sign-up-refused`), without
  addresses.
- **Cost:** none extra. Google sign-ins count toward Cognito's 10,000 free monthly users like
  any others; the trigger runs only when an account is made.

## The cost breaker

Anyone can open a board, so someone could run up the bill. The breaker (`backend/src/breaker/`)
runs every 5 minutes, prices the last hour's and day's usage from CloudWatch (API Gateway
messages, connections and accounts API requests, Lambda, DynamoDB, CloudFront), and
**switches the realtime service and the accounts API off** when the estimate passes
**$3 in an hour** or **$10 in a day**. An AWS Budget does the
same when the month's actual bill for resources tagged `project=grooveboard` passes **$50**.
The limits are in `deploy.sh`.

"Off" means the WebSocket stage's throttling is 0 and the realtime function can't run, and
the accounts API's stage is throttled to 0 as well. The website stays up and shows
"Offline"; boards are kept. Signing in still works (Cognito isn't switched), but boards
lists and settings stay as each device last had them until it's back on. While tripped, every check switches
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
| Accounts | Cognito: free for the first 10,000 people signing in a month (Lite tier). The accounts API: a few requests each time someone opens the landing page or a board, at $1 per million |

The browser keeps the copies down: cursors and ink-being-drawn are paced so a whole room
sends about 40 copies a second of each, and switch off in big rooms (cursors past 9 people,
ink-in-progress past 6); finished strokes always go to everyone. Abuse is bounded by the
per-connection rate limit (200 messages per 10 s), 50 connections per IP address, 40 people
per board, the stage throttle (500 messages a second in all), and then the breaker.

## Settings worth knowing

| Where | What |
|---|---|
| `deploy.sh` | breaker limits, stage throttles (realtime and accounts), kill switch, domain |
| `shared/src/limits.ts` | board and message limits, retention days, rate limit (shared by browser and service) |
| `template.yaml` `RealtimeFunction` | memory (keep the breaker's `REALTIME_MEMORY_MB` in step) |
| `frontend/src/realtime/session.ts` | `ROOM_COPIES_PER_SECOND` and the pacing |

## Where to look when something's wrong

- **Logs:** CloudWatch → Log groups → `/aws/lambda/grooveboard-RealtimeFunction-…` (14 days).
  Refused connections and messages are logged with a reason, never with an IP address.
- **The site says "Offline" for everyone:** the breaker may have tripped (Actions → AWS
  breaker → `status`), or `RealtimeDisabled` is `1`.
- **"Some changes aren't saved to your account yet" while online:** the breaker may have
  tripped (the accounts API is off with it).
- **"GrooveBoard can't send any more emails today":** Cognito's ~50 emails a day are used
  up ("Accounts" above).
- **Deploy fails at the certificate:** the hosted zone's name servers must be the ones the
  domain registrar lists (Route 53 → Hosted zones → NS record vs. Registered domains).

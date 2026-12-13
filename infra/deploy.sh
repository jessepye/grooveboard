#!/usr/bin/env bash
# Builds and deploys GrooveBoard to AWS: the stack (infra/template.yaml), then the website.
#
# GitHub runs this after every merge to main (.github/workflows/deploy.yml). You can also
# run it yourself from a computer signed in to AWS, or from AWS CloudShell, after
# `npm ci` at the repository root:   ./infra/deploy.sh
#
# The settings live here, so changing one is a pull request like any other change.
# NotifyEmail comes from the environment (NOTIFY_EMAIL, a GitHub secret in the workflow),
# so the address stays out of git; when it's not set, the stack keeps the one it has.
# The same for "Continue with Google": GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (GitHub
# secrets; infra/README.md, "Sign in with Google"). Never set, it stays off; set
# GOOGLE_CLIENT_ID to "off" to turn it off again.
#
# The cost breaker switches the realtime service off when the estimated spending passes
# $3 in an hour or $10 in a day, or this month's bill for GrooveBoard passes $50
# (infra/README.md, "The cost breaker"). An idle day costs nothing; a busy classroom of
# 25 drawing for an hour costs about $1.50 (infra/README.md, "What it costs").
set -euo pipefail
cd "$(dirname "$0")/.."

STACK="${GROOVEBOARD_STACK:-grooveboard}"
REGION=us-east-1   # CloudFront takes certificates only from us-east-1
DOMAIN="${GROOVEBOARD_DOMAIN:-grooveboard.online}"

echo "── Building the Lambda functions"
npm run build -w @grooveboard/backend

echo "── Finding the hosted zone of $DOMAIN"
ZONE_ID=$(aws route53 list-hosted-zones-by-name --dns-name "$DOMAIN." \
  --query "HostedZones[?Name=='$DOMAIN.' && Config.PrivateZone==\`false\`] | [0].Id" --output text)
ZONE_ID="${ZONE_ID#/hostedzone/}"
if [ -z "$ZONE_ID" ] || [ "$ZONE_ID" = "None" ]; then
  echo "No public Route 53 hosted zone for $DOMAIN in this account." >&2
  exit 1
fi

params=(
  "Domain=$DOMAIN"
  "HostedZoneId=$ZONE_ID"
  "BreakerHourly=3"
  "BreakerDaily=10"
  "BreakerMonthly=50"
  "ThrottleRate=500"
  "ThrottleBurst=1000"
  "AccountThrottleRate=50"
  "AccountThrottleBurst=100"
)
if [ -n "${NOTIFY_EMAIL:-}" ]; then params+=("NotifyEmail=$NOTIFY_EMAIL"); fi
if [ "${GOOGLE_CLIENT_ID:-}" = "off" ]; then
  params+=("GoogleClientId=")
elif [ -n "${GOOGLE_CLIENT_ID:-}" ]; then
  if [ -z "${GOOGLE_CLIENT_SECRET:-}" ]; then
    echo "GOOGLE_CLIENT_ID is set but GOOGLE_CLIENT_SECRET isn't: set both (infra/README.md, \"Sign in with Google\")." >&2
    exit 1
  fi
  params+=("GoogleClientId=$GOOGLE_CLIENT_ID" "GoogleClientSecret=$GOOGLE_CLIENT_SECRET")
fi

echo "── Deploying the stack $STACK"
# No `sam build`: backend/build.mjs already bundled each function into backend/dist/.
sam deploy \
  --template-file infra/template.yaml \
  --stack-name "$STACK" \
  --region "$REGION" \
  --resolve-s3 \
  --s3-prefix "$STACK" \
  --capabilities CAPABILITY_IAM \
  --no-confirm-changeset \
  --no-fail-on-empty-changeset \
  --tags project=grooveboard \
  --parameter-overrides "${params[@]}"

output() {
  local v
  v=$(aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text)
  if [ "$v" = "None" ]; then v=""; fi   # an output the stack doesn't have (AuthUrl without Google)
  echo "$v"
}
BUCKET=$(output SiteBucketName)
DISTRIBUTION=$(output DistributionId)
WS_URL=$(output RealtimeUrl)
API_URL=$(output AccountApiUrl)

AUTH_URL=$(output AuthUrl)

echo "── Building the website (realtime service: $WS_URL, accounts: $API_URL, Google: ${AUTH_URL:-off})"
# VITE_COGNITO_DOMAIN set to "off" (not empty, which would mean the local server) hides
# "Continue with Google".
VITE_WS_URL="$WS_URL" VITE_API_URL="$API_URL" \
  VITE_COGNITO_URL="$(output CognitoUrl)" VITE_COGNITO_CLIENT_ID="$(output UserPoolClientId)" \
  VITE_COGNITO_DOMAIN="${AUTH_URL:-off}" \
  npm run build -w @grooveboard/frontend

echo "── Uploading the website"
# File names under assets/ change with their content: cache them for a year, and keep old
# ones, so a tab opened before this deploy can still load what it asks for.
aws s3 sync frontend/dist/assets "s3://$BUCKET/assets" --region "$REGION" \
  --cache-control "public, max-age=31536000, immutable" --only-show-errors
# Everything else (index.html, the icon) is checked again on every visit.
aws s3 sync frontend/dist "s3://$BUCKET" --region "$REGION" --exclude "assets/*" \
  --cache-control "public, max-age=0, must-revalidate" --only-show-errors
aws cloudfront create-invalidation --distribution-id "$DISTRIBUTION" --paths "/*" \
  --query "Invalidation.Id" --output text > /dev/null

echo "── Done: https://$DOMAIN/ (realtime: $WS_URL)"

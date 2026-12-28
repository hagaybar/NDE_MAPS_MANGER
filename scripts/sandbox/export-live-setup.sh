#!/usr/bin/env bash
# Read-only export of the live Primo Maps setup in Amazon (issue 289, part 2
# of issue 282: the practice copy). The owner runs it once in WSL; its output
# completes docs/sandbox/live-blueprint.md.
#
#   AWS_PROFILE=<your profile> scripts/sandbox/export-live-setup.sh <output-folder>
#
# SAFETY
# - Only commands that READ: get-*, list-*, describe-*. Nothing is created,
#   changed or deleted.
# - No secret is written: server-function settings are written by name, with
#   values only for a short list of harmless ones; the login app's secret
#   field is never requested; staff accounts are never read.
# - The output names the Amazon account and permission details: keep it in the
#   private repo, never in this public one.
#
# Needs: aws (v2), jq.

set -uo pipefail

OUT="${1:?usage: export-live-setup.sh <output-folder>}"
REGION="us-east-1"
BUCKET="tau-cenlib-primo-assets-hagay-3602"
DISTRIBUTION="E5SR0E5GM5GSB"
API="tt3xt4tr09"
POOL="us-east-1_g9q5cPhVg"
ROLE="primo-maps-lambda-role"
PREFIX="primo-maps-"
FUNCTIONS=(applyReconcileToStaging clearStaging createUser deleteSvg deleteUser
  getCsv getStagingStatus getVersion listSvg listUsers listVersionsCsv
  listVersionsSvg promoteStaging putCsv resetUserPassword restoreVersion
  updateUser uploadStagingSvg uploadSvg validateStaging)
# Server-function settings whose values are harmless to write down.
SHOWN_SETTINGS='["BUNDLE_INVARIANT_ENABLED","COGNITO_USER_POOL_ID","NODE_OPTIONS","AWS_NODEJS_CONNECTION_REUSE_ENABLED"]'

mkdir -p "$OUT"
ERRORS="$OUT/errors.txt"
: > "$ERRORS"

# run <file> <aws args...>: writes the command's JSON to <file>; an error goes
# to errors.txt (some "errors" are expected, e.g. no CORS rule on the bucket).
run() {
  local file="$1"; shift
  if ! aws "$@" --region "$REGION" --output json > "$OUT/$file" 2>> "$ERRORS"; then
    echo "  (no answer for $file; see errors.txt)"
    echo "== $file: aws $*" >> "$ERRORS"
  fi
}

echo "Storage (S3)"
run s3-bucket-policy.json            s3api get-bucket-policy --bucket "$BUCKET"
run s3-cors.json                     s3api get-bucket-cors --bucket "$BUCKET"
run s3-lifecycle.json                s3api get-bucket-lifecycle-configuration --bucket "$BUCKET"
run s3-versioning.json               s3api get-bucket-versioning --bucket "$BUCKET"
run s3-public-access-block.json      s3api get-public-access-block --bucket "$BUCKET"
run s3-encryption.json               s3api get-bucket-encryption --bucket "$BUCKET"
run s3-ownership.json                s3api get-bucket-ownership-controls --bucket "$BUCKET"
# Top-level folders only, with no file names (saved-version names can carry
# staff user names).
run s3-top-level-folders.json        s3api list-objects-v2 --bucket "$BUCKET" --delimiter / \
                                       --query '{Folders: CommonPrefixes[].Prefix, TopLevelFiles: Contents[].Key}'

echo "Cache (CloudFront)"
run cloudfront-distribution-config.json cloudfront get-distribution-config --id "$DISTRIBUTION"
run cloudfront-origin-access-controls.json cloudfront list-origin-access-controls

echo "Server address (API Gateway)"
run api-rest-api.json                apigateway get-rest-api --rest-api-id "$API"
run api-resources.json               apigateway get-resources --rest-api-id "$API" --embed methods --limit 500
run api-authorizers.json             apigateway get-authorizers --rest-api-id "$API"
run api-gateway-responses.json       apigateway get-gateway-responses --rest-api-id "$API"
run api-stages.json                  apigateway get-stages --rest-api-id "$API"

echo "Server functions (Lambda)"
echo "[" > "$OUT/lambda-functions.json"
first=1
for fn in "${FUNCTIONS[@]}"; do
  if raw=$(aws lambda get-function-configuration --function-name "$PREFIX$fn" --region "$REGION" --output json 2>> "$ERRORS"); then
    [ $first -eq 1 ] || echo "," >> "$OUT/lambda-functions.json"
    first=0
    # Settings: names always; values only for the harmless list.
    jq --argjson shown "$SHOWN_SETTINGS" '{
        FunctionName, Runtime, Handler, MemorySize, Timeout, Architectures,
        PackageType, Role, Layers: [.Layers[]?.Arn],
        Settings: ((.Environment.Variables // {}) | with_entries(
          .value = (if (.key as $k | $shown | index($k)) then .value else "<set>" end)))
      }' <<< "$raw" >> "$OUT/lambda-functions.json"
  else
    echo "== lambda $PREFIX$fn: no answer" >> "$ERRORS"
  fi
  run "lambda-permission-$fn.json" lambda get-policy --function-name "$PREFIX$fn"
done
echo "]" >> "$OUT/lambda-functions.json"
unset raw

echo "Permission role of the server functions (IAM)"
run iam-role.json                    iam get-role --role-name "$ROLE" \
                                       --query 'Role.{RoleName: RoleName, Arn: Arn, AssumeRolePolicyDocument: AssumeRolePolicyDocument}'
run iam-role-attached-policies.json  iam list-attached-role-policies --role-name "$ROLE"
run iam-role-inline-policy-names.json iam list-role-policies --role-name "$ROLE"
if names=$(jq -r '.PolicyNames[]?' "$OUT/iam-role-inline-policy-names.json" 2>/dev/null); then
  for p in $names; do
    run "iam-role-inline-$p.json"    iam get-role-policy --role-name "$ROLE" --policy-name "$p"
  done
fi

echo "Logins (Cognito)"
run cognito-user-pool.json           cognito-idp describe-user-pool --user-pool-id "$POOL" \
  --query 'UserPool.{Name: Name, Policies: Policies, Schema: SchemaAttributes[].{Name: Name, Type: AttributeDataType, Mutable: Mutable, Required: Required}, UsernameAttributes: UsernameAttributes, AliasAttributes: AliasAttributes, AutoVerifiedAttributes: AutoVerifiedAttributes, MfaConfiguration: MfaConfiguration, AdminCreateUserConfig: AdminCreateUserConfig, AccountRecoverySetting: AccountRecoverySetting, EmailConfiguration: EmailConfiguration, LambdaConfig: LambdaConfig, Domain: Domain, DeletionProtection: DeletionProtection}'
run cognito-user-pool-domain.json    cognito-idp describe-user-pool-domain --domain primo-maps-auth \
  --query 'DomainDescription.{Domain: Domain, Status: Status, CustomDomainConfig: CustomDomainConfig}'
run cognito-groups.json              cognito-idp list-groups --user-pool-id "$POOL" \
  --query 'Groups[].{GroupName: GroupName, Description: Description, Precedence: Precedence}'
run cognito-app-clients.json         cognito-idp list-user-pool-clients --user-pool-id "$POOL" \
  --query 'UserPoolClients[].{ClientId: ClientId, ClientName: ClientName}'
if ids=$(jq -r '.[]?.ClientId' "$OUT/cognito-app-clients.json" 2>/dev/null); then
  for c in $ids; do
    # Fields picked by name: the client secret field is never requested.
    run "cognito-app-client-$c.json" cognito-idp describe-user-pool-client --user-pool-id "$POOL" --client-id "$c" \
      --query 'UserPoolClient.{ClientName: ClientName, CallbackURLs: CallbackURLs, LogoutURLs: LogoutURLs, AllowedOAuthFlows: AllowedOAuthFlows, AllowedOAuthScopes: AllowedOAuthScopes, AllowedOAuthFlowsUserPoolClient: AllowedOAuthFlowsUserPoolClient, ExplicitAuthFlows: ExplicitAuthFlows, SupportedIdentityProviders: SupportedIdentityProviders, ReadAttributes: ReadAttributes, WriteAttributes: WriteAttributes, AccessTokenValidity: AccessTokenValidity, IdTokenValidity: IdTokenValidity, RefreshTokenValidity: RefreshTokenValidity, TokenValidityUnits: TokenValidityUnits, PreventUserExistenceErrors: PreventUserExistenceErrors, EnableTokenRevocation: EnableTokenRevocation}'
  done
fi

echo "Logs"
run logs-retention.json              logs describe-log-groups --log-group-name-prefix "/aws/lambda/$PREFIX" \
  --query 'logGroups[].{Name: logGroupName, RetentionDays: retentionInDays}'

echo
echo "Done. Output in: $OUT"
echo "Expected entries in errors.txt: the bucket has no CORS rule (on purpose)."
echo "Keep this folder in the private repo, not in NDE_MAPS_MANGER."

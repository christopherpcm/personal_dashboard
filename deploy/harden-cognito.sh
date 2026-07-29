#!/usr/bin/env bash
# Close red-team finding RT-1 at its source (docs/security-audit-2026-07-28.md).
#
# WHAT IT DOES
#   Removes the unused direct-auth flows (ALLOW_USER_SRP_AUTH, ALLOW_USER_AUTH)
#   from the Cognito app client, keeping ALLOW_REFRESH_TOKEN_AUTH.
#
# WHY
#   `custom:role` is Mutable in this pool and the app client does not restrict
#   WriteAttributes, so it is self-writable — but ONLY by a caller holding an
#   access token with the `aws.cognito.signin.user.admin` scope. The hosted-UI
#   OAuth flow never issues that scope; InitiateAuth (SRP) does. Removing those
#   flows removes the only way to get such a token, so nobody can promote
#   themselves by editing their own role claim.
#
# WHY IT IS SAFE HERE
#   All pool users are EXTERNAL_PROVIDER (federated via EntraID) and therefore
#   have no password — they CANNOT use SRP today. Federated sign-in uses the
#   hosted-UI OAuth code flow, which does not consult ExplicitAuthFlows at all.
#   Token refresh keeps working because ALLOW_REFRESH_TOKEN_AUTH is retained.
#   The script re-checks the "no native users" precondition before changing
#   anything and aborts if it no longer holds.
#
# WHY NOT JUST DROP custom:role FROM WriteAttributes
#   The Entra -> Cognito attribute mapping WRITES that claim on every federated
#   login. Cognito errors when the client lacks write access to a mapped
#   attribute, so that "fix" breaks SSO for everyone — the same failure mode as
#   the 2026-07-28 email_verified incident. Don't.
#
# USAGE
#   AWS_PROFILE=production bash deploy/harden-cognito.sh          # apply
#   AWS_PROFILE=production bash deploy/harden-cognito.sh --dry-run
#   AWS_PROFILE=production bash deploy/harden-cognito.sh --rollback <snapshot.json>
set -euo pipefail

POOL_ID="${POOL_ID:-us-east-1_KFPIUuPmb}"
CLIENT_ID="${CLIENT_ID:-4hm8gv79ts95tt569ss7fdl9bn}"
REGION="${AWS_REGION:-us-east-1}"
STAMP="$(date +%Y%m%d-%H%M%S)"
SNAP_DIR="${SNAP_DIR:-$(dirname "$0")/.cognito-snapshots}"
mkdir -p "$SNAP_DIR"

aws() { command aws --region "$REGION" "$@"; }

# ---- rollback path ---------------------------------------------------------
if [ "${1:-}" = "--rollback" ]; then
  SNAP="${2:?Usage: $0 --rollback <snapshot.json>}"
  [ -f "$SNAP" ] || { echo "No such snapshot: $SNAP"; exit 1; }
  echo "==> Restoring app client from $SNAP"
  jq 'del(.UserPoolClient.LastModifiedDate, .UserPoolClient.CreationDate, .UserPoolClient.ClientSecret)
      | .UserPoolClient' "$SNAP" > /tmp/cognito-rollback.json
  aws cognito-idp update-user-pool-client --cli-input-json file:///tmp/cognito-rollback.json >/dev/null
  echo "    restored. Verify sign-in immediately."
  exit 0
fi

DRY_RUN=0
[ "${1:-}" = "--dry-run" ] && DRY_RUN=1

command -v jq >/dev/null || { echo "jq is required"; exit 1; }

# ---- precondition: no native users ----------------------------------------
echo "==> 1/5 Checking that every user is federated (no SRP-capable accounts)"
NATIVE=$(aws cognito-idp list-users --user-pool-id "$POOL_ID" --max-items 60 \
  --query "Users[?UserStatus!='EXTERNAL_PROVIDER'].Username" --output text)
if [ -n "$NATIVE" ] && [ "$NATIVE" != "None" ]; then
  echo "    ABORT: native (password) users exist — removing SRP would lock them out:"
  echo "$NATIVE" | tr '\t' '\n' | sed 's/^/      /'
  echo "    Either migrate them to EntraID first, or keep the flows and rely on"
  echo "    the app-side AUTO_PROVISION_MAX_ROLE cap (already deployed)."
  exit 1
fi
echo "    OK — all users are EXTERNAL_PROVIDER (federated, passwordless)"

# ---- snapshot for rollback -------------------------------------------------
echo "==> 2/5 Snapshotting current app-client config"
SNAP="$SNAP_DIR/client-$STAMP.json"
aws cognito-idp describe-user-pool-client --user-pool-id "$POOL_ID" --client-id "$CLIENT_ID" > "$SNAP"
echo "    saved: $SNAP"

# ---- build a FULL-FIDELITY update -----------------------------------------
# update-user-pool-client is a REPLACE: any field omitted is CLEARED. Dropping
# CallbackURLs here would be an instant outage, so replay the entire object and
# change exactly one key.
echo "==> 3/5 Building update (replaying every field, changing only ExplicitAuthFlows)"
jq 'del(.UserPoolClient.LastModifiedDate, .UserPoolClient.CreationDate, .UserPoolClient.ClientSecret)
    | .UserPoolClient
    | .ExplicitAuthFlows = ["ALLOW_REFRESH_TOKEN_AUTH"]' "$SNAP" > /tmp/cognito-update.json

echo "    diff vs live:"
# Exit codes: 0 = exactly one field changes (proceed), 3 = no change needed,
# 1 = more than ExplicitAuthFlows would change (refuse).
set +e
python3 - "$SNAP" /tmp/cognito-update.json <<'PY'
import json,sys
before=json.load(open(sys.argv[1]))["UserPoolClient"]
after=json.load(open(sys.argv[2]))
skip={'LastModifiedDate','CreationDate','ClientSecret'}
changed=0
for k in sorted(set(before)|set(after)):
    if k in skip: continue
    if before.get(k)!=after.get(k):
        changed+=1
        print(f"      {k}:\n        - {json.dumps(before.get(k))}\n        + {json.dumps(after.get(k))}")
if changed==0:
    print("      (no change needed — already hardened)")
    sys.exit(3)
if changed>1:
    print("      REFUSING: more than ExplicitAuthFlows would change.")
    sys.exit(1)
PY
DIFF_RC=$?
set -e
case "$DIFF_RC" in
  0) ;;  # exactly one field differs — go ahead
  # Idempotent no-op. Exit BEFORE applying: re-writing an identical config is a
  # pointless mutation of production identity config, and printing "applied"
  # after "nothing to do" is actively misleading.
  3) echo "==> Already hardened — nothing applied."; exit 0 ;;
  *) echo "==> ABORT: refusing to apply (see diff above)."; exit 1 ;;
esac

if [ "$DRY_RUN" = "1" ]; then
  echo "==> dry run — nothing applied. Payload: /tmp/cognito-update.json"
  exit 0
fi

# ---- apply -----------------------------------------------------------------
echo "==> 4/5 Applying"
aws cognito-idp update-user-pool-client --cli-input-json file:///tmp/cognito-update.json >/dev/null
echo "    applied"

# ---- verify ----------------------------------------------------------------
echo "==> 5/5 Verifying"
aws cognito-idp describe-user-pool-client --user-pool-id "$POOL_ID" --client-id "$CLIENT_ID" \
  --query 'UserPoolClient.{flows:ExplicitAuthFlows,callbacks:CallbackURLs,oauth:AllowedOAuthFlows,scopes:AllowedOAuthScopes,idps:SupportedIdentityProviders}' \
  --output json

APP_URL="${APP_URL:-https://flowtick.pcmtech.com}"
code=$(curl -sS -o /dev/null -w '%{http_code}' "$APP_URL/healthz" || echo "000")
echo "    app healthz -> $code"
cat <<EOF

DONE. Now confirm sign-in by hand in a private window: $APP_URL
If anything is wrong, roll back immediately with:
  AWS_PROFILE=production bash $0 --rollback $SNAP
EOF

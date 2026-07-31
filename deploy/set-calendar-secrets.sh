#!/usr/bin/env bash
# Add the Microsoft calendar-sync credentials to deploy/.env.prod SAFELY.
#
# WHY A SCRIPT: the client secret must never be pasted into a chat, a commit, or
# your shell history. This reads it with hidden input (no echo, no history),
# generates TOKEN_ENCRYPTION_KEY itself, and writes straight into
# deploy/.env.prod — which is gitignored. Nothing is printed back except lengths.
#
# deploy.sh then routes MS_CLIENT_SECRET and TOKEN_ENCRYPTION_KEY to AWS Secrets
# Manager (they are in its SENSITIVE_KEYS list) rather than into the task
# definition as plaintext.
#
# Usage:  bash deploy/set-calendar-secrets.sh
set -euo pipefail

ENV_FILE="$(cd "$(dirname "$0")" && pwd)/.env.prod"
[ -f "$ENV_FILE" ] || { echo "Missing $ENV_FILE"; exit 1; }

# Never let a secret land in a shell history file.
unset HISTFILE 2>/dev/null || true

echo "This writes into $ENV_FILE (gitignored). Nothing is echoed back."
echo

# --- client ID: NOT a secret (it is a public identifier), so plain input --------
read -r -p "MS_CLIENT_ID (Application ID, e.g. 507147c4-...): " MS_ID
[ -n "$MS_ID" ] || { echo "client id is required"; exit 1; }

# --- client secret: hidden ------------------------------------------------------
echo "MS_CLIENT_SECRET — paste the VALUE from Azure > Certificates & secrets."
echo "(Azure shows it once. Input is hidden below.)"
read -r -s -p "MS_CLIENT_SECRET: " MS_SECRET; echo
[ -n "$MS_SECRET" ] || { echo "client secret is required"; exit 1; }

# --- tenant --------------------------------------------------------------------
read -r -p "MS_TENANT [aca1a241-3866-4a65-af59-9470e714f2e2]: " MS_TEN
MS_TEN="${MS_TEN:-aca1a241-3866-4a65-af59-9470e714f2e2}"

# --- encryption key: generated here, never typed --------------------------------
# Reuse an existing key if one is already set — regenerating it would make any
# already-stored token undecryptable.
EXISTING_KEY="$(grep -E '^TOKEN_ENCRYPTION_KEY=.+' "$ENV_FILE" 2>/dev/null | cut -d= -f2- || true)"
if [ -n "$EXISTING_KEY" ]; then
  TOK_KEY="$EXISTING_KEY"
  echo "TOKEN_ENCRYPTION_KEY: already set — keeping it (rotating would orphan stored tokens)."
else
  TOK_KEY="$(openssl rand -base64 32)"
  echo "TOKEN_ENCRYPTION_KEY: generated a fresh 32-byte key."
fi

# --- write, replacing any existing line for each key ---------------------------
set_key() {
  local key="$1" val="$2" tmp
  tmp="$(mktemp)"
  grep -vE "^${key}=" "$ENV_FILE" > "$tmp" || true
  printf '%s=%s\n' "$key" "$val" >> "$tmp"
  # Preserve the original file's permissions rather than mktemp's.
  cat "$tmp" > "$ENV_FILE"
  rm -f "$tmp"
}

set_key MS_CLIENT_ID     "$MS_ID"
set_key MS_CLIENT_SECRET "$MS_SECRET"
set_key MS_TENANT        "$MS_TEN"
set_key TOKEN_ENCRYPTION_KEY "$TOK_KEY"
chmod 600 "$ENV_FILE"

unset MS_SECRET TOK_KEY EXISTING_KEY

echo
echo "Written. Verification (lengths only, no values):"
while IFS= read -r line; do
  k="${line%%=*}"; v="${line#*=}"
  case "$k" in
    MS_CLIENT_ID|MS_TENANT) printf '  %-22s = %s\n' "$k" "$v" ;;
    MS_CLIENT_SECRET|TOKEN_ENCRYPTION_KEY) printf '  %-22s = <%d chars>\n' "$k" "${#v}" ;;
  esac
done < <(grep -E '^(MS_CLIENT_ID|MS_CLIENT_SECRET|MS_TENANT|TOKEN_ENCRYPTION_KEY)=' "$ENV_FILE")

cat <<'EOF'

Next:
  1. Confirm the Azure app has this redirect URI:
       https://flowtick.pcmtech.com/v1/calendar-sync/callback/microsoft
  2. Tell Claude to deploy. MS_CLIENT_SECRET and TOKEN_ENCRYPTION_KEY go to
     AWS Secrets Manager automatically; MS_CLIENT_ID/MS_TENANT ship as config.
EOF

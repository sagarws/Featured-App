#!/usr/bin/env bash
#
# Import the Featured App self-signed code-signing certificate into the login
# Keychain and trust it for code signing. Run this on a build machine that does
# not yet have the identity (`security find-identity -v -p codesigning` does not
# list "Featured App Self-Signed"). See docs/SIGNING.md.
#
# Needs the backup from ~/.featured-app-signing (the .p12 and its password).
set -euo pipefail

DIR="${FEATURED_SIGNING_DIR:-$HOME/.featured-app-signing}"
P12="$DIR/FeaturedApp-Signing.p12"
PWFILE="$DIR/p12-password.txt"
NAME="Featured App Self-Signed"
KEYCHAIN="$HOME/Library/Keychains/login.keychain-db"

if security find-identity -v -p codesigning | grep -q "$NAME"; then
  echo "Already present: $NAME"
  exit 0
fi

[ -f "$P12" ]    || { echo "Missing $P12 — copy ~/.featured-app-signing from the machine that has it." >&2; exit 1; }
[ -f "$PWFILE" ] || { echo "Missing $PWFILE" >&2; exit 1; }

PASS="$(cat "$PWFILE")"
TMPCERT="$(mktemp -t featured-cert).pem"
trap 'rm -f "$TMPCERT"' EXIT

security import "$P12" -k "$KEYCHAIN" -P "$PASS" -T /usr/bin/codesign -T /usr/bin/security

# Extract the public cert from the .p12 to trust it (no key needed for trust).
openssl pkcs12 -in "$P12" -passin "pass:$PASS" -clcerts -nokeys -out "$TMPCERT" 2>/dev/null
security add-trusted-cert -r trustRoot -p codeSign -k "$KEYCHAIN" "$TMPCERT"

echo "Imported and trusted:"
security find-identity -v -p codesigning | grep "$NAME"

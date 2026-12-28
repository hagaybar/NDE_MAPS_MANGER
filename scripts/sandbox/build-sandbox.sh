#!/usr/bin/env bash
# Build the practice copy (sandbox) of Primo Maps in Amazon (issue 294).
#
#   AWS_PROFILE=<your profile> scripts/sandbox/build-sandbox.sh --dry-run --admin-email <your email>
#   AWS_PROFILE=<your profile> scripts/sandbox/build-sandbox.sh --admin-email <your email>
#
# Run the --dry-run first: it only reads and prints what it would create.
# Creates only new things named primo-maps-sb-...; never changes or deletes
# anything that exists; safe to run again (it adds only what is missing).
# Details and the safety rules: sandbox_aws.py and docs/sandbox/build-and-remove.md.
set -euo pipefail
command -v aws >/dev/null || { echo "Needs the aws command (version 2)." >&2; exit 1; }
command -v python3 >/dev/null || { echo "Needs python3." >&2; exit 1; }
exec python3 "$(dirname "$0")/sandbox_aws.py" build "$@"

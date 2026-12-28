#!/usr/bin/env bash
# Remove the practice copy (sandbox) of Primo Maps from Amazon (issue 294).
#
#   AWS_PROFILE=<your profile> scripts/sandbox/remove-sandbox.sh --dry-run
#   AWS_PROFILE=<your profile> scripts/sandbox/remove-sandbox.sh
#
# Deletes only things named primo-maps-sb-..., and asks before each piece.
# The cache must be switched off before Amazon lets it go: the first run
# switches it off, a second run about 15 minutes later deletes it.
set -euo pipefail
command -v aws >/dev/null || { echo "Needs the aws command (version 2)." >&2; exit 1; }
command -v python3 >/dev/null || { echo "Needs python3." >&2; exit 1; }
exec python3 "$(dirname "$0")/sandbox_aws.py" remove "$@"

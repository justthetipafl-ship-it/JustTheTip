#!/usr/bin/env bash
# DATA IN. The generated data files do not live on main: every refresh used to be a commit there,
# about 186 a day, and the repository reached 850 MB. They live on the `data` branch, which holds
# ONE commit that is replaced on every publish. This lays that commit's files over the checkout
# and records which commit it was, so data-out can tell exactly what this job changed.
set -euo pipefail
REMOTE="${JTT_REMOTE:-origin}"
if ! git fetch --no-tags --depth 1 "$REMOTE" data 2>/dev/null; then
  echo "::error::the data branch could not be fetched - refusing to run a job against no data"
  exit 1
fi
SHA=$(git rev-parse FETCH_HEAD)
git archive "$SHA" | tar -xf -
echo "data in: $SHA ($(git ls-tree -r --name-only "$SHA" | wc -l) files)"
if [ -n "${GITHUB_ENV:-}" ]; then echo "JTT_DATA_IN=$SHA" >> "$GITHUB_ENV"; fi
echo "$SHA" > "${RUNNER_TEMP:-/tmp}/jtt-data-in.sha"

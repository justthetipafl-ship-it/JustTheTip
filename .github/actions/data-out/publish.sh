#!/usr/bin/env bash
# DATA OUT. Publishes what this job changed to the `data` branch.
#
# THE BRANCH HOLDS ONE COMMIT. Each publish writes a new commit with no parent and replaces the
# branch with it, so the branch never accumulates history - that is the whole point of it.
#
# ONLY WHAT THIS JOB CHANGED IS SENT. A job starts from the data as it stood when data-in ran.
# Twenty minutes later another job may have published newer odds. Sending this job's whole folder
# would put its old copy of odds.json back over the new one. So:
#   1. work out which files differ from what data-in laid down (added, changed or deleted here);
#   2. take the branch as it stands NOW and apply just those files to it;
#   3. push, on condition the branch is still where step 2 found it. If another job got in
#      first, go back to 2. Nothing is ever merged by content: a file is this job's or it is not.
set -euo pipefail
REMOTE="${JTT_REMOTE:-origin}"
TMP="${RUNNER_TEMP:-/tmp}"
IN="${JTT_DATA_IN:-$(cat "$TMP/jtt-data-in.sha" 2>/dev/null || true)}"
if [ -z "$IN" ]; then echo "::error::data-out ran without data-in"; exit 1; fi
out() { if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "$1" >> "$GITHUB_OUTPUT"; fi; }

export GIT_INDEX_FILE="$TMP/jtt-data.index"
export GIT_AUTHOR_NAME="jtt-bot" GIT_AUTHOR_EMAIL="actions@github.com"
export GIT_COMMITTER_NAME="jtt-bot" GIT_COMMITTER_EMAIL="actions@github.com"

# 1. this job's view: the data-in tree with the job's paths re-read from disk
rm -f "$GIT_INDEX_FILE"
git read-tree "$IN"
for spec in $JTT_PATHS; do
  git add -f -A -- "$spec" 2>/dev/null || echo "  nothing at $spec"
done
for ex in ${JTT_EXCLUDE:-}; do
  # an excluded path goes back to exactly what data-in had (or stays absent)
  git rm -r -q --cached --ignore-unmatch -- "$ex" >/dev/null 2>&1 || true
  if git cat-file -e "$IN:$ex" 2>/dev/null; then
    git read-tree --prefix="$ex" "$IN:$ex" 2>/dev/null \
      || git update-index --add --cacheinfo "$(git ls-tree "$IN" -- "$ex" | awk '{print $1}'),$(git rev-parse "$IN:$ex"),$ex"
  fi
done
MINE=$(git write-tree)
CHANGES="$TMP/jtt-data.changes"
git diff-tree -r --no-renames --name-status -z "$IN" "$MINE" > "$CHANGES"
if [ ! -s "$CHANGES" ]; then
  echo "data out: nothing changed"; out "changed=false"; exit 0
fi
N=$(tr -cd '\0' < "$CHANGES" | wc -c); N=$((N / 2))
echo "data out: $N file(s) changed by this job"
tr '\0' '\n' < "$CHANGES" | paste - - | head -40

# THE GUARD. One check, here, for every job: does what this job is about to publish look like a
# refresh, or like a build that ran on bad input? (A season stepping back, a ledger shrinking,
# a file that is not JSON.) If it trips, nothing is published and the job fails.
GUARD="$(git rev-parse --show-toplevel)/scripts/data_guard.py"
if [ -f "$GUARD" ]; then
  python3 "$GUARD" --before "$IN" --root "$(git rev-parse --show-toplevel)" --changes "$CHANGES" || exit 1
fi

# 2 and 3. apply to the branch as it stands, push if it has not moved
for attempt in 1 2 3 4 5 6 7 8; do
  git fetch --no-tags --depth 1 "$REMOTE" data
  BASE=$(git rev-parse FETCH_HEAD)
  rm -f "$GIT_INDEX_FILE"
  git read-tree "$BASE"
  while IFS= read -r -d '' st && IFS= read -r -d '' path; do
    if [ "$st" = "D" ]; then
      git rm -q --cached --ignore-unmatch -- "$path"
    else
      mode=$(git ls-tree "$MINE" -- "$path" | awk '{print $1}')
      git update-index --add --cacheinfo "$mode,$(git rev-parse "$MINE:$path"),$path"
    fi
  done < "$CHANGES"
  TREE=$(git write-tree)
  if [ "$TREE" = "$(git rev-parse "$BASE^{tree}")" ]; then
    echo "data out: the branch already holds these files"; out "changed=false"; exit 0
  fi
  NEW=$(git commit-tree "$TREE" -m "${JTT_MESSAGE:-data refresh} $(date -u +%Y-%m-%dT%H:%MZ)")
  if git push -q "$REMOTE" "$NEW:refs/heads/data" --force-with-lease="refs/heads/data:$BASE" 2>/dev/null; then
    echo "data out: published $NEW (attempt $attempt)"; out "changed=true"; exit 0
  fi
  echo "data out: another job published first, retrying ($attempt)"
  sleep $((RANDOM % 6 + 2))
done
echo "::error::data out: could not publish after 8 attempts"
exit 1

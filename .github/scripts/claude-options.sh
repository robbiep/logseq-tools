#!/usr/bin/env bash
# Picks the model and effort for the @claude workflow from the comment text.
#   "@claude review PR with opus5.6 at low"
# "with <model>" accepts opus, sonnet, haiku or fable, with an optional
# version (opus5.5, opus-5.5, opus 5.5). "at <effort>" accepts low, medium,
# high, xhigh or max. Anything else falls back to the defaults below.
# Reads the text from $BODY and prints model=... and effort=... lines.
set -euo pipefail

model=claude-opus-5-6
effort=medium
text=$(printf '%s' "${BODY:-}" | tr '[:upper:]' '[:lower:]')

if [[ $text =~ (^|[^a-z])with[[:space:]]+(claude[-[:space:]]*)?(opus|sonnet|haiku|fable)([-[:space:]]*([0-9]+)[.-]([0-9]+))? ]]; then
  family=${BASH_REMATCH[3]}
  major=${BASH_REMATCH[5]}
  minor=${BASH_REMATCH[6]}
  if [[ -z $major ]]; then
    case $family in
      fable) major=5 minor=2 ;;
      *)     major=5 minor=5 ;;
    esac
  fi
  model="claude-$family-$major-$minor"
fi

if [[ $text =~ (^|[^a-z])at[[:space:]]+(low|medium|high|xhigh|max)([^a-z]|$) ]]; then
  effort=${BASH_REMATCH[2]}
fi

echo "model=$model"
echo "effort=$effort"

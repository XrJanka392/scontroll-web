#!/usr/bin/env bash
# Republish the web app: the committed web/ of ~/espdev (not its uncommitted edits).
set -e
cd "$(dirname "$0")"
find . -mindepth 1 -maxdepth 1 ! -name .git ! -name README.md ! -name update.sh ! -name .nojekyll -exec rm -rf {} +
git -C ~/espdev archive HEAD web | tar -x --strip-components=1 -C .
rm -rf test
git add -A
if git diff --cached --quiet; then echo "nothing changed"; exit 0; fi
git commit -m "Update from espdev $(git -C ~/espdev rev-parse --short HEAD)"
git push
echo "published - GitHub Pages takes ~1 min"

#!/usr/bin/env bash
# Deploy step on the server, run only through the deploy key's forced command
# (authorized_keys: command="/usr/local/bin/meri-deploy",restrict ...).
#
#   ssh … revision        prints the commit the server runs now
#   ssh … deploy < pkg    installs a package built by .github/workflows/deploy.yml
#
# The package holds .next/, REVISION, next.config.ts and any changed public/
# files. The old .next is kept as .next-prev; if the new build does not answer
# within 90 s, the old one is put back and started again.
set -euo pipefail

app=/home/meri/meri
staging=/home/meri/deploy-staging
service=meri

case "${SSH_ORIGINAL_COMMAND:-}" in
  revision)
    cat "$app/REVISION" 2>/dev/null || echo unknown
    exit 0
    ;;
  deploy) ;;
  *)
    echo "allowed: revision | deploy" >&2
    exit 2
    ;;
esac

# Receive and unpack away from the app first.
rm -rf "$staging" && mkdir -p "$staging"
cat > "$staging/package.tar.gz"
tar -xzf "$staging/package.tar.gz" -C "$staging" --no-same-owner
rm "$staging/package.tar.gz"
for required in .next/BUILD_ID REVISION next.config.ts; do
  [ -e "$staging/$required" ] || { echo "package is missing $required" >&2; exit 3; }
done
# Only these paths may be replaced.
for entry in "$staging"/* "$staging"/.[!.]*; do
  [ -e "$entry" ] || continue
  case "$(basename "$entry")" in
    .next|REVISION|next.config.ts|public) ;;
    *) echo "package holds an unexpected path: $(basename "$entry")" >&2; exit 3 ;;
  esac
done
new_revision=$(cat "$staging/REVISION")
echo "deploying $new_revision over $(cat "$app/REVISION" 2>/dev/null || echo unknown)"

answers() {
  for _ in $(seq 1 45); do
    if curl -fsS -o /dev/null --max-time 5 http://127.0.0.1:3000/; then return 0; fi
    sleep 2
  done
  return 1
}

cd "$app"
if [ ! -d .next ] && [ -d .next-prev ]; then mv .next-prev .next; fi
sudo -n /usr/bin/systemctl stop "$service"
if [ -d .next ]; then rm -rf .next-prev && mv .next .next-prev; fi
cp next.config.ts next.config.ts.prev
cp REVISION REVISION.prev 2>/dev/null || true
mv "$staging/.next" .next
cp "$staging/REVISION" REVISION
cp "$staging/next.config.ts" next.config.ts
if [ -d "$staging/public" ]; then cp -R "$staging/public/." public/; fi
sudo -n /usr/bin/systemctl start "$service"

if answers; then
  rm -rf "$staging"
  echo "live: $new_revision"
  exit 0
fi

echo "new build did not answer; putting the previous one back" >&2
sudo -n /usr/bin/systemctl stop "$service"
if [ ! -d .next-prev ]; then echo "no previous build to put back (first deploy)" >&2; exit 4; fi
rm -rf .next && mv .next-prev .next
cp next.config.ts.prev next.config.ts
[ -f REVISION.prev ] && cp REVISION.prev REVISION
sudo -n /usr/bin/systemctl start "$service"
answers && echo "previous build is back: $(cat REVISION)" >&2
exit 4

#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname -- "$0")"

api_redirect=''
if [[ "${1:-}" != --local ]]; then
  render_origin="${RENDER_API_ORIGIN:?Set RENDER_API_ORIGIN to the HTTPS origin of the Render API}"
  render_origin="${render_origin%/}"
  if [[ ! "$render_origin" =~ ^https://[A-Za-z0-9][A-Za-z0-9.-]*$ ]]; then
    printf '%s\n' 'RENDER_API_ORIGIN must be an HTTPS origin without a path.' >&2
    exit 1
  fi
  api_redirect="/api/v1/* $render_origin/api/v1/:splat 200!"
fi

flutter_bin="${FLUTTER_BIN:-}"
if [[ -z "$flutter_bin" ]]; then
  if [[ ! -x "$PWD/.flutter-sdk/bin/flutter" ]]; then
    git clone --depth 1 --branch 3.50.1 https://github.com/flutter/flutter.git .flutter-sdk
  fi
  flutter_bin="$PWD/.flutter-sdk/bin/flutter"
fi
if [[ "$flutter_bin" == */* ]]; then flutter_bin="$(realpath "$flutter_bin")"; fi
export FLUTTER_SUPPRESS_ANALYTICS=true
export CI=true

mkdir -p dist
cp -R web/. dist/
cp web/index.html dist/console.html
cp web/landing.html dist/index.html
for role in customer rider; do
  (
    cd "mobile/apps/$role"
    "$flutter_bin" build web --base-href "/mobile-$role/" --dart-define=API_URL=/api/v1
  )
  mkdir -p "dist/mobile-$role"
  cp -R "mobile/apps/$role/build/web/." "dist/mobile-$role/"
done

cat > dist/_redirects <<REDIRECTS
$api_redirect
/business /console.html 200
/business/ /console.html 200
/business/register /console.html 200
/business/register/ /console.html 200
/admin /console.html 200
/admin/ /console.html 200
/journey /journey.html 200
/journey/ /journey.html 200
/mobile-customer /mobile-customer/index.html 301
/mobile-rider /mobile-rider/index.html 301
REDIRECTS

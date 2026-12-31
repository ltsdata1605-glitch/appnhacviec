#!/usr/bin/env bash
# Kiểm thử lấy PMH từ admintnb.com (form LIFF thật + script Tampermonkey thật + máy chủ thật) trên Firestore Emulator. Cần playwright và Chromium.
set -e
cd "$(dirname "$0")/../.."
FIREBASE=${FIREBASE:-"npx -y firebase-tools@13"}
npm --prefix functions run build
env -u JAVA_TOOL_OPTIONS -u _JAVA_OPTIONS $FIREBASE emulators:exec --only firestore --project demo-nhacviec 'node tests/e2e/pmhweb-huy.cjs & h=$!; node tests/e2e/pmhweb.cjs; a=$?; wait $h && exit $a'

#!/usr/bin/env bash
# Kiểm thử trợ lý Bot LINE (webhook thật, LINE giả lập, đọc ảnh thật) trên Firestore Emulator.
set -e
cd "$(dirname "$0")/../.."
FIREBASE=${FIREBASE:-"npx -y firebase-tools@13"}
npm --prefix functions run build
env -u JAVA_TOOL_OPTIONS -u _JAVA_OPTIONS $FIREBASE emulators:exec --only firestore --project demo-nhacviec "node tests/e2e/linebot.cjs"

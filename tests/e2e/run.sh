#!/usr/bin/env bash
# Kiểm thử toàn bộ app trên Firebase Emulator (không đụng dữ liệu thật).
# Cần: Java, Chromium + Playwright, firebase-tools.
set -e
cd "$(dirname "$0")/../.."
FIREBASE=${FIREBASE:-"npx -y firebase-tools@13"}
npx vite build --mode emulator --outDir dist-emulator
npm --prefix functions run build
# App Cầu nối in (Electron) bản dùng Emulator, nếu đã cài: npm --prefix bridge ci
if [ -d bridge/node_modules ]; then npm --prefix bridge run build:emulator; fi
npx vite preview --outDir dist-emulator --port 4174 --strictPort > /dev/null 2>&1 &
PREVIEW=$!
trap "kill $PREVIEW 2>/dev/null || true" EXIT
sleep 2
# Claude và mô tả TikTok giả lập ngay trong bài kiểm (tests/e2e/full.cjs), không gọi mạng thật
export ANTHROPIC_BASE_URL=http://127.0.0.1:9096 TIKTOK_OEMBED=http://127.0.0.1:9096/oembed
env -u JAVA_TOOL_OPTIONS -u _JAVA_OPTIONS $FIREBASE emulators:exec --only auth,firestore,storage,functions --project demo-nhacviec "node tests/e2e/full.cjs"

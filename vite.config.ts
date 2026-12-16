import react from "@vitejs/plugin-react";
/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import { pwaServiceWorker } from "./scripts/pwa.ts";

export default defineConfig({
  // pwaServiceWorker: 빌드 뒤 dist/sw.js (앱처럼 설치·오프라인)
  plugins: [react(), pwaServiceWorker()],
  // GitHub Pages 등 하위 경로에 올릴 수 있게 상대 경로로 빌드
  base: "./",
  server: { port: 5173 },
  // 탐색 Worker 는 HiGHS(WebAssembly) 를 불러오므로 ES 모듈로
  worker: { format: "es" },
  // 탐색 테스트는 MIP 를 여러 번 풀어서, 느린 CI 에서도 넉넉하게
  test: { testTimeout: 60_000 },
});

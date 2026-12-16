import react from "@vitejs/plugin-react";
/// <reference types="vitest/config" />
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // GitHub Pages 등 하위 경로에 올릴 수 있게 상대 경로로 빌드
  base: "./",
  server: { port: 5173 },
  // 탐색 Worker 는 HiGHS(WebAssembly) 를 불러오므로 ES 모듈로
  worker: { format: "es" },
  // 탐색 테스트는 MIP 를 여러 번 풀어서, 느린 CI 에서도 넉넉하게
  test: { testTimeout: 60_000 },
});

// 사이트를 앱처럼 설치(PWA)하고 인터넷이 약하거나 끊겨도 열리게 하는 서비스 워커를 만든다.
// vite build 가 끝나면 dist 의 파일 목록과 내용 해시로 dist/sw.js 를 쓴다.
// 파일이 하나라도 바뀌면 해시가 바뀌어 새 서비스 워커가 설치되고, 옛 캐시는 지워진다.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { Plugin } from "vite";

export const SW_FILE = "sw.js";

/** 미리 받아 둘 필요가 없는 파일 */
function skip(file: string): boolean {
  return file === SW_FILE || file.endsWith(".map");
}

/** dist 안의 모든 파일 (dist 기준 상대 경로, / 구분) */
export function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(relative(dir, p).split(sep).join("/"));
    }
  };
  walk(dir);
  return out.filter((f) => !skip(f)).sort();
}

/** 파일 내용 전체의 해시 → 캐시 이름 */
export function versionOf(dir: string, files: string[]): string {
  const h = createHash("sha256");
  for (const f of files) {
    h.update(f);
    h.update(readFileSync(join(dir, f)));
  }
  return h.digest("hex").slice(0, 12);
}

/**
 * 서비스 워커 소스.
 * - 설치할 때 사이트 파일 전부(게임 데이터·솔버 포함)를 받아 둔다.
 * - 화면(index.html)과 게임 데이터: 먼저 인터넷에서 받아 보고, 느리거나 끊기면 받아 둔 것을 쓴다.
 * - 이름에 해시가 붙은 파일(assets/): 내용이 안 바뀌므로 받아 둔 것을 바로 쓴다.
 * - 새 버전이 설치되면 화면에서 "새로고침"을 누를 때 바뀐다(쓰던 화면이 갑자기 바뀌지 않게).
 */
export function serviceWorkerSource(files: string[], version: string, timeoutMs = 3000): string {
  const precache = ["./", ...files.filter((f) => f !== "index.html").map((f) => `./${f}`)];
  return `// 자동 생성 파일 (scripts/pwa.ts). 직접 고치지 마세요.
const VERSION = ${JSON.stringify(version)};
const CACHE = "wildssim-" + VERSION;
const PRECACHE = ${JSON.stringify(precache, null, 2)};
const TIMEOUT_MS = ${timeoutMs};

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      cache.addAll(PRECACHE.map((u) => new Request(u, { cache: "reload" }))),
    ),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("wildssim-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "skipWaiting") self.skipWaiting();
});

function networkFirst(request, cacheKey) {
  return caches.open(CACHE).then((cache) => {
    const fromNetwork = fetch(request).then((res) => {
      if (res.ok) cache.put(cacheKey, res.clone());
      return res;
    });
    const fallback = () => cache.match(cacheKey, { ignoreSearch: true });
    const timer = new Promise((resolve) => setTimeout(resolve, TIMEOUT_MS)).then(fallback);
    // 인터넷이 먼저 오면 그것을, 오래 걸리면 받아 둔 것을 쓴다 (받아 둔 게 없으면 인터넷을 끝까지 기다림)
    return Promise.race([fromNetwork.catch(fallback), timer.then((hit) => hit || fromNetwork)]).then(
      (res) => res || fromNetwork,
    );
  });
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const scope = new URL(self.registration.scope);
  if (!url.pathname.startsWith(scope.pathname)) return;
  const path = url.pathname.slice(scope.pathname.length);

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, "./"));
  } else if (path.startsWith("data/")) {
    event.respondWith(networkFirst(request, "./" + path));
  } else {
    event.respondWith(
      caches.open(CACHE).then((cache) =>
        cache.match(request, { ignoreSearch: true }).then((hit) => hit || fetch(request)),
      ),
    );
  }
});
`;
}

/** vite 플러그인: 빌드가 끝나면 dist/sw.js 를 만든다 */
export function pwaServiceWorker(): Plugin {
  let outDir = "dist";
  return {
    name: "wildssim-pwa-sw",
    apply: "build",
    configResolved(config) {
      outDir = join(config.root, config.build.outDir);
    },
    closeBundle() {
      const files = listFiles(outDir);
      const version = versionOf(outDir, files);
      writeFileSync(join(outDir, SW_FILE), serviceWorkerSource(files, version));
      this.info?.(`서비스 워커 ${SW_FILE}: 파일 ${files.length}개, 버전 ${version}`);
    },
  };
}

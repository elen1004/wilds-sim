// 앱처럼 설치(PWA): 서비스 워커를 등록하고, 새 버전이 받아지면 "새로고침" 안내를 띄운다.
// 서비스 워커(sw.js)는 빌드할 때만 만들어지므로(scripts/pwa.ts) 배포된 사이트에서만 켠다.

function showUpdateBanner(waiting: ServiceWorker) {
  if (document.getElementById("update-banner")) return;
  const bar = document.createElement("div");
  bar.id = "update-banner";
  bar.className = "update-banner";
  bar.setAttribute("role", "status");
  const text = document.createElement("span");
  text.textContent = "새 버전이 있어요.";
  const reload = document.createElement("button");
  reload.textContent = "새로고침";
  reload.onclick = () => waiting.postMessage("skipWaiting");
  const later = document.createElement("button");
  later.textContent = "나중에";
  later.className = "ghost";
  later.onclick = () => bar.remove();
  bar.append(text, reload, later);
  document.body.append(bar);
}

export function registerServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  // 처음 설치할 때는 새로고침하지 않고, 옛 버전에서 바뀔 때만 한 번 다시 연다
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });

  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .then((reg) => {
        const watch = (sw: ServiceWorker | null) => {
          if (!sw) return;
          sw.addEventListener("statechange", () => {
            if (sw.state === "installed" && navigator.serviceWorker.controller) showUpdateBanner(sw);
          });
        };
        if (reg.waiting && navigator.serviceWorker.controller) showUpdateBanner(reg.waiting);
        watch(reg.installing);
        reg.addEventListener("updatefound", () => watch(reg.installing));
        // 앱을 켜 둔 채 다시 볼 때도 새 배포가 있는지 확인
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") reg.update().catch(() => {});
        });
      })
      .catch((e: unknown) => console.warn("서비스 워커 등록 실패", e));
  });
}

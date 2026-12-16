import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listFiles, serviceWorkerSource, versionOf } from "./pwa.ts";

function fakeDist(dataText: string): string {
  const dir = mkdtempSync(join(tmpdir(), "wildssim-pwa-"));
  mkdirSync(join(dir, "assets"));
  mkdirSync(join(dir, "data"));
  writeFileSync(join(dir, "index.html"), "<html></html>");
  writeFileSync(join(dir, "assets", "index-abc.js"), "console.log(1)");
  writeFileSync(join(dir, "assets", "index-abc.js.map"), "{}");
  writeFileSync(join(dir, "data", "wilds-data.json"), dataText);
  writeFileSync(join(dir, "sw.js"), "old");
  return dir;
}

describe("PWA 서비스 워커", () => {
  it("dist 파일을 모두 미리 받되 sw.js·map 은 뺀다", () => {
    const dir = fakeDist("{}");
    expect(listFiles(dir)).toEqual(["assets/index-abc.js", "data/wilds-data.json", "index.html"]);
  });

  it("게임 데이터가 바뀌면 버전(캐시 이름)도 바뀐다", () => {
    const a = fakeDist('{"v":1}');
    const b = fakeDist('{"v":2}');
    const c = fakeDist('{"v":1}');
    expect(versionOf(a, listFiles(a))).not.toBe(versionOf(b, listFiles(b)));
    expect(versionOf(a, listFiles(a))).toBe(versionOf(c, listFiles(c)));
  });

  it("index.html 은 ./ 로 받아 두고, 생성된 코드는 문법이 맞다", () => {
    const src = serviceWorkerSource(["assets/x.js", "data/wilds-data.json", "index.html"], "v1");
    expect(src).toContain('"./assets/x.js"');
    expect(src).toContain('"./data/wilds-data.json"');
    expect(src).not.toContain("./index.html");
    expect(() => new Function(src)).not.toThrow();
  });
});

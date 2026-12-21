<#
  WildsSim 실행 스크립트 (몬스터헌터 와일즈 장비 세트 자동 입력)

  하는 일: 실행 계획 파일(JSON)의 단계를 차례로 실행한다.
    - 키를 누르거나 마우스를 옮기고
    - 게임 화면 상태 파일(reframework\data\WildsSim\ui_now.txt, WildsSimUiState.lua 가 씀)을 0.05초마다 읽어
    - 단계마다 "이 화면이 나와야 함"(정규식)을 확인한다. 어긋나면 그 자리에서 멈추고 기록을 남긴다.
  키를 누를 때마다 Claude 가 파일을 받아 읽던 왕복(15~20초)을 PC 안의 확인(0.1~0.3초)으로 바꾸는 것이 목적.

  쓰는 법 (게임을 앞에 띄운 상태, 장비 변경 화면에서):
    powershell -ExecutionPolicy Bypass -File wilds-run.ps1 -Plan plan.json
    -DryRun : 키를 누르지 않고 계획만 검사
    -Delay 5 : 시작 전 5초 기다림 (바탕화면에서 실행한 뒤 게임 창으로 돌아갈 시간)
    -DataDir : ui_now.txt 가 있는 폴더 (기본: Steam 기본 설치 경로의 reframework\data\WildsSim)

  안전장치:
    - Pause 키를 누르거나 게임 창이 앞에서 사라지면 바로 멈춘다.
    - 확인이 시간 안에 안 맞으면 멈춘다. 멈춘 단계와 그때 화면 상태가 run_log.txt 에 남는다.
    - 게임 값을 바꾸지 않는다. 사람이 키보드·마우스로 하는 입력만 보낸다.

  계획 파일 형식: exporter/runner/README.md 참고.
#>
param(
  [Parameter(Mandatory = $true)][string]$Plan,
  [string]$DataDir = "C:\Program Files (x86)\Steam\steamapps\common\MonsterHunterWilds\reframework\data\WildsSim",
  [string]$Log = "",
  [double]$Delay = 0,
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"
if (-not $Log) { $Log = Join-Path $DataDir "run_log.txt" }
$NowPath = Join-Path $DataDir "ui_now.txt"

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class WsInput {
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] public struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public UNION u; }
  [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint mapType);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  const uint KEYUP = 2, EXTENDED = 1, UNICODE = 4;
  static void Send(INPUT i) { SendInput(1, new INPUT[] { i }, Marshal.SizeOf(typeof(INPUT))); }
  public static void Key(ushort vk, bool up, bool ext) {
    INPUT i = new INPUT(); i.type = 1;
    i.u.ki.wVk = vk; i.u.ki.wScan = (ushort)MapVirtualKey(vk, 0);
    i.u.ki.dwFlags = (up ? KEYUP : 0) | (ext ? EXTENDED : 0);
    Send(i);
  }
  public static void Char(char c) {
    INPUT d = new INPUT(); d.type = 1; d.u.ki.wScan = c; d.u.ki.dwFlags = UNICODE; Send(d);
    INPUT u = new INPUT(); u.type = 1; u.u.ki.wScan = c; u.u.ki.dwFlags = UNICODE | KEYUP; Send(u);
  }
  // 화면 전체 기준 절대 좌표 (0~65535)
  public static void MoveAbs(int x, int y) {
    int w = GetSystemMetrics(0), h = GetSystemMetrics(1);
    INPUT i = new INPUT(); i.type = 0;
    i.u.mi.dx = (int)Math.Round(x * 65535.0 / (w - 1)); i.u.mi.dy = (int)Math.Round(y * 65535.0 / (h - 1));
    i.u.mi.dwFlags = 0x0001 | 0x8000; // MOVE | ABSOLUTE
    Send(i);
  }
  public static int ScreenW() { return GetSystemMetrics(0); }
  public static int ScreenH() { return GetSystemMetrics(1); }
}
"@
if (-not $DryRun -and -not $env:WILDS_RUN_MOCK) { [void][WsInput]::SetProcessDPIAware() }

# 키 이름 → 가상 키 코드, 확장 키 여부
$KEYS = @{
  "Space" = 0x20; "Return" = 0x0D; "Enter" = 0x0D; "Escape" = 0x1B; "Esc" = 0x1B; "BackSpace" = 0x08; "Tab" = 0x09
  "Shift" = 0xA0; "Up" = 0x26; "Down" = 0x28; "Left" = 0x25; "Right" = 0x27; "F9" = 0x78; "Delete" = 0x2E
}
$EXT = @{ "Up" = 1; "Down" = 1; "Left" = 1; "Right" = 1; "Delete" = 1 }
foreach ($c in [char[]]"ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789") { $KEYS["$c"] = [int][char]$c }
$VK_PAUSE = 0x13
# 시험용: 환경 변수 WILDS_RUN_MOCK 에 파일 경로를 주면 키·마우스를 보내지 않고 그 파일에 한 줄씩 적는다 (가짜 게임으로 단계 검사)
$Mock = $env:WILDS_RUN_MOCK

$sw = [Diagnostics.Stopwatch]::StartNew()
$logLines = New-Object System.Collections.Generic.List[string]
function Write-Log([string]$msg) {
  $line = "{0,7:N2}s  {1}" -f $sw.Elapsed.TotalSeconds, $msg
  $logLines.Add($line); Write-Host $line
}
function Save-Log { [IO.File]::WriteAllLines($Log, $logLines, (New-Object Text.UTF8Encoding($false))) }

class StopRun : Exception { StopRun([string]$m) : base($m) {} }

# ---------------------------------------------------------------- 화면 상태 읽기
$script:lastNow = @{ seq = -1; text = "" }
function Read-Now {
  for ($t = 0; $t -lt 5; $t++) {
    try {
      $fs = [IO.File]::Open($NowPath, 'Open', 'Read', 'ReadWrite')
      $sr = New-Object IO.StreamReader($fs, [Text.Encoding]::UTF8)
      $text = $sr.ReadToEnd(); $sr.Close()
      if ($text -match '^seq (\d+)' -and $text -match "(?m)^end\s*$") {
        $script:lastNow = @{ seq = [int]$Matches[1]; text = $text }
        if ($text -match '^seq (\d+)') { $script:lastNow.seq = [int]$Matches[1] }
        return $script:lastNow
      }
    } catch { }
    Start-Sleep -Milliseconds 15
  }
  return $script:lastNow
}

function Front-Process {
  $h = [WsInput]::GetForegroundWindow(); $pid2 = [uint32]0
  [void][WsInput]::GetWindowThreadProcessId($h, [ref]$pid2)
  return (Get-Process -Id $pid2 -ErrorAction SilentlyContinue)
}

function Check-Safety {
  if ($Mock) { return }
  if ([WsInput]::GetAsyncKeyState($VK_PAUSE) -band 0x8000) { throw [StopRun]::new("Pause 키로 멈춤") }
  $p = Front-Process
  if (-not $p -or $p.ProcessName -notmatch 'MonsterHunterWilds') { throw [StopRun]::new("게임 창이 앞에 없음 (지금: $($p.ProcessName))") }
}

# 손으로 할 단계: 소리 + 안내 → 사용자가 게임에서 하고, 이 창에서 Enter → 게임 창을 다시 클릭하면 1초 뒤 이어서
function Wait-Hand([string]$note) {
  Write-Log "손으로 할 일 (기다리는 중): $note"
  Save-Log
  if ($Mock) { return }
  try { [console]::Beep(880, 250); [console]::Beep(660, 250) } catch { }
  Write-Host ""
  Write-Host "=== 손으로 할 일 ===" -ForegroundColor Yellow
  Write-Host $note -ForegroundColor Yellow
  Write-Host "게임에서 끝낸 뒤(장식주 편집 화면 그대로 두기) 이 검은 창을 클릭하고 Enter, 그다음 게임 창을 클릭하면 1초 뒤 이어서 해요. 그만두려면 이 창을 닫으세요." -ForegroundColor Yellow
  try { $Host.UI.RawUI.FlushInputBuffer() } catch { }
  [void](Read-Host "끝났으면 Enter")
  Write-Host "게임 창을 클릭하세요..."
  while ($true) {
    $p = Front-Process
    if ($p -and $p.ProcessName -match 'MonsterHunterWilds') { break }
    Start-Sleep -Milliseconds 200
  }
  Start-Sleep -Milliseconds 1000
  Write-Log "손으로 할 일 끝, 이어서"
}

# 정규식이 맞을 때까지 기다림 (맞으면 $Matches 를 돌려줌)
function Wait-Match([string]$pattern, [double]$timeout, [int]$afterSeq = -1) {
  $deadline = $sw.Elapsed.TotalSeconds + $timeout
  do {
    $now = Read-Now
    if ($now.seq -ne $afterSeq -or $afterSeq -lt 0) {
      if ($now.text -match $pattern) { return $Matches }
    }
    Start-Sleep -Milliseconds 50
  } while ($sw.Elapsed.TotalSeconds -lt $deadline)
  return $null
}

# 화면이 바뀔 때까지(seq 가 바뀔 때까지) 기다림
function Wait-Change([int]$seq, [double]$timeout) {
  $deadline = $sw.Elapsed.TotalSeconds + $timeout
  do {
    $now = Read-Now
    if ($now.seq -ne $seq) { return $true }
    Start-Sleep -Milliseconds 40
  } while ($sw.Elapsed.TotalSeconds -lt $deadline)
  return $false
}

# ---------------------------------------------------------------- 입력
$Frame = @{ w = 1456.0; h = 819.0 }
function Press([string]$name, [double]$hold = 0.18) {
  if (-not $KEYS.ContainsKey($name)) { throw [StopRun]::new("모르는 키: $name") }
  Check-Safety
  if ($DryRun) { return }
  if ($Mock) { Add-Content -Path $Mock -Value "key $name"; return }
  $vk = [uint16]$KEYS[$name]; $ext = $EXT.ContainsKey($name)
  [WsInput]::Key($vk, $false, $ext)
  Start-Sleep -Milliseconds ([int]($hold * 1000))
  [WsInput]::Key($vk, $true, $ext)
}
function MoveTo([double]$x, [double]$y) {
  Check-Safety
  if ($DryRun) { return }
  if ($Mock) { Add-Content -Path $Mock -Value "move $x $y"; return }
  $w = [double][WsInput]::ScreenW(); $h = [double][WsInput]::ScreenH()
  $sx = [int][Math]::Round($x * $w / $Frame.w)
  $sy = [int][Math]::Round($y * $h / $Frame.h)
  # 기준 좌표는 16:9 화면에 21:9 게임(위아래 검은 띠)을 띄운 PC 에서 쟀다.
  # 화면 자체가 21:9 면 게임이 화면을 꽉 채우므로 검은 띠만큼 빼고 맞춘다 (2026-12-22 5120x2160 확인)
  if (($Frame.w / $Frame.h) -lt 2 -and ($w / $h) -gt 2.2) {
    $gameH = $Frame.w * $h / $w
    $sy = [int][Math]::Round(($y - ($Frame.h - $gameH) / 2) * $h / $gameH)
  }
  # 게임이 마우스 올림을 알아채도록 근처에 한 번 옮긴 뒤 목표로 (2026-12-18 확인한 요령)
  [WsInput]::MoveAbs($sx + 12, $sy + 12); Start-Sleep -Milliseconds 60
  [WsInput]::MoveAbs($sx, $sy); Start-Sleep -Milliseconds 60
}
function TypeText([string]$text) {
  Check-Safety
  if ($DryRun) { return }
  if ($Mock) { Add-Content -Path $Mock -Value "type $text"; return }
  foreach ($c in $text.ToCharArray()) { [WsInput]::Char($c); Start-Sleep -Milliseconds 40 }
}

# 지금 칸 번호(정규식 첫 묶음)를 읽어 목표 칸까지 방향키로 옮긴다. cols>1 이면 격자(가로 먼저).
function Seek-Cell([string]$match, [int]$target, [int]$cols, [int]$max, [string]$next, [string]$prev) {
  $stuck = 0; $last = -999
  for ($k = 0; $k -le $max; $k++) {
    $m = Wait-Match $match 1.5
    if (-not $m) { throw [StopRun]::new("seek: 지금 칸을 못 읽음 ($match)") }
    $cur = [int]$m[1]
    if ($cur -eq $target) { return }
    if ($k -eq $max) { break }
    if ($cur -eq $last) { $stuck++; if ($stuck -ge 3) { throw [StopRun]::new("seek: 칸이 안 움직임 (지금 $cur, 목표 $target)") } } else { $stuck = 0 }
    $last = $cur
    if ($cols -gt 1 -and ($cur % $cols) -ne ($target % $cols)) { $key = if (($cur % $cols) -lt ($target % $cols)) { "Right" } else { "Left" } }
    elseif ($cols -gt 1) { $key = if ($cur -lt $target) { "Down" } else { "Up" } }
    else { $key = if ($cur -lt $target) { $next } else { $prev } }
    $sq = (Read-Now).seq
    Press $key
    [void](Wait-Change $sq 0.8)
  }
  throw [StopRun]::new("seek: $max 번 눌러도 목표 $target 에 못 감")
}

# ---------------------------------------------------------------- 단계 실행
function Get-Prop($o, [string]$name, $default) {
  if ($null -ne $o.PSObject.Properties[$name]) { return $o.$name } else { return $default }
}

function Run-Steps($steps, [string]$prefix) {
  $i = 0
  foreach ($s in $steps) {
    $i++
    $id = "$prefix$i"
    $what = Get-Prop $s "do" "key"
    $note = Get-Prop $s "note" ""
    $expect = Get-Prop $s "expect" ""
    $timeout = [double](Get-Prop $s "timeout" 2.5)
    $t0 = $sw.Elapsed.TotalSeconds
    if ($DryRun) {
      # 시험: 키를 누르지 않고 단계 모양만 검사
      $need = @{ key = @("key"); move = @("x", "y"); pick = @("x", "ys", "expect"); type = @("text"); sleep = @("sec"); wait = @("expect"); stop = @(); hand = @(); seek = @("match", "target"); scan = @("match", "cells", "expect"); find = @("match"); page = @("match", "target", "next", "prev"); until = @("key", "match"); unless = @("match", "steps") }
      if (-not $need.ContainsKey($what)) { throw [StopRun]::new("$id 모르는 단계 종류: $what") }
      foreach ($f in $need[$what]) { if ($null -eq $s.PSObject.Properties[$f]) { throw [StopRun]::new("$id ($what) 에 $f 가 없음") } }
      foreach ($f in @("key")) { if ($s.PSObject.Properties[$f] -and -not $KEYS.ContainsKey($s.$f)) { throw [StopRun]::new("$id 모르는 키: $($s.$f)") } }
      foreach ($f in @("match", "expect")) { if ($s.PSObject.Properties[$f]) { try { [void][regex]::new($s.$f) } catch { throw [StopRun]::new("$id 정규식 오류: $($s.$f)") } } }
      Write-Log "$id $what $note"
      if ($what -eq "unless") { Run-Steps $s.steps "$id." }
      continue
    }
    switch ($what) {
      "key" {
        $n = [int](Get-Prop $s "times" 1)
        $gap = [double](Get-Prop $s "gap" 0.12)
        for ($k = 0; $k -lt $n; $k++) { Press $s.key ([double](Get-Prop $s "hold" 0.18)); if ($k -lt $n - 1) { Start-Sleep -Milliseconds ([int]($gap * 1000)) } }
        if (-not $expect) { Start-Sleep -Milliseconds ([int]((Get-Prop $s "after" 0.3) * 1000)) }
      }
      "move" { MoveTo $s.x $s.y; if (-not $expect) { Start-Sleep -Milliseconds 300 } }
      "pick" {
        # 마우스를 ys 후보 y 에 차례로 올려 expect 가 맞는 곳을 찾는다 (목록 줄 위치가 조금 어긋날 때)
        $found = $false
        foreach ($y in $s.ys) {
          MoveTo $s.x $y
          # 마우스가 지나가는 줄에 잠깐 맞았다가 옆 줄로 옮겨 갈 수 있어, 잠시 뒤에도 그대로일 때만 인정
          if (Wait-Match $expect $timeout) { Start-Sleep -Milliseconds 250; if (Wait-Match $expect 0.05) { $found = $true; break } }
        }
        if (-not $found) { throw [StopRun]::new("$id 후보 줄에서 못 찾음: '$expect' ($note)") }
        $expect = ""
      }
      "type" { TypeText $s.text; Start-Sleep -Milliseconds 200 }
      "sleep" { Start-Sleep -Milliseconds ([int]([double]$s.sec * 1000)) }
      "wait" { }
      "stop" { throw [StopRun]::new("계획에 적힌 멈춤: $note") }
      "hand" { Wait-Hand $note }
      "seek" { Seek-Cell $s.match ([int]$s.target) ([int](Get-Prop $s "cols" 1)) ([int](Get-Prop $s "max" 60)) (Get-Prop $s "next" "Down") (Get-Prop $s "prev" "Up") }
      "scan" {
        # 칸 후보를 차례로 옮겨 가며 expect 가 맞는 칸을 찾는다 (같은 스킬 호석처럼 위치가 한두 칸 밀릴 수 있을 때)
        $found = $false
        foreach ($c in $s.cells) {
          Seek-Cell $s.match ([int]$c) ([int](Get-Prop $s "cols" 6)) 30 "Down" "Up"
          if (Wait-Match $expect 0.7) { $found = $true; Write-Log "$id scan: 칸 $c 에서 찾음"; break }
        }
        if (-not $found) { throw [StopRun]::new("$id scan: 후보 칸 $($s.cells -join ',') 에서 못 찾음 ($note)") }
      }
      "find" {
        # 목록에서 match 가 맞는 줄을 찾는다: rowKey 를 rows 번까지 누르고, 없으면 pageKey 로 다음 페이지 (최대 pages 페이지)
        $rows = [int](Get-Prop $s "rows" 16); $pages = [int](Get-Prop $s "pages" 10); $ok = $false
        for ($pg = 0; $pg -lt $pages -and -not $ok; $pg++) {
          for ($k = 0; $k -le $rows; $k++) {
            if ((Read-Now).text -match $s.match) { $ok = $true; break }
            if ($k -eq $rows) { break }
            $sq = (Read-Now).seq; Press (Get-Prop $s "rowKey" "Down"); [void](Wait-Change $sq 0.8)
          }
          if (-not $ok) { $sq = (Read-Now).seq; Press (Get-Prop $s "pageKey" "D"); [void](Wait-Change $sq 0.8) }
        }
        if (-not $ok) { throw [StopRun]::new("find: 못 찾음 ($($s.match))") }
      }
      "page" {
        # 페이지 번호(정규식 첫 묶음)를 읽어 목표 페이지까지 next/prev 키
        $target = [int]$s.target; $max = [int](Get-Prop $s "max" 30)
        for ($k = 0; $k -le $max; $k++) {
          # 한 페이지뿐인 목록은 페이지 표시가 꺼져 있다 → missing 값(보통 1)으로 본다
          $missing = Get-Prop $s "missing" $null
          $m = Wait-Match $s.match $(if ($null -ne $missing) { 0.6 } else { 1.5 })
          if ($m) { $cur = [int]$m[1] }
          elseif ($null -ne $missing) { $cur = [int]$missing }
          else { throw [StopRun]::new("page: 페이지를 못 읽음 ($($s.match))") }
          if ($cur -eq $target) { break }
          $sq = (Read-Now).seq
          Press $(if ($cur -lt $target) { $s.next } else { $s.prev })
          [void](Wait-Change $sq 0.8)
          if ($k -eq $max) { throw [StopRun]::new("page: 목표 페이지 $target 에 못 감") }
        }
      }
      "until" {
        # 정규식이 맞을 때까지 키를 누른다 (최대 max 번)
        $max = [int](Get-Prop $s "max" 20); $ok = $false
        for ($k = 0; $k -le $max; $k++) {
          if ((Read-Now).text -match $s.match) { $ok = $true; break }
          if ($k -eq $max) { break }
          $sq = (Read-Now).seq
          Press $s.key
          [void](Wait-Change $sq 0.8)
          # settle: 화면 전환이 느린 곳(메뉴 닫기 등)에서 다음 판단 전에 더 기다림
          Start-Sleep -Milliseconds ([int](30 + 1000 * [double](Get-Prop $s "settle" 0)))
        }
        if (-not $ok) { throw [StopRun]::new("until: $max 번 눌러도 안 맞음 ($($s.match))") }
      }
      "unless" {
        # 지금 화면이 match 와 맞으면 건너뛰고, 아니면 안의 단계를 실행
        if ((Read-Now).text -match $s.match) { Write-Log "$id 건너뜀 (이미 맞음) $note" }
        else { Write-Log "$id 실행 $note"; Run-Steps $s.steps "$id." }
      }
      default { throw [StopRun]::new("모르는 단계 종류: $what") }
    }
    if ($expect -and -not $DryRun) {
      $m = Wait-Match $expect $timeout
      if (-not $m) { throw [StopRun]::new("$id 확인 실패: '$expect' ($note)") }
    }
    if ($what -ne "unless") { Write-Log ("{0} {1} {2} ({3:N2}s) {4}" -f $id, $what, $(if ($what -eq "key") { "$($s.key)x$(Get-Prop $s 'times' 1)" } elseif ($what -eq "move") { "$($s.x),$($s.y)" } elseif ($what -in "seek", "page") { "->$($s.target)" } else { "" }), ($sw.Elapsed.TotalSeconds - $t0), $note) }
  }
}

# ---------------------------------------------------------------- 시작
$planObj = Get-Content -Raw -Encoding UTF8 $Plan | ConvertFrom-Json
if ($planObj.PSObject.Properties["frame"]) { $Frame.w = [double]$planObj.frame.w; $Frame.h = [double]$planObj.frame.h }
Write-Log "계획: $($planObj.name) ($($planObj.steps.Count) 단계)$(if ($DryRun) { ', 시험(키 안 누름)' } elseif ($Mock) { ', 가짜 입력' } else { ", 화면 $([WsInput]::ScreenW())x$([WsInput]::ScreenH())" })"
if (-not $DryRun -and -not (Test-Path $NowPath)) { Write-Log "ui_now.txt 가 없음: $NowPath (WildsSimUiState.lua 최신판 + Reset Scripts 필요)"; Save-Log; exit 2 }

$code = 0
if ($Delay -gt 0 -and -not $DryRun) { Write-Log "$Delay 초 뒤 시작 (게임 창을 앞에 띄워 두세요)"; Start-Sleep -Milliseconds ([int]($Delay * 1000)) }
try {
  Run-Steps $planObj.steps ""
  Write-Log ("끝: 모든 단계 성공, {0:N1}초" -f $sw.Elapsed.TotalSeconds)
} catch [StopRun] {
  $code = 1
  Write-Log "멈춤: $($_.Exception.Message)"
  Write-Log "그때 화면 상태:"
  foreach ($l in ((Read-Now).text -split "`n")) { if ($l.Trim()) { $logLines.Add("    $l") } }
} catch {
  $code = 3
  Write-Log "오류: $($_.Exception.Message)"
} finally {
  Save-Log
}
exit $code

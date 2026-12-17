-- WildsSim 기록 도우미 (2026-12-17)
--
-- MHWilds Analytics(mh_analytics) 의 수련장 대미지 기록을 수련장을 나갔다 오지 않고 다시 켜는 도우미.
-- 그 모드 판에는 "Start Recording" 버튼 코드가 있지만 화면에 그려지지 않아서, 같은 함수를 여기서 부른다.
--   F10 (또는 메뉴 버튼): 기록이 꺼져 있으면 새로 켜고, 켜져 있으면 "Dump & Stop Recording" 과 똑같이 저장하고 끔
-- 장비·저장 데이터는 건드리지 않는다. mh_analytics 가 없으면 아무것도 안 한다.

local SCRIPT_NAME = "WildsSim Record Helper"
local HOTKEY = 0x79 -- F10

local st = { key_was_down = false, pending = nil, message = "" }

local function mods()
    local ok_s, state = pcall(require, "mh_analytics.state")
    local ok_i, io_mod = pcall(require, "mh_analytics.io")
    if not ok_s or not ok_i or type(state) ~= "table" or type(io_mod) ~= "table" then return nil end
    return state, io_mod
end

local function recording_on()
    local S = _G["MH_ANALYTICS"] -- mh_analytics 의 전역 상태
    return type(S) == "table" and S.recording == true
end

local function start()
    local state = mods()
    if not state then return "MHWilds Analytics not found" end
    if recording_on() then return "Recording already ON" end
    local ok_e, events = pcall(require, "mh_analytics.events")
    if ok_e and type(events) == "table" and events.on_session_start then pcall(events.on_session_start) end
    state.begin_recording()
    return "Recording ON (fresh buffer)"
end

local function dump_stop()
    local _, io_mod = mods()
    if not io_mod then return "MHWilds Analytics not found" end
    local ok, path, total, err = io_mod.export_session_hits_json()
    if ok then return string.format("Dumped %s hits -> %s, recording OFF", tostring(total or "?"), tostring(path)) end
    return "Dump failed: " .. tostring(err)
end

local function tick()
    local ok, down = pcall(function() return reframework:is_key_down(HOTKEY) end)
    if ok and type(down) == "boolean" then
        if down and not st.key_was_down then st.pending = recording_on() and "dump" or "start" end
        st.key_was_down = down
    end
    if not st.pending then return end
    local what = st.pending
    st.pending = nil
    local pok, msg = pcall(what == "start" and start or dump_stop)
    st.message = pok and msg or ("Error: " .. tostring(msg))
    log.info("[WildsSim] " .. st.message)
end

re.on_frame(tick)

re.on_draw_ui(function()
    if not imgui.tree_node(SCRIPT_NAME) then return end
    imgui.text("F10: start recording / dump & stop (MHWilds Analytics). Recording: " .. (recording_on() and "ON" or "OFF"))
    if imgui.button("Start Recording") then st.pending = "start" end
    imgui.same_line()
    if imgui.button("Dump & Stop") then st.pending = "dump" end
    imgui.text(st.message)
    imgui.tree_pop()
end)

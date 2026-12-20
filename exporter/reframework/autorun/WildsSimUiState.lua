-- WildsSim 게임 화면 상태 내보내기 (REFramework 스크립트, 몬스터헌터 와일즈)
--
-- 지금 화면에 떠 있는 게임 메뉴(GUI)의 글자와 상태를 텍스트 파일로 계속 저장한다.
-- 컴퓨터 사용으로 장비를 끼울 때 스크린샷 대신 이 파일을 읽어 "지금 어느 메뉴, 어느 칸, 무슨 이름"인지 확인하려고 만든 것.
-- (일반 프로그램의 접근성 트리를 게임 안에서 직접 만드는 셈)
-- ★ 읽기 전용: 게임 값을 읽는 함수(get_*)만 부른다. 화면·장비·세이브를 바꾸는 함수는 쓰지 않는다.
--
-- 저장 파일 (reframework/data/WildsSim/)
--   ui_state.txt : 보이는 메뉴의 글자·눌림 상태 요약. 내용이 바뀔 때마다 0.25초 간격으로 다시 쓴다.
--   ui_focus_log.txt : 커서 칸·메뉴 제목이 바뀔 때마다 한 줄씩 쌓인다. 키를 묶어 누른 뒤 한 번에 확인하는 용도.
--   ui_now.txt : 지금 커서·제목·세부 정보·페이지만 (seq 번호 + 맨 끝 "end"). PC 실행 스크립트(exporter/runner/wilds-run.ps1)가 읽는다.
--   ui_probe.txt : 보이는 메뉴 목록이 바뀔 때마다 전체 트리(이름·종류·위치)와 메뉴 부품의 필드 값을 자세히 쓴다.
--                  커서·페이지 번호가 어느 필드에 있는지 찾는 탐색용. 찾고 나면 ui_state.txt 에 그 값만 넣는다.
--
-- 사용법: autorun 폴더에 넣으면 자동으로 돈다. 메뉴(캠프·장비·시작 메뉴·확인창)가 열려 있을 때만 읽는다. REFramework 메뉴 → Script Generated UI → "WildsSim UI State" 에서 끄고 켤 수 있다.

local SCRIPT_NAME = "WildsSim UI State"
local STATE_PATH = "WildsSim/ui_state.txt"
local PROBE_PATH = "WildsSim/ui_probe.txt"
local LOG_PATH = "WildsSim/ui_focus_log.txt" -- 커서·메뉴 제목이 바뀔 때마다 한 줄씩 쌓는 기록 (최근 LOG_KEEP 줄)
local LOG_KEEP = 300
local NOW_PATH = "WildsSim/ui_now.txt" -- 지금 커서·제목·세부 정보·페이지만 담은 작은 파일 (PC 실행 스크립트 wilds-run.ps1 이 0.05초마다 읽는다)
local READ_EVERY = 8         -- 프레임마다가 아니라 8프레임(약 0.13초)마다 읽는다
local REFRESH_GUI_EVERY = 60 -- GUI 목록(findComponents)은 60프레임마다 새로 찾는다
local MAX_NODES = 4000       -- GUI 하나에서 따라갈 최대 부품 수 (무한 반복 방지)
local MAX_DEPTH = 40

local state = {
    enabled = true,
    probe_enabled = false, -- 새 화면을 조사할 때만 켠다 (메뉴가 바뀔 때마다 큰 파일을 써서 게임이 끊길 수 있음)
    menu_active = false,
    hide_hud = false, -- 첫 결과를 보고 항상 떠 있는 HUD 이름을 정한 뒤 켠다
    frame = 0,
    seq = 0,
    now_seq = 0,
    probe_seq = 0,
    guis = {},
    last_text = "",
    last_gui_key = "",
    last_focus = "",
    log = {},
    message = "Not written yet.",
    pending_probe = false,
}

-- 이 GUI 중 하나라도 보일 때만 읽는다 (사냥 중 HUD 만 있을 땐 아무것도 안 함 → 랙 방지, 2026-12-19)
-- GUI08 장비, GUI09 캠프 메뉴, GUI03 시작 메뉴, GUI0000xx 확인창·정렬·이름 입력 등 공용 창
local MENU_PATTERNS = { "^GUI08", "^GUI09", "^GUI03", "^GUI00000[237]$", "^GUI000027$" }
local function is_menu(name)
    for _, pat in ipairs(MENU_PATTERNS) do
        if name:find(pat) then return true end
    end
    return false
end

-- 항상 떠 있는 HUD 로 보이는 GUI 오브젝트 이름 (hide_hud 켤 때만 뺀다). 첫 결과를 보고 채운다.
local HUD_NAMES = {}

------------------------------------------------------------------------
-- 읽기 도우미 (모두 pcall)
------------------------------------------------------------------------

local function try_call(obj, name, ...)
    if obj == nil then return nil end
    local args = { ... }
    local ok, value = pcall(function() return obj:call(name, table.unpack(args)) end)
    if ok then return value end
    return nil
end

local function type_name(obj, full)
    if obj == nil then return "?" end
    local ok, td = pcall(function() return obj:get_type_definition() end)
    if not ok or td == nil then return "?" end
    local nok, name = pcall(function() return full and td:get_full_name() or td:get_name() end)
    return nok and name or "?"
end

local function clean_text(value)
    if value == nil then return nil end
    local s = tostring(value)
    s = s:gsub("<[^>]*>", ""):gsub("[\r\n]+", " / "):gsub("%s+", " ")
    s = s:match("^%s*(.-)%s*$")
    if s == "" then return nil end
    return s
end

local function text_of(obj)
    -- via.gui.Text 는 get_Message, 일부 판은 get_Text
    local msg = try_call(obj, "get_Message")
    if msg == nil then msg = try_call(obj, "get_Text") end
    return clean_text(msg)
end

local function position_of(obj)
    local pos = try_call(obj, "get_Position")
    if pos == nil then return nil end
    local ok, x, y = pcall(function() return pos.x, pos.y end)
    if ok and type(x) == "number" and type(y) == "number" then
        return string.format("%.0f,%.0f", x, y)
    end
    return nil
end

local function get_scene()
    local ok, scene = pcall(function()
        local sm = sdk.get_native_singleton("via.SceneManager")
        local smt = sdk.find_type_definition("via.SceneManager")
        return sdk.call_native_func(sm, smt, "get_CurrentScene()")
    end)
    if ok then return scene end
    return nil
end

local function array_items(arr)
    local out = {}
    if arr == nil then return out end
    local ok, n = pcall(function() return arr:get_size() end)
    if not ok or type(n) ~= "number" then
        local lok, elements = pcall(function() return arr:get_elements() end)
        if lok and type(elements) == "table" then return elements end
        return out
    end
    for i = 0, n - 1 do
        local eok, item = pcall(function() return arr:get_element(i) end)
        if eok and item ~= nil then out[#out + 1] = item end
    end
    return out
end

local function find_guis()
    local scene = get_scene()
    if scene == nil then return {} end
    local ok, arr = pcall(function()
        return scene:call("findComponents(System.Type)", sdk.typeof("via.gui.GUI"))
    end)
    if not ok then return {} end
    return array_items(arr)
end

local function gui_name(gui)
    local go = try_call(gui, "get_GameObject")
    return tostring(try_call(go, "get_Name") or "?"), go
end

local function gui_visible(gui)
    if try_call(gui, "get_Enabled") == false then return false end
    local go = try_call(gui, "get_GameObject")
    if go ~= nil and try_call(go, "get_DrawSelf") == false then return false end
    local view = try_call(gui, "get_View")
    if view == nil then return false end
    if try_call(view, "get_Visible") == false then return false end
    return true
end

------------------------------------------------------------------------
-- 트리 읽기
------------------------------------------------------------------------

-- 부품 아래의 글자를 모은다 (커서가 올라간 칸의 이름 등)
local function collect_texts(obj, depth, out, budget)
    while obj ~= nil and budget.n > 0 and depth <= 8 and #out < 8 do
        budget.n = budget.n - 1
        if try_call(obj, "get_Visible") ~= false then
            local txt = text_of(obj)
            if txt then out[#out + 1] = txt end
            collect_texts(try_call(obj, "get_Child"), depth + 1, out, budget)
        end
        obj = try_call(obj, "get_Next")
    end
end

local function is_quiet_state(ps)
    local up = ps:upper()
    return up == "" or up:find("DEFAULT") or up:find("WAIT") or up:find("NONE")
end

-- 요약: 글자가 있는 부품과, 기본이 아닌 상태(눌림·선택 등)인 Control 만 남긴다.
-- 상태에 SELECT 가 들어간 목록 칸(SelectItem)은 focus 목록에도 넣는다 = 지금 커서가 있는 칸.
local function walk_compact(obj, depth, path, out, budget, focus, gui_label)
    while obj ~= nil and budget.n > 0 and depth <= MAX_DEPTH do
        budget.n = budget.n - 1
        local ps = try_call(obj, "get_PlayState")
        ps = ps and tostring(ps) or ""
        -- HIDDEN 상태 부품은 그 아래까지 건너뛴다 (get_Visible 이 true 여도 화면엔 안 보임)
        if try_call(obj, "get_Visible") ~= false and not ps:upper():find("HIDDEN") then
            local name = tostring(try_call(obj, "get_Name") or "?")
            local here = path == "" and name or (path .. "/" .. name)
            local txt = text_of(obj)
            -- 장비 세부 정보의 슬롯 아이콘은 기본 상태여도 남긴다 (같은 스킬 호석을 슬롯 모양으로 구별, 2026-12-20)
            local interesting_state = not is_quiet_state(ps) or (ps ~= "" and here:find("PNL_status_slot", 1, true) ~= nil)
            if txt or interesting_state then
                local line = here
                if interesting_state then line = line .. " {" .. ps .. "}" end
                if txt then line = line .. " = " .. txt end
                out[#out + 1] = line
            end
            -- 페이지 점(ITM_Dot) 같은 장식용 칸은 빼고, 목록 칸만 커서로 본다
            if ps:upper():find("SELECT") and not name:find("^ITM_Dot") and type_name(obj) == "SelectItem" then
                local texts = {}
                collect_texts(try_call(obj, "get_Child"), 0, texts, { n = 300 })
                local pos = position_of(obj)
                focus[#focus + 1] = string.format("%s %s {%s}%s%s", gui_label, here:gsub("^View/RootWindow/PNL_All/", ""), ps,
                    pos and (" @" .. pos) or "", #texts > 0 and (" = " .. table.concat(texts, " | ")) or "")
            end
            walk_compact(try_call(obj, "get_Child"), depth + 1, here, out, budget, focus, gui_label)
        end
        obj = try_call(obj, "get_Next")
    end
end

-- 자세히: 보이는 부품 전부 (이름 [종류] 위치 {상태} = 글자)
local function walk_full(obj, depth, out, budget)
    while obj ~= nil and budget.n > 0 and depth <= MAX_DEPTH do
        budget.n = budget.n - 1
        local visible = try_call(obj, "get_Visible")
        local name = tostring(try_call(obj, "get_Name") or "?")
        local line = string.rep("  ", depth) .. name .. " [" .. type_name(obj) .. "]"
        local pos = position_of(obj)
        if pos then line = line .. " @" .. pos end
        local ps = try_call(obj, "get_PlayState")
        if ps and tostring(ps) ~= "" then line = line .. " {" .. tostring(ps) .. "}" end
        local txt = text_of(obj)
        if txt then line = line .. " = " .. txt end
        if visible == false then
            out[#out + 1] = line .. " (hidden)"
        else
            out[#out + 1] = line
            walk_full(try_call(obj, "get_Child"), depth + 1, out, budget)
        end
        obj = try_call(obj, "get_Next")
    end
end

-- 메뉴 부품(app.GUI…)의 필드 값. 커서·페이지·선택 번호 후보를 찾는 용도
local function field_dump(obj, out, indent)
    local ok, td = pcall(function() return obj:get_type_definition() end)
    if not ok or td == nil then return end
    local level = 0
    while td ~= nil and level < 5 do
        local tname = td:get_full_name()
        if tname:find("^via%.") or tname:find("^System%.") then break end
        out[#out + 1] = indent .. "<" .. tname .. ">"
        local fok, fields = pcall(function() return td:get_fields() end)
        if fok and fields then
            for _, f in ipairs(fields) do
                local sok, is_static = pcall(function() return f:is_static() end)
                if not (sok and is_static) then
                    local fname = f:get_name()
                    local ftype = "?"
                    pcall(function() ftype = f:get_type():get_full_name() end)
                    local vok, v = pcall(function() return obj:get_field(fname) end)
                    local shown
                    if not vok then
                        shown = "(err)"
                    elseif v == nil then
                        shown = "nil"
                    elseif type(v) == "number" or type(v) == "boolean" or type(v) == "string" then
                        shown = tostring(v)
                    else
                        local inner = nil
                        pcall(function() inner = v:get_field("m_value") end)
                        if type(inner) == "number" or type(inner) == "boolean" then
                            shown = tostring(inner)
                        else
                            local count = try_call(v, "get_Count")
                            if count == nil then pcall(function() count = v:get_size() end) end
                            shown = "<" .. type_name(v, true) .. ">" .. (type(count) == "number" and (" count=" .. count) or "")
                        end
                    end
                    out[#out + 1] = indent .. "  " .. fname .. " : " .. ftype .. " = " .. shown
                end
            end
        end
        local pok, parent = pcall(function() return td:get_parent_type() end)
        td = pok and parent or nil
        level = level + 1
    end
end

------------------------------------------------------------------------
-- 파일 쓰기
------------------------------------------------------------------------

local function write_text(path, text)
    if type(fs) == "table" and type(fs.write) == "function" then
        local ok = pcall(fs.write, path, text)
        if ok then return true end
    end
    -- fs.write 가 없는 판: json 으로 줄 목록을 저장
    local lines = {}
    for line in (text .. "\n"):gmatch("(.-)\n") do lines[#lines + 1] = line end
    return json.dump_file(path:gsub("%.txt$", ".json"), { lines = lines }) ~= false
end

local function now_text()
    local ok, s = pcall(function() return os.date("%Y-%m-%d %H:%M:%S") end)
    if ok and s then return s end
    return string.format("clock %.2f", os.clock())
end

local function visible_guis()
    local list = {}
    for _, gui in ipairs(state.guis) do
        if gui_visible(gui) then
            local name, go = gui_name(gui)
            if not (state.hide_hud and HUD_NAMES[name]) then
                list[#list + 1] = { gui = gui, name = name, go = go }
            end
        end
    end
    table.sort(list, function(a, b) return a.name < b.name end)
    return list
end

local function write_probe(list)
    local out = { "# WildsSim UI probe " .. now_text() .. "  (probe #" .. state.probe_seq .. ")", "" }
    for _, item in ipairs(list) do
        out[#out + 1] = "=== GUI " .. item.name .. " ==="
        -- 같은 게임 오브젝트에 붙은 부품들 (app.GUI… 가 메뉴 논리)
        local comps = array_items(try_call(item.go, "get_Components"))
        for _, comp in ipairs(comps) do
            local tn = type_name(comp, true)
            if not tn:find("^via%.") then
                field_dump(comp, out, "  ")
            else
                out[#out + 1] = "  <" .. tn .. ">"
            end
        end
        out[#out + 1] = "  --- tree ---"
        local budget = { n = MAX_NODES }
        walk_full(try_call(item.gui, "get_View"), 1, out, budget)
        if budget.n <= 0 then out[#out + 1] = "  (node limit reached)" end
        out[#out + 1] = ""
    end
    write_text(PROBE_PATH, table.concat(out, "\n"))
end

local function read_and_write()
    local list = visible_guis()
    local active = false
    for _, item in ipairs(list) do
        if is_menu(item.name) then active = true; break end
    end
    if not active then
        if state.menu_active then
            -- 메뉴가 닫힘: 실행 스크립트가 알 수 있게 빈 화면을 한 번 쓰고 쉰다
            state.menu_active = false
            state.last_focus = ""
            state.now_seq = state.now_seq + 1
            write_text(NOW_PATH, "seq " .. state.now_seq .. "\ntitles \nend\n")
            state.message = "No menu open (idle)."
        end
        return
    end
    state.menu_active = true
    local names = {}
    for _, item in ipairs(list) do names[#names + 1] = item.name end
    local gui_key = table.concat(names, ",")

    local body = {}
    local focus = {}
    for _, item in ipairs(list) do
        local lines = {}
        local budget = { n = MAX_NODES }
        walk_compact(try_call(item.gui, "get_View"), 0, "", lines, budget, focus, item.name)
        if #lines > 0 then
            body[#body + 1] = "[" .. item.name .. "]"
            for _, line in ipairs(lines) do body[#body + 1] = "  " .. line:gsub("^View/RootWindow/PNL_All/", "") end
        end
    end
    -- 맨 위: 커서가 있는 칸 요약 (이것만 읽어도 "지금 어디에 커서가 있는지" 알 수 있게)
    local head = { "## focus (cursor)" }
    for _, line in ipairs(focus) do head[#head + 1] = "  " .. line end
    head[#head + 1] = "## all"
    local text = table.concat(head, "\n") .. "\n" .. table.concat(body, "\n")

    -- 커서 기록: 키 여러 개를 한 번에 누른 뒤 이 파일 하나로 각 단계를 확인할 수 있게
    local titles, names, extras = {}, {}, {}
    local gui_label, pages, page_order, skills, skill_lv, slot_states = "", {}, {}, {}, {}, {}
    for _, line in ipairs(body) do
        local label = line:match("^%[(.-)%]$")
        if label then gui_label = label end
        local t = line:match("txt_title0%d = (.+)$")
        if t then titles[#titles + 1] = t end
        -- 세부 정보 창의 장비 이름 (Group00 = 커서가 가리키는 장비, Group02 = 지금 장착한 장비)
        local g, n = line:match("(PNL_Group%d+)/.-PNL_status_equipName/txt_name = (.+)$")
        if g then names[#names + 1] = g .. ": " .. n end
        -- 커서 장비(Group00)의 장비 스킬: 호석은 이름이 같아서 스킬로 구별한다
        local item, lv = line:match("PNL_Group00/PNL_windowAll00/.-PNL_status_allSkillList00/.-/([%w_]+)/PNL_skillPanel_00/txt_lvNum = (.+)$")
        if item then skill_lv[item] = lv end
        local item2, sk = line:match("PNL_Group00/PNL_windowAll00/.-PNL_status_allSkillList00/.-/([%w_]+)/PNL_skillPanel_00/txt_Name = (.+)$")
        if item2 then skills[#skills + 1] = sk .. (skill_lv[item2] and (" " .. skill_lv[item2]) or "") end
        -- 세부 정보의 슬롯 수: PNL_ref_decoIconS0N/PNL_Slot_decoIcon00 이 DISABLE 이 아니면 슬롯 있음 (Group00 = 커서 장비, Group02 = 장착 장비)
        -- 같은 스킬 호석을 슬롯 수로 구별한다 (2026-12-20 확인: ②=S00 만, ①①=S00·S01)
        local sg, sn, sst = line:match("(PNL_Group0[02])/PNL_windowAll00/.-PNL_status_slot/PNL_Decoration/PNL_ref_decoIconS(%d+)/PNL_Slot_decoIcon00 {(.-)}")
        if sg then
            slot_states[sg] = slot_states[sg] or 0
            if sst:upper() ~= "DISABLE" then slot_states[sg] = slot_states[sg] + 1 end
        end
        -- 목록 페이지 "지금/전체" (창마다)
        local where, sel = line:match("^%s*(.-)/PNL_ref_Page00/.-PNL_SELECTED/txt_select = (%d+)$")
        if where then
            local key = gui_label .. " " .. where
            if not pages[key] then page_order[#page_order + 1] = key; pages[key] = {} end
            pages[key].sel = sel
        end
        local where2, max = line:match("^%s*(.-)/PNL_ref_Page00/.-PNL_MAX/txt_max = (%d+)$")
        if where2 then
            local key = gui_label .. " " .. where2
            if not pages[key] then page_order[#page_order + 1] = key; pages[key] = {} end
            pages[key].max = max
        end
        local sort = line:match("/txt_sort = (.+)$")
        if sort then extras[#extras + 1] = "sort=" .. sort end
        local input = line:match("txt_input%d+ = (.+)$")
        if input then extras[#extras + 1] = "input=" .. input end
    end
    for _, key in ipairs(page_order) do
        extras[#extras + 1] = string.format("page %s/%s (%s)", pages[key].sel or "?", pages[key].max or "?", key)
    end
    if #skills > 0 then names[#names + 1] = "skills: " .. table.concat(skills, ", ") end
    if slot_states.PNL_Group00 then names[#names + 1] = "slots00: " .. slot_states.PNL_Group00 end
    if slot_states.PNL_Group02 then names[#names + 1] = "slots02: " .. slot_states.PNL_Group02 end
    local focus_key = table.concat(titles, " > ") .. " || " .. table.concat(focus, " || ") .. " || " .. table.concat(names, " | ") .. " || " .. table.concat(extras, " | ")
    if focus_key ~= state.last_focus then
        state.last_focus = focus_key
        state.log[#state.log + 1] = string.format("@%s f%d [%s]", now_text(), state.frame, table.concat(titles, " > "))
        for _, line in ipairs(focus) do state.log[#state.log + 1] = "    " .. line end
        if #names > 0 then state.log[#state.log + 1] = "    detail " .. table.concat(names, " | ") end
        if #extras > 0 then state.log[#state.log + 1] = "    info " .. table.concat(extras, " | ") end
        while #state.log > LOG_KEEP do table.remove(state.log, 1) end
        write_text(LOG_PATH, table.concat(state.log, "\n") .. "\n")
        -- 실행 스크립트용: 맨 앞 seq 가 바뀌면 화면이 바뀐 것
        state.now_seq = state.now_seq + 1
        local now = { "seq " .. state.now_seq, "titles " .. table.concat(titles, " > ") }
        for _, line in ipairs(focus) do now[#now + 1] = "focus " .. line end
        if #names > 0 then now[#now + 1] = "detail " .. table.concat(names, " | ") end
        if #extras > 0 then now[#now + 1] = "info " .. table.concat(extras, " | ") end
        now[#now + 1] = "end"
        write_text(NOW_PATH, table.concat(now, "\n") .. "\n")
    end

    if text ~= state.last_text then
        state.seq = state.seq + 1
        state.last_text = text
        local header = string.format("# WildsSim UI state #%d  %s  guis=%d\n# visible: %s\n", state.seq, now_text(), #list, gui_key)
        write_text(STATE_PATH, header .. text .. "\n")
        state.message = string.format("state #%d written (%d GUIs)", state.seq, #list)
    end

    if state.probe_enabled and (gui_key ~= state.last_gui_key or state.pending_probe) then
        state.last_gui_key = gui_key
        state.pending_probe = false
        state.probe_seq = state.probe_seq + 1
        pcall(write_probe, list)
    end
end

local function tick()
    if not state.enabled then return end
    state.frame = state.frame + 1
    if state.frame % REFRESH_GUI_EVERY == 1 or #state.guis == 0 and state.frame % READ_EVERY == 0 then
        state.guis = find_guis()
    end
    if state.frame % READ_EVERY ~= 0 then return end
    local ok, err = pcall(read_and_write)
    if not ok then state.message = "Error: " .. tostring(err) end
end

local hooked = false
if re.on_pre_application_entry then hooked = pcall(re.on_pre_application_entry, "UpdateBehavior", tick) end
if not hooked then re.on_frame(tick) end

re.on_draw_ui(function()
    if not imgui.tree_node(SCRIPT_NAME) then return end
    imgui.text("Writes visible menu text to reframework/data/" .. STATE_PATH .. " (read-only).")
    local c1, v1 = imgui.checkbox("Enabled", state.enabled)
    if c1 then state.enabled = v1 end
    local c2, v2 = imgui.checkbox("Write probe on menu change", state.probe_enabled)
    if c2 then state.probe_enabled = v2 end
    local c3, v3 = imgui.checkbox("Hide HUD", state.hide_hud)
    if c3 then state.hide_hud = v3 end
    if imgui.button("Write probe now") then state.pending_probe = true end
    imgui.text(string.format("GUIs found: %d", #state.guis))
    imgui.text(state.message)
    imgui.tree_pop()
end)

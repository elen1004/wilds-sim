-- WildsSim 장비 구조 덤프 (REFramework 스크립트, 몬스터헌터 와일즈) — 개발용, 한 번만 쓰면 됨
--
-- 무기(아티아 강화 보너스, 고마 아티아 시리즈·그룹 스킬)와 방어구 한계돌파가 세이브의 어디에
-- 어떤 값으로 들어 있는지 알아내려고, 장비 상자의 무기·방어구 칸이 가진 값을 그대로 파일로 쓴다.
-- 해석은 앱 쪽에서 게임 화면과 비교해서 한다. 해석이 끝나면 이 파일은 지워도 된다.
--
--   reframework/data/WildsSim/equip_dump.json
--
-- 읽기만 한다: 필드 값을 읽고, 인자 없는 get_ 함수 중 숫자·참거짓 같은 단순 값을 돌려주는 것만 부른다.
-- 세이브는 바꾸지 않는다.
--
-- 사용법: 캐릭터를 불러온 뒤 Insert 키 → Script Generated UI → "WildsSim Equip Dump" → [Dump]

local SCRIPT_NAME = "WildsSim Equip Dump"
local OUT_PATH = "WildsSim/equip_dump.json"
local AMULET_CATEGORY = 2
local EMPTY_BOX_FLAG = 0x80
local ARRAY_LIMIT = 32       -- 칸 하나 안의 배열은 앞 32개까지만
local CONTAINER_LIMIT = 400  -- 아티아 등 별도 목록은 400개까지만
local MAX_DEPTH = 2

local state = { pending = false, message = "Not dumped yet." }

local function pcall_value(fn)
    local ok, value = pcall(fn)
    if ok then return value end
    return nil
end

local function type_name(td)
    return td and pcall_value(function() return td:get_full_name() end) or "?"
end

local function is_array(value)
    return type(value) == "userdata" and pcall_value(function() return value:get_size() end) ~= nil
end

-- 박싱된 숫자 등 단순 값으로 바꾼다. 바꿀 수 없으면 nil
local function simple(value)
    local t = type(value)
    if t == "number" then return math.tointeger(value) or value end
    if t == "boolean" or t == "string" then return value end
    if t == "userdata" then
        local inner = pcall_value(function() return value:get_field("m_value") end)
        if type(inner) == "number" or type(inner) == "boolean" then return math.tointeger(inner) or inner end
    end
    return nil
end

-- 타입(부모 포함)의 인스턴스 필드 목록
local field_cache = {}
local function fields_of(td)
    local key = type_name(td)
    if field_cache[key] then return field_cache[key] end
    local list = {}
    local current = td
    local guard = 0
    while current and guard < 10 do
        guard = guard + 1
        local name = type_name(current)
        if name == "System.Object" or name == "System.ValueType" or name == "via.clr.ManagedObject" then break end
        local fields = pcall_value(function() return current:get_fields() end) or {}
        for _, f in ipairs(fields) do
            if not pcall_value(function() return f:is_static() end) then
                list[#list + 1] = { name = f:get_name(), type = type_name(pcall_value(function() return f:get_type() end)) }
            end
        end
        current = pcall_value(function() return current:get_parent_type() end)
    end
    field_cache[key] = list
    return list
end

-- 인자 없는 get_ 함수 중 값 타입을 돌려주는 것
local getter_cache = {}
local function getters_of(td)
    local key = type_name(td)
    if getter_cache[key] then return getter_cache[key] end
    local list = {}
    local methods = pcall_value(function() return td:get_methods() end) or {}
    for _, m in ipairs(methods) do
        local name = pcall_value(function() return m:get_name() end) or ""
        local params = pcall_value(function() return m:get_num_params() end)
        local ret = pcall_value(function() return m:get_return_type() end)
        local value_type = ret and pcall_value(function() return ret:is_value_type() end)
        if name:sub(1, 4) == "get_" and params == 0 and value_type then
            list[#list + 1] = { name = name, method = m, type = type_name(ret) }
        end
    end
    getter_cache[key] = list
    return list
end

local dump_object
local dump_enums

local function dump_value(value, depth, limit)
    local s = simple(value)
    if s ~= nil then return s end
    if value == nil then return nil end
    if is_array(value) then
        local n = pcall_value(function() return value:get_size() end) or 0
        local out = { _size = n }
        local items = {}
        for i = 0, math.min(n, limit) - 1 do
            items[#items + 1] = dump_value(pcall_value(function() return value:get_element(i) end), depth + 1, ARRAY_LIMIT) or "null"
        end
        out.items = items
        return out
    end
    if type(value) == "userdata" then
        if depth >= MAX_DEPTH then
            return "<" .. type_name(pcall_value(function() return value:get_type_definition() end)) .. ">"
        end
        return dump_object(value, depth + 1)
    end
    return tostring(value)
end

dump_object = function(obj, depth)
    local td = pcall_value(function() return obj:get_type_definition() end)
    local out = { _type = type_name(td) }
    if not td then return out end
    for _, f in ipairs(fields_of(td)) do
        out[f.name] = dump_value(pcall_value(function() return obj:get_field(f.name) end), depth, ARRAY_LIMIT)
    end
    local got = {}
    for _, g in ipairs(getters_of(td)) do
        local v = simple(pcall_value(function() return g.method:call(obj) end))
        if v ~= nil then got[g.name] = v end
    end
    out._getters = got
    return out
end

-- 이름에 이 낱말이 들어간 필드는 내용까지 쓴다 (아티아·한계돌파가 장비 상자 밖에 있을 수 있어서)
local INTERESTING = { "artian", "limit", "break", "transcend", "custom", "grow", "reinforce", "weapon" }
local function interesting(name)
    local lower = name:lower()
    for _, word in ipairs(INTERESTING) do
        if lower:find(word, 1, true) then return true end
    end
    return false
end

local function describe_fields(obj)
    local td = pcall_value(function() return obj:get_type_definition() end)
    local out = { _type = type_name(td), fields = {}, interesting = {} }
    if not td then return out end
    for _, f in ipairs(fields_of(td)) do
        out.fields[#out.fields + 1] = f.name .. " : " .. f.type
        if interesting(f.name) then
            out.interesting[f.name] = dump_value(pcall_value(function() return obj:get_field(f.name) end), 0, CONTAINER_LIMIT)
        end
    end
    return out
end

-- v2: 게임 안 번호표(enum). 세이브에는 방어구 시리즈·장식주·아티아 보너스가 "순번"으로만 들어 있어서,
-- 순번 → 이름(예: ID_123) → 고정 해시값(MHDB gameId 와 같을 것으로 기대)을 맞추려면 이 표가 필요하다.
-- 유틸 클래스 함수들의 인자·반환 타입에서 enum 이름을 모으고, 알려진 이름 후보도 더한다.
local UTIL_TYPES = {
    "app.MessageUtil", "app.ArtianUtil", "app.ArmorUtil", "app.WeaponUtil", "app.EquipUtil",
    "app.AccessoryUtil", "app.ArtianDef", "app.ArmorDef", "app.WeaponDef", "app.EquipDef",
    "app.HunterDef", "app.savedata.cEquipWork", "app.savedata.cArtianPartsWork",
}
local ENUM_GUESSES = {
    "app.ArmorDef.SERIES", "app.ArmorDef.SERIES_Fixed", "app.ArmorDef.ARMOR_PARTS",
    "app.EquipDef.ACCESSORY_ID", "app.EquipDef.ACCESSORY_ID_Fixed", "app.EquipDef.CATEGORY",
    "app.WeaponDef.TYPE", "app.WeaponDef.TYPE_Fixed", "app.HunterDef.Skill", "app.HunterDef.Skill_Fixed",
    "app.ArtianDef.BONUS_ID", "app.ArtianDef.BONUS_ID_Fixed", "app.ArtianDef.PERFORMANCE_TYPE",
    "app.ArtianDef.PERFORMANCE_TYPE_Fixed", "app.ArtianDef.PARTS_TYPE", "app.ArtianDef.PARTS_TYPE_Fixed",
    "app.ArtianDef.GRINDING_BONUS", "app.ArtianDef.CREATE_BONUS", "app.ArtianDef.BONUS_TYPE",
}
local ENUM_LIMIT = 4000

local function is_enum(td)
    local parent = pcall_value(function() return td:get_parent_type() end)
    return parent and type_name(parent) == "System.Enum"
end

local function enum_table(td)
    local out = {}
    local count = 0
    for _, f in ipairs(pcall_value(function() return td:get_fields() end) or {}) do
        if pcall_value(function() return f:is_static() end) and count < ENUM_LIMIT then
            local v = simple(pcall_value(function() return f:get_data(nil) end))
            if v ~= nil then
                out[f:get_name()] = v
                count = count + 1
            end
        end
    end
    return out
end

dump_enums = function()
    local methods_out = {}
    local wanted = {}
    local function want(name)
        if name and name ~= "?" then wanted[(name:gsub("%[%]$", ""))] = true end
    end
    for _, name in ipairs(ENUM_GUESSES) do want(name) end
    for _, tname in ipairs(UTIL_TYPES) do
        local td = sdk.find_type_definition(tname)
        if td then
            local list = {}
            for _, m in ipairs(pcall_value(function() return td:get_methods() end) or {}) do
                local params = {}
                for _, p in ipairs(pcall_value(function() return m:get_param_types() end) or {}) do
                    local pn = type_name(p)
                    params[#params + 1] = pn
                    want(pn)
                end
                local ret = type_name(pcall_value(function() return m:get_return_type() end))
                want(ret)
                list[#list + 1] = ret .. " " .. (pcall_value(function() return m:get_name() end) or "?") .. "(" .. table.concat(params, ", ") .. ")"
            end
            methods_out[tname] = list
        end
    end
    -- 찾은 enum 이름마다 _Fixed 짝도 시도
    local names = {}
    for name in pairs(wanted) do names[#names + 1] = name end
    for _, name in ipairs(names) do
        if not name:find("_Fixed$") then wanted[name .. "_Fixed"] = true end
    end
    local enums = {}
    for name in pairs(wanted) do
        if name:sub(1, 4) == "app." then
            local td = sdk.find_type_definition(name)
            if td and is_enum(td) then enums[name] = enum_table(td) end
        end
    end
    return methods_out, enums
end

local function run_dump()
    local manager = sdk.get_managed_singleton("app.SaveDataManager")
    local td = sdk.find_type_definition("app.SaveDataManager")
    local getter = td and td:get_method("getCurrentUserSaveData()")
    if not manager or not getter then return false, "SaveDataManager not found." end
    local save = pcall_value(function() return getter:call(manager) end)
    if not save then return false, "No save loaded. Load your character first." end
    local equip = pcall_value(function() return save:get_field("_Equip") end)
    local box = equip and pcall_value(function() return equip:get_field("_EquipBox") end)
    if not box then return false, "Equipment box not found." end

    local entries = {}
    local n = pcall_value(function() return box:get_size() end) or 0
    local counts = {}
    for i = 0, n - 1 do
        local work = pcall_value(function() return box:get_element(i) end)
        if work then
            local flags = simple(pcall_value(function() return work:get_field("Category_Gender") end)) or EMPTY_BOX_FLAG
            local category = simple(pcall_value(function() return work:call("get_Category") end))
            if (flags & EMPTY_BOX_FLAG) == 0 and category ~= AMULET_CATEGORY then
                local e = dump_object(work, 0)
                e._box = i
                e._category = category
                entries[#entries + 1] = e
                counts[tostring(category)] = (counts[tostring(category)] or 0) + 1
            end
        end
    end

    local data = {
        format = "wilds-sim-equip-dump",
        version = 2,
        exportedAt = pcall_value(function() return os.date("!%Y-%m-%dT%H:%M:%SZ") end),
        boxSize = n,
        countsByCategory = counts,
        save = describe_fields(save),
        equip = describe_fields(equip),
        entries = entries,
    }
    -- 지금 장착 중인 장비 (상자 번호로 어떤 칸인지 알 수 있으면 해석이 쉬워진다)
    for _, name in ipairs({ "_EquipIndex", "_CharmEquipped" }) do
        local cur = pcall_value(function() return equip:get_field(name) end)
        if cur then data[name] = dump_value(cur, 0, ARRAY_LIMIT) end
    end
    data.utilMethods, data.enums = dump_enums()

    if json.dump_file(OUT_PATH, data) == false then return false, "Could not write " .. OUT_PATH end
    local parts = {}
    for k, v in pairs(counts) do parts[#parts + 1] = "category " .. k .. ": " .. v end
    return true, "Saved " .. #entries .. " entries (" .. table.concat(parts, ", ") .. ") -> reframework/data/" .. OUT_PATH
end

local function tick()
    if not state.pending then return end
    state.pending = false
    local ok, success, message = pcall(run_dump)
    state.message = ok and message or ("Error: " .. tostring(success))
    if ok and not success then state.message = "Failed: " .. tostring(message) end
    log.info("[WildsSim dump] " .. state.message)
end

local hooked = false
if re.on_pre_application_entry then
    hooked = pcall(re.on_pre_application_entry, "UpdateBehavior", tick)
end
if not hooked then re.on_frame(tick) end

re.on_draw_ui(function()
    if not imgui.tree_node(SCRIPT_NAME) then return end
    imgui.text("Dumps weapon/armor box entries for WildsSim development. Read-only.")
    if imgui.button(state.pending and "Dumping..." or "Dump") then
        state.pending = true
        state.message = "Dumping..."
    end
    imgui.text(state.message)
    imgui.tree_pop()
end)

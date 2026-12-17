-- WildsSim 장착 장비 덤프 (REFramework 스크립트, 몬스터헌터 와일즈)
--
-- 지금 장착한 무기·방어구·호석·장식주와, 게임이 계산한 발동 스킬 목록을 파일로 저장한다.
-- 시뮬 세트를 게임에 맞춰 낀 뒤 스크린샷 대신 이 파일로 스킬을 대조하려고 만든 것.
-- ★ 읽기 전용: 게임 값을 읽는 함수만 부른다. 장비·세이브를 바꾸는 함수는 쓰지 않는다.
--   reframework/data/WildsSim/equipped.json
--
-- F9 한 번에 장비 상자 전체(상자 번호 순서·이름·낀 장식주)와 장식주 재고도 box.json 으로 저장한다.
--   시뮬 세트를 "어느 칸에 있는지" 알려 주는 장착 지시서를 만들 때 쓴다. 이것도 읽기만 한다.
--
-- 사용법: 장비를 바꾼 뒤 F9, 또는 Insert 로 REFramework 메뉴를 열고
--   Script Generated UI > "WildsSim Equipped Dump" > [Dump] 버튼.
--   메뉴의 Label 칸에 세트 이름(예: SIM-01)을 적어 두면 파일에 같이 들어간다.
--
-- 쓰는 게임 함수는 장비 덤프(WildsSimEquipDump.lua)의 utilMethods 목록에서 확인한 시그니처만 쓴다.
-- 확실하지 않은 것(전체 발동 스킬, EquipSkillInfo 필드 이름)은 여러 방법을 pcall 로 시도하고
-- 무엇이 됐는지 probe 칸에 남긴다. 첫 덤프를 보고 확정한다 (exporter/DUMP-NOTES.md).

local SCRIPT_NAME = "WildsSim Equipped Dump"
local JSON_PATH = "WildsSim/equipped.json"
local BOX_PATH = "WildsSim/box.json" -- 장비 상자 전체 순서 (위치 안내 지시서용)
local EMPTY_BOX_FLAG = 0x80
local HOTKEY = 0x78 -- F9
local LANG_EN, LANG_KO = 1, 11
local PLAYER = 0 -- 장비 함수의 System.Int32 인자 (덤프 v2 에서 0 = 본인)

local state = { pending = false, message = "Not dumped yet.", label = "", key_was_down = false }

------------------------------------------------------------------------
-- 읽기 도우미 (모두 pcall)
------------------------------------------------------------------------

local function number(value)
    if type(value) == "userdata" or type(value) == "table" then
        local ok, inner = pcall(function() return value:get_field("m_value") end)
        value = ok and inner or nil
    end
    if type(value) == "boolean" then return value and 1 or 0 end
    if type(value) ~= "number" then return nil end
    return math.tointeger(value) or value
end

local function field(obj, name)
    if obj == nil then return nil end
    local ok, value = pcall(function() return obj:get_field(name) end)
    if ok then return value end
    return nil
end

local function size(array)
    if array == nil then return 0 end
    local ok, value = pcall(function() return array:get_size() end)
    return ok and number(value) or 0
end

local function element(array, index)
    local ok, value = pcall(function() return array:get_element(index) end)
    if ok then return value end
    return nil
end

local function list_items(list)
    local out = {}
    if list == nil then return out end
    local ok, count = pcall(function() return list:call("get_Count") end)
    if ok and number(count) then
        for i = 0, number(count) - 1 do
            local iok, item = pcall(function() return list:call("get_Item", i) end)
            if iok and item ~= nil then out[#out + 1] = item end
        end
        return out
    end
    for i = 0, size(list) - 1 do out[#out + 1] = element(list, i) end
    return out
end

local method_cache = {}
local function method(type_name, signature)
    local key = type_name .. "::" .. signature
    if method_cache[key] == nil then
        local td = sdk.find_type_definition(type_name)
        method_cache[key] = (td and td:get_method(signature)) or false
    end
    return method_cache[key] or nil
end

local function call(type_name, signature, ...)
    local m = method(type_name, signature)
    if not m then return nil, "missing " .. type_name .. "." .. signature end
    local args = { ... }
    local ok, value = pcall(function() return m:call(nil, table.unpack(args)) end)
    if ok then return value, nil end
    return nil, tostring(value)
end

local function text(guid, language)
    if guid == nil then return nil end
    local v = call("via.gui.message", "get(System.Guid, via.Language)", guid, language)
    if type(v) == "string" and v ~= "" then return v end
    return nil
end

local enum_cache = {}
local function enum_maps(type_name)
    if enum_cache[type_name] then return enum_cache[type_name].by_value, enum_cache[type_name].by_name end
    local by_value, by_name = {}, {}
    local td = sdk.find_type_definition(type_name)
    local ok, fields = pcall(function() return td:get_fields() end)
    for _, f in ipairs(ok and fields or {}) do
        local sok, static = pcall(function() return f:is_static() end)
        if sok and static then
            local v = number(select(2, pcall(function() return f:get_data(nil) end)))
            if v then by_value[v] = f:get_name(); by_name[f:get_name()] = v end
        end
    end
    enum_cache[type_name] = { by_value = by_value, by_name = by_name }
    return by_value, by_name
end

-- 같은 이름의 _Fixed enum 값 (MHDB gameId 와 같은 값)
local function fixed(enum_type, value)
    if value == nil then return nil end
    local names = enum_maps(enum_type)
    local _, fixed_by_name = enum_maps(enum_type .. "_Fixed")
    local name = names[value]
    return name and fixed_by_name[name] or nil
end

local function skill_name(id, language)
    return text(call("app.MessageUtil", "getHunterSkillName(app.HunterDef.Skill)", id), language)
end

-- EquipSkillInfo: 필드 이름을 몰라도 타입으로 스킬 번호, 이름으로 레벨을 찾는다. 원본 필드도 남긴다
local function skill_info(info)
    local ok_td, td = pcall(function() return info:get_type_definition() end)
    if not ok_td or not td then return nil end
    local id, level, raw = nil, nil, {}
    local ok, fields = pcall(function() return td:get_fields() end)
    for _, f in ipairs(ok and fields or {}) do
        local sok, static = pcall(function() return f:is_static() end)
        if sok and not static then
            local name = f:get_name()
            local ftype = select(2, pcall(function() return f:get_type():get_full_name() end))
            local fv = field(info, name)
            local v = number(fv)
            if v == nil and fv ~= nil then
                -- 숫자가 아닌 필드는 타입 이름만 남긴다 (레벨 필드 찾기용)
                raw[name] = "<" .. tostring(ftype) .. ">"
                local mok, mv = pcall(function() return fv:call("ToString()") end)
                if mok and mv ~= nil then raw[name] = raw[name] .. " " .. tostring(mv) end
            end
            if v ~= nil then
                raw[name] = v
                if ftype == "app.HunterDef.Skill" and id == nil then id = v end
                local lower = name:lower()
                if level == nil and (lower:find("lv", 1, true) or lower:find("level", 1, true)) then level = v end
            end
        end
    end
    if level == nil then
        for _, getter in ipairs({ "get_SkillLv", "get_SkillLevel", "get_Lv", "get_Level", "get_Lvl" }) do
            local gok, gv = pcall(function() return info:call(getter) end)
            if gok and number(gv) then level = number(gv); raw[getter] = level; break end
        end
    end
    if not id or id <= 0 then return nil end
    return {
        id = id,
        fixed = fixed("app.HunterDef.Skill", id),
        level = level,
        nameKo = skill_name(id, LANG_KO),
        nameEn = skill_name(id, LANG_EN),
        raw = raw,
    }
end

local function skill_list(list)
    local out = {}
    for _, item in ipairs(list_items(list)) do
        local s = skill_info(item)
        if s then out[#out + 1] = s end
    end
    return out
end

------------------------------------------------------------------------
-- 장착 장비 (save._Equip._EquipIndex.Index: 0 무기, 1~5 머리·몸·팔·허리·다리, 6 호석 → 장비 상자 칸)
------------------------------------------------------------------------

-- 장식주 번호 → 스킬 [{id, level}] (mh_analytics 와 같은 방법: AccessoryUtil.getAllAccessoryWorks 의
-- _AccessoryWork.ID 와 _AccessoryActiveSkill, 레벨은 get_SkillLv)
local deco_skill_cache = nil
local function deco_skill_map()
    if deco_skill_cache then return deco_skill_cache end
    local map = {}
    for _, info in ipairs(list_items(call("app.AccessoryUtil", "getAllAccessoryWorks"))) do
        local id = number(field(field(info, "_AccessoryWork"), "ID"))
        if id then
            local skills = {}
            for _, si in ipairs(list_items(field(info, "_AccessoryActiveSkill"))) do
                local sid = number(field(si, "_Skill"))
                local ok, lv = pcall(function() return si:call("get_SkillLv") end)
                lv = ok and number(lv) or nil
                if sid and sid > 0 and lv and lv > 0 then skills[#skills + 1] = { id = sid, level = lv } end
            end
            map[id] = skills
        end
    end
    deco_skill_cache = map
    return map
end

local PART_NAMES = { "head", "chest", "arms", "waist", "legs" }
local RARITY_BY_TYPE = { [189] = 5, [190] = 6, [191] = 7, [192] = 8 }

local function decorations(work)
    local out = {}
    local arr = field(work, "EquipmentAccessoryIdArray")
    for i = 0, size(arr) - 1 do
        local id = number(element(arr, i))
        if id and id >= 0 then
            out[#out + 1] = {
                slot = i + 1,
                id = id,
                fixed = fixed("app.EquipDef.ACCESSORY_ID", id),
                nameKo = text(call("app.EquipDef", "Name(app.EquipDef.ACCESSORY_ID)", id), LANG_KO),
                skills = deco_skill_map()[id],
            }
        else
            out[#out + 1] = { slot = i + 1, id = nil }
        end
    end
    return out
end

local function weapon_entry(work, box)
    local data = call("app.WeaponUtil", "getWeaponData(app.savedata.cEquipWork)", work)
    return {
        box = box,
        weaponType = number(field(work, "FreeVal0")),
        weaponId = number(field(work, "FreeVal1")),
        artian = (number(field(work, "GrindingNum")) or 0) > 0,
        nameKo = data and text(call("app.WeaponUtil", "getWeaponName(app.user_data.WeaponData.cData)", data), LANG_KO) or nil,
        decorations = decorations(work),
    }
end

local function armor_entry(work, box, part)
    local series = number(field(work, "FreeVal0"))
    local ok, sp = pcall(function() return work:call("isSpUpgrade") end)
    return {
        box = box,
        part = PART_NAMES[part + 1],
        series = series,
        seriesFixed = fixed("app.ArmorDef.SERIES", series),
        nameKo = text(call("app.ArmorDef", "Name(app.ArmorDef.ARMOR_PARTS, app.ArmorDef.SERIES)", part, series), LANG_KO),
        transcended = (ok and type(sp) == "boolean") and sp or ((number(field(work, "FreeVal5")) or 0) ~= 0),
        decorations = decorations(work),
    }
end

local function talisman_entry(work, box)
    local packed = field(work, "BowgunCustomizeId")
    local skills = {}
    for i = 0, 2 do
        local v = number(element(packed, i)) or 0
        if v > 0 then
            local id = v % 1000
            skills[#skills + 1] = { id = id, level = v // 1000, nameKo = skill_name(id, LANG_KO) }
        end
    end
    local amulet_type = number(field(work, "FreeVal0"))
    return {
        box = box,
        rarity = RARITY_BY_TYPE[amulet_type],
        amuletType = amulet_type,
        skills = skills,
        slotsRaw = number(element(packed, 3)),
        decorations = decorations(work),
    }
end

------------------------------------------------------------------------
-- 게임이 계산한 발동 스킬 (확인 안 된 방법은 probe 에 결과를 남김)
------------------------------------------------------------------------

-- getEquipSets 는 8벌을 준다 (EQUIP_INDEX 순서로 보면 0 무기 … 6 호석, 7 보조 무기).
-- 전체 목록에는 보조 무기 스킬도 섞이므로, 0~6 세트 스킬 레벨을 더한 값과 전체 목록 레벨 중 작은 값을 쓴다.
-- (합이 최대 레벨을 넘으면 전체 목록 값 = 최대 레벨이 되므로 min 이 실제 장착 레벨과 같다)
-- 스킬 최대 레벨: VariousDataManager._Setting._SkillData (행마다 _skillId(Skill_Fixed), _SkillLv). mh_analytics/gamedata.lua 와 같은 경로
local max_level_cache = nil
local function max_levels()
    if max_level_cache then return max_level_cache end
    local by_fixed = {}
    local vdm = sdk.get_managed_singleton("app.VariousDataManager")
    local tbl = field(field(vdm, "_Setting"), "_SkillData")
    local get_num = method("app.user_data.SkillData", "getDataNum")
    local get_at = method("app.user_data.SkillData", "getDataByIndex(System.Int32)")
    if tbl and get_num and get_at then
        local ok, n = pcall(get_num.call, get_num, tbl)
        for i = 0, (ok and number(n) or 0) - 1 do
            local rok, row = pcall(get_at.call, get_at, tbl, i)
            if rok and row then
                local f, lv = number(field(row, "_skillId")), number(field(row, "_SkillLv"))
                if f and lv and lv > (by_fixed[f] or 0) then by_fixed[f] = lv end
            end
        end
    end
    max_level_cache = by_fixed
    return by_fixed
end

local function max_level(id)
    local f = fixed("app.HunterDef.Skill", id)
    local m = max_levels()
    return f and (m[f] or m[f + 4294967296] or m[f - 4294967296]) or nil
end

local RESERVE_SET = 7

local function game_skills(probe, decos)
    local sets, err = call("app.EquipUtil", "getEquipSets(System.Int32)", PLAYER)
    local set_items = list_items(sets)
    probe[#probe + 1] = string.format("getEquipSets(%d): %d sets%s", PLAYER, #set_items, err and (" err=" .. err) or "")
    local idx_names = enum_maps("app.EquipDef.EQUIP_INDEX")
    local names = {}
    for v, n in pairs(idx_names) do names[#names + 1] = v .. "=" .. n end
    table.sort(names)
    probe[#probe + 1] = "EQUIP_INDEX: " .. table.concat(names, ", ")
    local sum = {}
    for i, set in ipairs(set_items) do
        local per = skill_list(call("app.EquipUtil", "getActivateSkillList(app.EquipDef.EquipSet, System.Boolean, System.Boolean)", set, false, false))
        local parts = {}
        for _, s in ipairs(per) do
            parts[#parts + 1] = (s.nameKo or ("#" .. s.id)) .. (s.level and (" Lv" .. s.level) or "")
            if i - 1 ~= RESERVE_SET then sum[s.id] = (sum[s.id] or 0) + (s.level or 0) end
        end
        probe[#probe + 1] = string.format("set[%d] attack=%s: %s", i - 1,
            tostring(number(call("app.WeaponUtil", "getAttack(app.EquipDef.EquipSet)", set))), table.concat(parts, " / "))
    end
    -- 세트별 목록에는 장비 자체 스킬만 나오므로 장착 장비(보조 무기 제외)의 장식주 스킬을 더한다
    local deco_missing = 0
    for _, d in ipairs(decos or {}) do
        if d.skills then
            for _, sk in ipairs(d.skills) do sum[sk.id] = (sum[sk.id] or 0) + sk.level end
        else
            deco_missing = deco_missing + 1
        end
    end
    probe[#probe + 1] = string.format("decorations: %d, skills unknown: %d", #(decos or {}), deco_missing)
    local best, best_note = nil, nil
    if sets then
        for _, flags in ipairs({ { false, false }, { true, false }, { false, true }, { true, true } }) do
            local list, e = call("app.EquipUtil",
                "getActivateSkillList(System.Collections.Generic.List`1<app.EquipDef.EquipSet>, System.Boolean, System.Boolean)",
                sets, flags[1], flags[2])
            local skills = skill_list(list)
            local note = string.format("getActivateSkillList(sets,%s,%s): %d skills%s", tostring(flags[1]), tostring(flags[2]), #skills, e and (" err=" .. e) or "")
            probe[#probe + 1] = note
            if not best or #skills > #best then best, best_note = skills, note end
        end
    end
    -- 전체 목록은 무기 장식주 스킬을 빠뜨리거나 덜 셈(SIM-01: 슈퍼회심 없음, 공격 4) → 직접 합산하고 최대 레벨로 자른다.
    -- pieces = 상한 적용 전 합계 (시리즈·그룹 스킬은 부위 수)
    local equipped, capped_missing = {}, 0
    for id, own in pairs(sum) do
        if own > 0 then
            local cap = max_level(id)
            if not cap then capped_missing = capped_missing + 1 end
            equipped[#equipped + 1] = {
                id = id, level = cap and math.min(own, cap) or own, pieces = own, maxLevel = cap,
                nameKo = skill_name(id, LANG_KO), nameEn = skill_name(id, LANG_EN),
            }
        end
    end
    table.sort(equipped, function(a, b) return a.id < b.id end)
    probe[#probe + 1] = string.format("max level unknown: %d", capped_missing)
    return equipped, best or {}, best_note
end

-- 무기 수치 (스킬 반영 전 무기 자체 값). 장착 무기 EquipSet 은 getEquipSet(EQUIP_INDEX, 플레이어)
local function weapon_stats(probe)
    local _, by_name = enum_maps("app.EquipDef.EQUIP_INDEX")
    local idx = by_name["WEAPON"]
    probe[#probe + 1] = "EQUIP_INDEX.WEAPON = " .. tostring(idx)
    if idx == nil then return nil end
    local set, err = call("app.EquipUtil", "getEquipSet(app.EquipDef.EQUIP_INDEX, System.Int32)", idx, PLAYER)
    if not set then probe[#probe + 1] = "getEquipSet(WEAPON) failed " .. tostring(err); return nil end
    return {
        attack = number(call("app.WeaponUtil", "getAttack(app.EquipDef.EquipSet)", set)),
        affinity = number(call("app.WeaponUtil", "getCritical(app.EquipDef.EquipSet)", set)),
        attribute = number(call("app.WeaponUtil", "getAttribute(app.EquipDef.EquipSet)", set)),
        attributeValue = number(call("app.WeaponUtil", "getAttributeValue(app.EquipDef.EquipSet)", set)),
    }
end

------------------------------------------------------------------------
-- 장비 상자 전체 (box.json)
------------------------------------------------------------------------

-- 숫자·문자 필드만 골라 담는다 (구조를 모르는 재고 데이터 확인용)
local function plain_fields(obj)
    local out = {}
    local ok_td, td = pcall(function() return obj:get_type_definition() end)
    if not ok_td or not td then return out end
    local ok, fields = pcall(function() return td:get_fields() end)
    for _, f in ipairs(ok and fields or {}) do
        local sok, static = pcall(function() return f:is_static() end)
        if sok and not static then
            local v = field(obj, f:get_name())
            local n = number(v)
            if n ~= nil then out[f:get_name()] = n
            elseif type(v) == "string" then out[f:get_name()] = v end
        end
    end
    return out
end

local function field_list(obj)
    local out = {}
    local ok_td, td = pcall(function() return obj:get_type_definition() end)
    if not ok_td or not td then return out end
    local ok, fields = pcall(function() return td:get_fields() end)
    for _, f in ipairs(ok and fields or {}) do
        local tok, tn = pcall(function() return f:get_type():get_full_name() end)
        out[#out + 1] = f:get_name() .. " : " .. (tok and tostring(tn) or "?")
    end
    return out
end

local function deco_ids(work)
    local out = {}
    local arr = field(work, "EquipmentAccessoryIdArray")
    for i = 0, size(arr) - 1 do out[#out + 1] = number(element(arr, i)) or -1 end
    return out
end

local deco_name_cache = {}
local function deco_name(id)
    if deco_name_cache[id] == nil then
        deco_name_cache[id] = text(call("app.EquipDef", "Name(app.EquipDef.ACCESSORY_ID)", id), LANG_KO) or false
    end
    return deco_name_cache[id] or nil
end

local function dump_box(save, equip, box, slots)
    local items, counts = {}, { weapon = 0, armor = 0, talisman = 0, other = 0 }
    local equipped_at = {}
    for i = 0, 6 do if slots[i] then equipped_at[slots[i]] = i end end
    local used_decos = {}
    for b = 0, size(box) - 1 do
        local work = element(box, b)
        local flags = number(field(work, "Category_Gender")) or EMPTY_BOX_FLAG
        if work and (flags & EMPTY_BOX_FLAG) == 0 then
            local ok, cat = pcall(function() return work:call("get_Category") end)
            cat = ok and number(cat) or nil
            local e
            if cat == 1 then
                local w = weapon_entry(work, b)
                e = { box = b, kind = "weapon", weaponType = w.weaponType, weaponId = w.weaponId, artian = w.artian, nameKo = w.nameKo,
                      sortId = number(call("app.WeaponDef", "SortId(app.WeaponDef.TYPE, System.Int32)", w.weaponType, w.weaponId)) }
                counts.weapon = counts.weapon + 1
            elseif cat == 0 then
                local part = number(field(work, "FreeVal1")) or 0
                local series = number(field(work, "FreeVal0"))
                local tok, sp = pcall(function() return work:call("isSpUpgrade") end)
                e = {
                    box = b, kind = "armor", part = PART_NAMES[part + 1], series = series,
                    seriesFixed = fixed("app.ArmorDef.SERIES", series),
                    nameKo = text(call("app.ArmorDef", "Name(app.ArmorDef.ARMOR_PARTS, app.ArmorDef.SERIES)", part, series), LANG_KO),
                    transcended = (tok and type(sp) == "boolean") and sp or nil,
                    sortId = number(call("app.ArmorDef", "SortId(app.ArmorDef.SERIES)", series)),
                }
                counts.armor = counts.armor + 1
            elseif cat == 2 then
                local t = talisman_entry(work, b)
                e = { box = b, kind = "talisman", rarity = t.rarity, skills = t.skills, slotsRaw = t.slotsRaw }
                counts.talisman = counts.talisman + 1
            else
                e = { box = b, kind = "other", category = cat }
                counts.other = counts.other + 1
            end
            e.decorations = deco_ids(work)
            for _, d in ipairs(e.decorations) do
                if d >= 0 then used_decos[d] = (used_decos[d] or 0) + 1 end
            end
            if equipped_at[b] then e.equipped = equipped_at[b] end
            items[#items + 1] = e
        end
    end
    -- 장식주: 남는 재고(_AccessoryBox 의 ID·Num) + 장비에 낀 개수, 게임 정렬 순서(SortId)
    local stock = {}
    local abox = field(equip, "_AccessoryBox")
    for i = 0, size(abox) - 1 do
        local a = element(abox, i)
        local id, num = number(field(a, "ID")), number(field(a, "Num"))
        if id and id >= 0 and num and num > 0 then stock[id] = (stock[id] or 0) + num end
    end
    local ids = {}
    for id in pairs(used_decos) do ids[id] = true end
    for id in pairs(stock) do ids[id] = true end
    local decos = {}
    for id in pairs(ids) do
        decos[#decos + 1] = {
            id = id, fixed = fixed("app.EquipDef.ACCESSORY_ID", id), nameKo = deco_name(id),
            free = stock[id] or 0, inUse = used_decos[id] or 0,
            sortId = number(call("app.EquipDef", "SortId(app.EquipDef.ACCESSORY_ID)", id)),
            skills = deco_skill_map()[id],
        }
    end
    table.sort(decos, function(a, b) return a.id < b.id end)
    local probe = { saveFields = field_list(save) }
    local data = {
        format = "wilds-sim-box", version = 1,
        dumpedAt = select(2, pcall(function() return os.date("!%Y-%m-%dT%H:%M:%SZ") end)),
        boxSize = size(box), counts = counts, items = items, decorations = decos, probe = probe,
    }
    if json.dump_file(BOX_PATH, data) == false then return false end
    return true, counts
end

------------------------------------------------------------------------
-- 덤프
------------------------------------------------------------------------

local function run_dump()
    local manager = sdk.get_managed_singleton("app.SaveDataManager")
    local getter = method("app.SaveDataManager", "getCurrentUserSaveData()")
    if not manager or not getter then return false, "SaveDataManager not found." end
    local ok, save = pcall(getter.call, getter, manager)
    if not ok or not save then return false, "No save loaded." end
    local equip = field(save, "_Equip")
    local box = field(equip, "_EquipBox")
    local index = field(field(equip, "_EquipIndex"), "Index")
    if not box or not index then return false, "Equipment data not found." end

    local probe = {}
    local slots = {}
    for i = 0, 6 do slots[i] = number(element(index, i)) end

    local function work_at(b) return (b and b >= 0) and element(box, b) or nil end
    local weapon = work_at(slots[0]) and weapon_entry(work_at(slots[0]), slots[0]) or nil
    local armor = {}
    for p = 0, 4 do
        local w = work_at(slots[p + 1])
        if w then armor[#armor + 1] = armor_entry(w, slots[p + 1], p) end
    end
    local talisman = work_at(slots[6]) and talisman_entry(work_at(slots[6]), slots[6]) or nil

    local decos = {}
    local function add_decos(entry)
        for _, d in ipairs(entry and entry.decorations or {}) do if d.id then decos[#decos + 1] = d end end
    end
    add_decos(weapon)
    for _, a in ipairs(armor) do add_decos(a) end
    add_decos(talisman)
    local skills, all_skills, skills_note = game_skills(probe, decos)
    local ok_ws, stats = pcall(weapon_stats, probe)
    if not ok_ws then probe[#probe + 1] = "weapon_stats error " .. tostring(stats); stats = nil end

    local dumped_at = nil
    pcall(function() dumped_at = os.date("!%Y-%m-%dT%H:%M:%SZ") end)
    local raw_index = {}
    for i = 0, size(index) - 1 do raw_index[#raw_index + 1] = number(element(index, i)) end

    local data = {
        format = "wilds-sim-equipped",
        version = 2,
        dumpedAt = dumped_at,
        label = state.label,
        equipIndex = raw_index,
        weapon = weapon,
        weaponStats = stats,
        armor = armor,
        talisman = talisman,
        skills = skills,
        skillsAllSets = all_skills,
        skillsSource = skills_note,
        probe = probe,
    }
    if json.dump_file(JSON_PATH, data) == false then return false, "Could not write " .. JSON_PATH end
    local bok, bres, counts = pcall(dump_box, save, equip, box, slots)
    local box_note = (bok and bres) and string.format(" / box: %d weapons, %d armor, %d talismans", counts.weapon, counts.armor, counts.talisman)
        or (" / box dump failed: " .. tostring(bok and "write" or bres))
    return true, string.format("Dumped %s: %d skills -> reframework/data/%s", state.label ~= "" and state.label or "(no label)", #skills, JSON_PATH) .. box_note
end

local function tick()
    -- F9 (누를 때 한 번). is_key_down 이 없는 REFramework 판이면 메뉴 버튼만 쓴다
    local ok, down = pcall(function() return reframework:is_key_down(HOTKEY) end)
    if ok and type(down) == "boolean" then
        if down and not state.key_was_down then state.pending = true end
        state.key_was_down = down
    end
    if not state.pending then return end
    state.pending = false
    local pok, success, message = pcall(run_dump)
    if not pok then state.message = "Error: " .. tostring(success) else state.message = message end
    log.info("[WildsSim] " .. state.message)
end

local hooked = false
if re.on_pre_application_entry then hooked = pcall(re.on_pre_application_entry, "UpdateBehavior", tick) end
if not hooked then re.on_frame(tick) end

re.on_draw_ui(function()
    if not imgui.tree_node(SCRIPT_NAME) then return end
    imgui.text("Saves the equipped gear, active skills and the whole equipment box to files (F9). Read-only.")
    local changed, value = imgui.input_text("Label", state.label)
    if changed then state.label = value end
    if imgui.button("Dump") then state.pending = true end
    imgui.text(state.message)
    imgui.tree_pop()
end)

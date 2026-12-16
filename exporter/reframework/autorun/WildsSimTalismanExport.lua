-- WildsSim 호석 내보내기 (REFramework 스크립트, 몬스터헌터 와일즈)
--
-- 장비 상자에 있는 호석을 읽어서 파일로 저장한다. 읽기만 하고 세이브는 바꾸지 않는다.
-- version 2 부터는 아티아 무기(최종 공격력·회심·속성, 고마 아티아 시리즈·그룹 스킬)와
-- 한계돌파한 방어구도 같은 파일에 넣는다. 값은 게임 자체 함수(app.WeaponUtil 등)로 계산한다.
--   reframework/data/WildsSim/talismans.json        시뮬레이터 앱 가져오기용
--   reframework/data/WildsSim/talismans_wikidb.txt  mhwilds.wiki-db.com 세팅 시뮬 "호석 가져오기"용
--
-- 사용법: 게임에서 캐릭터를 불러온 뒤 Insert 키로 REFramework 메뉴를 열고
--   Script Generated UI > "WildsSim Talisman Export" > [Export] 버튼.
-- (REFramework 기본 글꼴에 한글이 없을 수 있어서 메뉴 글자는 영어로 둠)
--
-- 장비 상자의 호석 저장 방식 (MIT 라이선스 bulk-sell-equipment-mhwilds의 game.lua 설명을 참고함):
--   Category_Gender            0x80 비트가 켜져 있으면 빈 칸
--   get_Category()             2 = 호석 (app.EquipDef.CATEGORY.AMULET)
--   FreeVal0                   호석 종류. 189~192 = 감정 호석 레어도 5~8
--   FreeVal1                   호석 단계. 감정 호석은 항상 1
--   FreeVal4                   즐겨찾기 표시
--   BowgunCustomizeId[0..2]    스킬: 레벨 * 1000 + app.HunterDef.Skill 값 (0 = 없음)
--   BowgunCustomizeId[3]       슬롯: lv1 * 1000 + lv2 * 100 + lv3 * 10 + 플래그
--                              플래그가 0이 아니면 첫 번째 슬롯이 무기 슬롯

local SCRIPT_NAME = "WildsSim Talisman Export"
local OUT_DIR = "WildsSim/"
local JSON_PATH = OUT_DIR .. "talismans.json"
local WIKIDB_PATH = OUT_DIR .. "talismans_wikidb.txt"
local READABLE_PATH = OUT_DIR .. "talismans_list.txt"

local AMULET_CATEGORY = 2
local ARMOR_CATEGORY, WEAPON_CATEGORY = 0, 1
local EMPTY_BOX_FLAG = 0x80
local APPRAISED_LEVEL = 1
local RARITY_BY_TYPE = { [189] = 5, [190] = 6, [191] = 7, [192] = 8 }
local LANG_JA, LANG_EN, LANG_KO = 0, 1, 11 -- via.Language

local state = {
    pending = false,     -- 버튼을 눌러 다음 게임 프레임에 내보내기를 기다리는 중
    message = "Not exported yet.",
    last_ok = nil,
}

------------------------------------------------------------------------
-- 게임 값 읽기 도우미 (모든 호출을 pcall로 감싸서 실패해도 게임에 영향이 없게)
------------------------------------------------------------------------

local function number(value)
    if type(value) == "userdata" or type(value) == "table" then -- 박싱된 System.Int16/Int32
        local ok, inner = pcall(function() return value:get_field("m_value") end)
        value = ok and inner or nil
    end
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

local methods = nil
local function get_methods()
    if methods then return methods end
    local function find(type_name, signature)
        local td = sdk.find_type_definition(type_name)
        return td and td:get_method(signature) or nil
    end
    methods = {
        current_save = find("app.SaveDataManager", "getCurrentUserSaveData()"),
        skill_name = find("app.MessageUtil", "getHunterSkillName(app.HunterDef.Skill)"),
        message_get = find("via.gui.message", "get(System.Guid, via.Language)"),
        -- 아티아 무기 (덤프 v2 로 찾은 함수. 인자: 무기 번호, 무기종, 성능 종류, 보너스 목록)
        weapon_data = find("app.WeaponUtil", "getWeaponData(app.savedata.cEquipWork)"),
        weapon_name = find("app.WeaponUtil", "getWeaponName(app.user_data.WeaponData.cData)"),
        is_artian = find("app.ArtianUtil", "isArtianWeapon(app.user_data.WeaponData.cData)"),
        performance = find("app.ArtianUtil", "getPerformanceType(app.savedata.cEquipWork)"),
        bonus_ids = find("app.ArtianUtil", "getBonusIdList(app.savedata.cEquipWork)"),
        attack = find("app.WeaponUtil", "getAttack(System.Int32, app.WeaponDef.TYPE, app.ArtianDef.PERFORMANCE_TYPE, app.ArtianDef.BONUS_ID[])"),
        critical = find("app.WeaponUtil", "getCritical(System.Int32, app.WeaponDef.TYPE, app.ArtianDef.PERFORMANCE_TYPE, app.ArtianDef.BONUS_ID[])"),
        attribute = find("app.WeaponUtil", "getAttribute(System.Int32, app.WeaponDef.TYPE, app.ArtianDef.PERFORMANCE_TYPE, app.ArtianDef.BONUS_ID[])"),
        attribute_value = find("app.WeaponUtil", "getAttributeValue(System.Int32, app.WeaponDef.TYPE, app.ArtianDef.PERFORMANCE_TYPE, app.ArtianDef.BONUS_ID[])"),
        slot_levels = find("app.WeaponUtil", "getSlotLevelArray(System.Int32, app.WeaponDef.TYPE, app.ArtianDef.PERFORMANCE_TYPE, app.ArtianDef.BONUS_ID[])"),
        -- 고마 아티아의 무작위 스킬은 장비 상자 칸 하나를 EquipSet 으로 받아 발동 스킬 목록에서 읽는다
        equip_set = find("app.EquipUtil", "getEquipSet(System.Int32)"),
        set_attack = find("app.WeaponUtil", "getAttack(app.EquipDef.EquipSet)"),
        set_skills = find("app.EquipUtil", "getActivateSkillList(app.EquipDef.EquipSet, System.Boolean, System.Boolean)"),
        -- 방어구 이름
        armor_name = find("app.ArmorDef", "Name(app.ArmorDef.ARMOR_PARTS, app.ArmorDef.SERIES)"),
    }
    return methods
end

-- 스킬 이름을 언어별로 가져온다. 실패하면 nil (앱에서는 id로 매칭하므로 문제없음).
local name_cache = {}
local function skill_name(id, language)
    local key = language .. ":" .. id
    if name_cache[key] == nil then
        local m = get_methods()
        local text = nil
        if m.skill_name and m.message_get then
            local ok, value = pcall(function()
                return m.message_get:call(nil, m.skill_name:call(nil, id), language)
            end)
            if ok and type(value) == "string" and value ~= "" then text = value end
        end
        name_cache[key] = text or false
    end
    return name_cache[key] or nil
end

local function call(method, ...)
    if not method then return nil end
    local args = { ... }
    local ok, value = pcall(function() return method:call(nil, table.unpack(args)) end)
    if ok then return value end
    return nil
end

local function text(guid, language)
    local m = get_methods()
    if not guid or not m.message_get then return nil end
    local ok, value = pcall(function() return m.message_get:call(nil, guid, language) end)
    if ok and type(value) == "string" and value ~= "" then return value end
    return nil
end

-- C# List<T> / 배열을 Lua 표로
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

-- enum 의 정적 필드: 값 → 이름, 이름 → 값
local function enum_maps(type_name)
    local by_value, by_name = {}, {}
    local td = sdk.find_type_definition(type_name)
    if not td then return by_value, by_name end
    local ok, fields = pcall(function() return td:get_fields() end)
    for _, f in ipairs(ok and fields or {}) do
        local sok, static = pcall(function() return f:is_static() end)
        if sok and static then
            local v = number(select(2, pcall(function() return f:get_data(nil) end)))
            if v then
                by_value[v] = f:get_name()
                by_name[f:get_name()] = v
            end
        end
    end
    return by_value, by_name
end

------------------------------------------------------------------------
-- 호석 해석
------------------------------------------------------------------------

local function is_empty(work)
    local flags = number(field(work, "Category_Gender")) or EMPTY_BOX_FLAG
    return (flags & EMPTY_BOX_FLAG) ~= 0
end

local function category(work)
    local ok, value = pcall(function() return work:call("get_Category") end)
    return ok and number(value) or nil
end

local function decode_slots(value)
    local slots = {}
    local weapon_first = value % 10 ~= 0
    local levels = { value // 1000 % 10, value // 100 % 10, value // 10 % 10 }
    for i, level in ipairs(levels) do
        if level > 0 then
            slots[#slots + 1] = { type = (i == 1 and weapon_first) and "weapon" or "armor", level = level }
        end
    end
    return slots
end

-- 감정 호석이면 표, 제작 호석이면 (nil, 제작 호석 정보)
local function decode(work, box_index)
    local amulet_type = number(field(work, "FreeVal0"))
    local amulet_level = number(field(work, "FreeVal1"))
    local favorite = (number(field(work, "FreeVal4")) or 0) ~= 0
    local rarity = RARITY_BY_TYPE[amulet_type]

    if not rarity or amulet_level ~= APPRAISED_LEVEL then
        return nil, { box = box_index, amuletType = amulet_type, level = amulet_level }
    end

    local packed = field(work, "BowgunCustomizeId")
    if size(packed) < 4 then return nil, nil end
    local values = {}
    for i = 0, 3 do values[i + 1] = number(element(packed, i)) or 0 end

    local skills = {}
    for i = 1, 3 do
        if values[i] > 0 then
            local id = values[i] % 1000
            skills[#skills + 1] = {
                id = id,
                level = values[i] // 1000,
                nameKo = skill_name(id, LANG_KO),
                nameEn = skill_name(id, LANG_EN),
                nameJa = skill_name(id, LANG_JA),
            }
        end
    end

    return {
        box = box_index,
        rarity = rarity,
        favorite = favorite,
        skills = skills,
        slots = decode_slots(values[4]),
        raw = { values[1], values[2], values[3], values[4] }, -- 해석 검증용 원본 값
    }, nil
end

------------------------------------------------------------------------
-- 아티아 무기 (장비 상자 칸: FreeVal0 = 무기종, FreeVal1 = 무기 번호, GrindingNum > 0 = 아티아)
------------------------------------------------------------------------

local ELEMENT_BY_ATTR = { -- app.WeaponDef.ATTR
    [1] = "fire", [2] = "water", [3] = "ice", [4] = "thunder", [5] = "dragon",
    [6] = "poison", [7] = "paralysis", [8] = "sleep", [9] = "blastblight",
}

-- EquipSkillInfo 같은 구조체에서 스킬 번호와 레벨을 찾는다 (필드 이름을 몰라도 타입으로 찾음)
local function skill_info(info)
    local td = info and select(2, pcall(function() return info:get_type_definition() end))
    if not td then return nil end
    local id, level, raw = nil, nil, {}
    local ok, fields = pcall(function() return td:get_fields() end)
    for _, f in ipairs(ok and fields or {}) do
        local sok, static = pcall(function() return f:is_static() end)
        if sok and not static then
            local name = f:get_name()
            local ftype = select(2, pcall(function() return f:get_type():get_full_name() end))
            local v = number(field(info, name))
            if v == nil and type(field(info, name)) == "boolean" then v = field(info, name) and 1 or 0 end
            if v ~= nil then
                raw[name] = v
                if ftype == "app.HunterDef.Skill" and id == nil then id = v end
                local lower = name:lower()
                if level == nil and (lower:find("lv", 1, true) or lower:find("level", 1, true)) then level = v end
            end
        end
    end
    if not id or id <= 0 then return nil end
    return { id = id, level = level, nameKo = skill_name(id, LANG_KO), nameEn = skill_name(id, LANG_EN), raw = raw }
end

-- 고마 아티아의 시리즈·그룹 스킬: EquipSet 으로 받은 발동 스킬 목록. 상자 번호가 맞는지 공격력으로 확인한다.
local function artian_skills(index, expected_attack, diag)
    local m = get_methods()
    local set = call(m.equip_set, index)
    if not set then return nil, "no EquipSet" end
    local set_attack = number(call(m.set_attack, set))
    if expected_attack and set_attack ~= expected_attack then
        return nil, "EquipSet attack " .. tostring(set_attack) .. " ~= " .. tostring(expected_attack)
    end
    local best = nil
    for _, flags in ipairs({ { false, false }, { true, false }, { false, true }, { true, true } }) do
        local items = list_items(call(m.set_skills, set, flags[1], flags[2]))
        local skills = {}
        for _, item in ipairs(items) do
            local s = skill_info(item)
            if s then skills[#skills + 1] = s end
        end
        if diag then diag[#diag + 1] = string.format("flags %s/%s: %d skills", tostring(flags[1]), tostring(flags[2]), #skills) end
        if not best or #skills > #best then best = skills end
    end
    return best, nil
end

local function decode_artian(work, index, diag)
    local m = get_methods()
    local grinding = number(field(work, "GrindingNum")) or 0
    local data = call(m.weapon_data, work)
    local artian = grinding > 0
    if not artian and data and m.is_artian then artian = call(m.is_artian, data) == true end
    if not artian then return nil end

    local weapon_type = number(field(work, "FreeVal0"))
    local weapon_id = number(field(work, "FreeVal1"))
    local perf = call(m.performance, work)
    local bonuses = call(m.bonus_ids, work)
    local function stat(method) return call(method, weapon_id, weapon_type, perf, bonuses) end

    local attack = number(stat(m.attack))
    local attr = number(stat(m.attribute))
    local slots = {}
    for _, level in ipairs(list_items(stat(m.slot_levels))) do
        local v = number(level)
        if v and v > 0 then slots[#slots + 1] = v end
    end
    local skills, skill_note = artian_skills(index, attack, diag)
    return {
        box = index,
        weaponType = weapon_type,
        weaponId = weapon_id,
        nameKo = data and text(call(m.weapon_name, data), LANG_KO) or nil,
        nameEn = data and text(call(m.weapon_name, data), LANG_EN) or nil,
        attack = attack,
        affinity = number(stat(m.critical)),
        element = attr and ELEMENT_BY_ATTR[attr] or nil,
        elementValue = number(stat(m.attribute_value)),
        slots = slots,
        skills = skills, -- 발동 스킬 전부 (무기 고정 스킬 포함). 앱이 시리즈·그룹 스킬만 고른다
        skillNote = skill_note,
        raw = {
            creating = number(field(work, "BonusByCreating")),
            grinding = number(field(work, "BonusByGrinding")),
            performance = number(field(work, "FreeVal2")),
            attribute = attr, -- app.WeaponDef.ATTR (속성 종류가 비어 나올 때 확인용)
        },
    }
end

------------------------------------------------------------------------
-- 한계돌파한 방어구 (FreeVal0 = app.ArmorDef.SERIES 값, FreeVal1 = 부위 0~4)
------------------------------------------------------------------------

local series_maps = nil
local function decode_transcended(work, index)
    local ok, sp = pcall(function() return work:call("isSpUpgrade") end)
    local transcended = (ok and type(sp) == "boolean") and sp or ((number(field(work, "FreeVal5")) or 0) ~= 0)
    if not transcended then return nil end
    if not series_maps then
        local names = enum_maps("app.ArmorDef.SERIES")
        local _, fixed = enum_maps("app.ArmorDef.SERIES_Fixed")
        series_maps = { names = names, fixed = fixed }
    end
    local series = number(field(work, "FreeVal0"))
    local part = number(field(work, "FreeVal1"))
    local name = series and series_maps.names[series]
    return {
        box = index,
        series = series,
        seriesFixed = name and series_maps.fixed[name] or nil,
        part = part,
        nameKo = text(call(get_methods().armor_name, part, series), LANG_KO),
    }
end

------------------------------------------------------------------------
-- wiki-db 가져오기 형식: 스킬1,레벨1,스킬2,레벨2,스킬3,레벨3,방어구슬롯1~3,무기슬롯1~3
------------------------------------------------------------------------

local function wikidb_line(t)
    local fields = {}
    for i = 1, 3 do
        local s = t.skills[i]
        local name = s and (s.nameKo or s.nameEn or ("Skill#" .. s.id)) or ""
        fields[#fields + 1] = (name:gsub("[,\r\n]", " "))
        fields[#fields + 1] = s and tostring(s.level) or "0"
    end
    for _, kind in ipairs({ "armor", "weapon" }) do
        local levels = {}
        for _, slot in ipairs(t.slots) do
            if slot.type == kind then levels[#levels + 1] = slot.level end
        end
        table.sort(levels, function(a, b) return a > b end)
        for i = 1, 3 do fields[#fields + 1] = tostring(levels[i] or 0) end
    end
    return table.concat(fields, ",")
end

------------------------------------------------------------------------
-- 메모장으로 읽는 목록: 레어도 높은 순, 한 줄에 호석 하나
--   [R8] ★ 공격 Lv3 / 도전자 Lv1 | 슬롯: 무기①, 방어구①   (상자 12번)
------------------------------------------------------------------------

local CIRCLED = { "①", "②", "③", "④" }

local function readable_line(t)
    local skills = {}
    for i, s in ipairs(t.skills) do
        skills[i] = (s.nameKo or s.nameEn or ("스킬#" .. s.id)) .. " Lv" .. s.level
    end
    local slots = {}
    for i, slot in ipairs(t.slots) do
        slots[i] = (slot.type == "weapon" and "무기" or "방어구") .. (CIRCLED[slot.level] or tostring(slot.level))
    end
    return string.format("[R%d] %s%s | 슬롯: %s   (상자 %d번)",
        t.rarity, t.favorite and "★ " or "", table.concat(skills, " / "),
        #slots > 0 and table.concat(slots, ", ") or "없음", t.box + 1)
end

local ELEMENT_KO = {
    fire = "불", water = "물", ice = "얼음", thunder = "번개", dragon = "용",
    poison = "독", paralysis = "마비", sleep = "수면", blastblight = "폭파",
}

local function equipment_lines(artian, transcended)
    local lines = { "", string.format("아티아 무기 %d개", #artian) }
    for _, a in ipairs(artian) do
        local skills = {}
        for _, s in ipairs(a.skills or {}) do skills[#skills + 1] = (s.nameKo or s.nameEn or ("#" .. s.id)) .. (s.level and (" Lv" .. s.level) or "") end
        lines[#lines + 1] = string.format("%s | 공격력 %s, 회심 %s%%%s | 슬롯 %s%s   (상자 %d번)",
            a.nameKo or a.nameEn or "?", tostring(a.attack or "?"), tostring(a.affinity or "?"),
            a.element and (", " .. (ELEMENT_KO[a.element] or a.element) .. " " .. tostring(a.elementValue or "?")) or "",
            #a.slots > 0 and table.concat(a.slots, "-") or "없음",
            #skills > 0 and (" | " .. table.concat(skills, " / ")) or "", a.box + 1)
    end
    local names = {}
    for _, t in ipairs(transcended) do names[#names + 1] = t.nameKo or ("시리즈 " .. tostring(t.series) .. " 부위 " .. tostring(t.part)) end
    lines[#lines + 1] = ""
    lines[#lines + 1] = string.format("한계돌파(+) 방어구 %d개: %s", #names, table.concat(names, ", "))
    return lines
end

local function readable_text(talismans, crafted_count, artian, transcended)
    local sorted = {}
    for i, t in ipairs(talismans) do sorted[i] = t end
    table.sort(sorted, function(a, b)
        if a.rarity ~= b.rarity then return a.rarity > b.rarity end
        return a.box < b.box
    end)
    local by_rarity = { [5] = 0, [6] = 0, [7] = 0, [8] = 0 }
    for _, t in ipairs(sorted) do by_rarity[t.rarity] = (by_rarity[t.rarity] or 0) + 1 end
    local lines = {
        string.format("감정 호석 %d개 (R8 %d / R7 %d / R6 %d / R5 %d), 제작 호석 %d개",
            #sorted, by_rarity[8], by_rarity[7], by_rarity[6], by_rarity[5], crafted_count),
        "★ = 즐겨찾기, 상자 번호는 장비 상자에서의 순서",
        "",
    }
    for _, t in ipairs(sorted) do lines[#lines + 1] = readable_line(t) end
    for _, line in ipairs(equipment_lines(artian or {}, transcended or {})) do lines[#lines + 1] = line end
    return table.concat(lines, "\r\n") .. "\r\n"
end

------------------------------------------------------------------------
-- 내보내기 (게임 스레드에서 실행)
------------------------------------------------------------------------

local function run_export()
    local manager = sdk.get_managed_singleton("app.SaveDataManager")
    local getter = get_methods().current_save
    if not manager or not getter then return false, "SaveDataManager not found (a game update may have changed it)." end
    local ok, save = pcall(getter.call, getter, manager)
    if not ok or not save then return false, "No save loaded. Load your character, then press Export again." end

    local box = field(field(save, "_Equip"), "_EquipBox")
    if not box then return false, "Equipment box not found." end

    local talismans, crafted, artian, transcended, diag = {}, {}, {}, {}, {}
    local box_size = size(box)
    for index = 0, box_size - 1 do
        local work = element(box, index)
        local cat = work and not is_empty(work) and category(work) or nil
        if cat == AMULET_CATEGORY then
            local t, c = decode(work, index)
            if t then talismans[#talismans + 1] = t end
            if c then crafted[#crafted + 1] = c end
        elseif cat == WEAPON_CATEGORY then
            local ok, a = pcall(decode_artian, work, index, #artian == 0 and diag or nil)
            if ok and a then artian[#artian + 1] = a elseif not ok then diag[#diag + 1] = "weapon " .. index .. ": " .. tostring(a) end
        elseif cat == ARMOR_CATEGORY then
            local ok, t = pcall(decode_transcended, work, index)
            if ok and t then transcended[#transcended + 1] = t elseif not ok then diag[#diag + 1] = "armor " .. index .. ": " .. tostring(t) end
        end
    end
    local equip_index = field(field(field(save, "_Equip"), "_EquipIndex"), "Index")
    local equipped_weapon = equip_index and number(element(equip_index, 0)) or nil

    local exported_at = nil
    pcall(function() exported_at = os.date("!%Y-%m-%dT%H:%M:%SZ") end)

    local data = {
        format = "wilds-sim-talismans",
        version = 2,
        exportedAt = exported_at,
        saveSlot = number(field(manager, "CurrentUserDataIndex")),
        boxSize = box_size,
        talismans = talismans,
        crafted = crafted,
        artian = artian,
        transcended = transcended,
        equippedWeaponBox = equipped_weapon,
        diagnostics = diag,
    }

    local wrote = json.dump_file(JSON_PATH, data)
    if wrote == false then return false, "Could not write " .. JSON_PATH end

    -- wiki-db용 텍스트는 fs.write가 있는 REFramework에서만 (없으면 JSON만)
    local wiki_note = ""
    if type(fs) == "table" and type(fs.write) == "function" then
        local lines = {}
        for i, t in ipairs(talismans) do lines[i] = wikidb_line(t) end
        local wok = pcall(fs.write, WIKIDB_PATH, table.concat(lines, "\n") .. (#lines > 0 and "\n" or ""))
        local rok = pcall(fs.write, READABLE_PATH, readable_text(talismans, #crafted, artian, transcended))
        wiki_note = (wok and rok) and " + talismans_list.txt + talismans_wikidb.txt" or " (text files not written)"
    end

    return true, string.format("Saved %d appraised + %d crafted talismans, %d Artian weapons, %d transcended armor -> reframework/data/%s%s",
        #talismans, #crafted, #artian, #transcended, JSON_PATH, wiki_note)
end

local function tick()
    if not state.pending then return end
    state.pending = false
    local ok, success, message = pcall(run_export)
    if not ok then
        state.last_ok, state.message = false, "Error: " .. tostring(success)
    else
        state.last_ok, state.message = success, message
    end
    log.info("[WildsSim] " .. state.message)
end

-- 게임 스레드 콜백에서 읽는다. 없는 빌드에서는 on_frame으로 대체.
local hooked = false
if re.on_pre_application_entry then
    hooked = pcall(re.on_pre_application_entry, "UpdateBehavior", tick)
end
if not hooked then re.on_frame(tick) end

------------------------------------------------------------------------
-- REFramework 메뉴 UI
------------------------------------------------------------------------

re.on_draw_ui(function()
    if not imgui.tree_node(SCRIPT_NAME) then return end
    imgui.text("Saves talismans, Artian weapons and transcended armor to a file. Read-only: your save is not changed.")
    if imgui.button(state.pending and "Exporting..." or "Export") then
        state.pending = true
        state.message = "Exporting..."
    end
    imgui.text(state.message)
    imgui.tree_pop()
end)

-- Persistent NDJSON headless calculation worker for Path of Building (PoB1 & PoB2).
-- Protocol:
--   stdin:  one JSON object per line: { "id": "...", "method": "...", "params": { ... } }
--   stdout: one JSON object per line: { "id": "...", "ok": true|false, "result"?: ..., "error"?: ... }
--   stderr: all PoB boot logs, ConPrintf, and diagnostics (never pollute stdout!).

local protoOut = io.stdout
local protoErr = io.stderr
protoOut:setvbuf("no")
protoErr:setvbuf("no")

-- Redirect all print() calls to stderr BEFORE booting HeadlessWrapper.lua
_G.print = function(...)
	local parts = {}
	local n = select("#", ...)
	for i = 1, n do
		parts[i] = tostring(select(i, ...))
	end
	protoErr:write(table.concat(parts, "\t") .. "\n")
	protoErr:flush()
end

-- Prevent HeadlessWrapper.lua from ever blocking on io.read("*l") on startup error
local realStdinRead = function(mode)
	return io.stdin:read(mode)
end
io.read = function()
	return ""
end

-- PoB Modules/Main.lua checks global `arg`
arg = {}

local bootStart = os.clock()
local gameId = os.getenv("POB_GAME") or "poe1"
local dkjson = require("dkjson")

local function emit(payload)
	local ok, encoded = pcall(dkjson.encode, payload)
	if not ok then
		encoded = dkjson.encode({
			id = payload and payload.id or nil,
			ok = false,
			error = "JSON encode failed: " .. tostring(encoded),
		})
	end
	protoOut:write(encoded .. "\n")
	protoOut:flush()
end

-- Boot Path of Building HeadlessWrapper
local bootOk, bootErr = pcall(dofile, "HeadlessWrapper.lua")
if not bootOk then
	emit({ event = "fatal", ok = false, error = "HeadlessWrapper boot failed: " .. tostring(bootErr) })
	os.exit(1)
end

if __mainObject__ and __mainObject__.promptMsg then
	emit({ event = "fatal", ok = false, error = "PoB init error: " .. tostring(__mainObject__.promptMsg) })
	os.exit(1)
end

-- Also divert ConPrintf if defined
if _G.ConPrintf then
	_G.ConPrintf = function(fmt, ...)
		local ok, msg = pcall(string.format, fmt, ...)
		protoErr:write((ok and msg or tostring(fmt)) .. "\n")
		protoErr:flush()
	end
end

local bootMs = math.floor((os.clock() - bootStart) * 1000)
local pobVersion = (launch and launch.versionNumber) or "unknown"
local loadedMeta = nil

local function num(v)
	if type(v) == "number" then
		if v ~= v or v == math.huge or v == -math.huge then
			return nil
		end
		return v
	end
	return nil
end

local function round(v, decimals)
	local n = num(v)
	if not n then return nil end
	local mult = 10 ^ (decimals or 2)
	return math.floor(n * mult + 0.5) / mult
end

local function extractMetrics(out)
	if type(out) ~= "table" then
		return nil
	end

	local m = type(out.Minion) == "table" and out.Minion or nil
	local playerCombined = num(out.CombinedDPS) or num(out.TotalDPS) or 0
	local playerFull = num(out.FullDPS) or 0
	local minionCombined = m and (num(m.CombinedDPS) or num(m.TotalDPS) or 0) or 0
	local minionTotal = m and (num(m.TotalDPS) or 0) or 0
	local minionDot = m and (num(m.TotalDotDPS) or 0) or 0
	local minionPoison = m and (num(m.PoisonDPS) or 0) or 0

	local isMinion = minionCombined > playerCombined and minionCombined > 0
	local primaryDps = playerFull > 0 and playerFull or (isMinion and minionCombined or playerCombined)
	local primaryDpsSource = playerFull > 0 and "FullDPS" or (isMinion and "Minion.CombinedDPS" or "CombinedDPS")

	local fireRes = num(out.FireResist)
	local coldRes = num(out.ColdResist)
	local lightRes = num(out.LightningResist)
	local chaosRes = num(out.ChaosResist)

	local fireMax = (fireRes and num(out.FireResistOver75)) and (75 + num(out.FireResistOver75)) or num(out.FireResistMax) or 75
	local coldMax = (coldRes and num(out.ColdResistOver75)) and (75 + num(out.ColdResistOver75)) or num(out.ColdResistMax) or 75
	local lightMax = (lightRes and num(out.LightningResistOver75)) and (75 + num(out.LightningResistOver75)) or num(out.LightningResistMax) or 75
	local chaosMax = (chaosRes and num(out.ChaosResistOver75)) and (75 + num(out.ChaosResistOver75)) or num(out.ChaosResistMax) or 75

	-- Adjust max if actual resist exceeds 75 or if FireResistMax is explicitly in modDB
	if fireRes and fireRes > fireMax then fireMax = fireRes end
	if coldRes and coldRes > coldMax then coldMax = coldRes end
	if lightRes and lightRes > lightMax then lightMax = lightRes end
	if chaosRes and chaosRes > chaosMax then chaosMax = chaosRes end

	return {
		primaryDps = round(primaryDps, 1) or 0,
		primaryDpsSource = primaryDpsSource,
		isMinion = isMinion,
		offence = {
			fullDps = round(playerFull, 1) or 0,
			combinedDps = round(playerCombined, 1) or 0,
			totalDps = round(out.TotalDPS, 1) or 0,
			totalDotDps = round(out.TotalDotDPS, 1) or 0,
			hitChance = round(out.HitChance, 1),
			speed = round(out.Speed, 2),
			critChance = round(out.CritChance, 2),
			critMultiplier = round(out.CritMultiplier, 2),
			minion = m and {
				combinedDps = round(minionCombined, 1) or 0,
				totalDps = round(minionTotal, 1) or 0,
				totalDotDps = round(minionDot, 1) or 0,
				poisonDps = round(minionPoison, 1) or 0,
				poisonChance = round(m.PoisonChance, 1),
				poisonStacks = round(m.PoisonStacks, 2),
				speed = round(m.Speed, 2),
				life = round(m.Life, 0),
			} or nil,
		},
		defence = {
			life = round(out.Life, 0) or 0,
			lifeUnreserved = round(out.LifeUnreserved, 0),
			mana = round(out.Mana, 0) or 0,
			manaUnreserved = round(out.ManaUnreserved, 0),
			energyShield = round(out.EnergyShield, 0) or 0,
			ward = round(out.Ward, 0),
			armour = round(out.Armour, 0) or 0,
			evasion = round(out.Evasion, 0) or 0,
			totalEhp = round(out.TotalEHP, 0) or 0,
			physMaxHit = round(out.PhysicalMaximumHitTaken, 0) or 0,
			fireMaxHit = round(out.FireMaximumHitTaken, 0) or 0,
			coldMaxHit = round(out.ColdMaximumHitTaken, 0) or 0,
			lightningMaxHit = round(out.LightningMaximumHitTaken, 0) or 0,
			chaosMaxHit = round(out.ChaosMaximumHitTaken, 0) or 0,
			blockChance = round(out.BlockChance, 1) or 0,
			spellBlockChance = round(out.SpellBlockChance, 1) or 0,
			spellSuppressionChance = round(out.SpellSuppressionChance, 1) or 0,
			lifeRegen = round(out.LifeRegenRecovery or out.LifeRegen, 1),
			netLifeRegen = round(out.NetLifeRegen, 1),
			movementSpeedMod = round(out.EffectiveMovementSpeedMod, 2),
		},
		resistances = {
			fire = round(fireRes, 0) or 0,
			cold = round(coldRes, 0) or 0,
			lightning = round(lightRes, 0) or 0,
			chaos = round(chaosRes, 0) or 0,
			fireMax = round(fireMax, 0) or 75,
			coldMax = round(coldMax, 0) or 75,
			lightningMax = round(lightMax, 0) or 75,
			chaosMax = round(chaosMax, 0) or 75,
			fireTotal = round(out.FireResistTotal, 0),
			coldTotal = round(out.ColdResistTotal, 0),
			lightningTotal = round(out.LightningResistTotal, 0),
			chaosTotal = round(out.ChaosResistTotal, 0),
			fireOverCap = round(out.FireResistOverCap, 0),
			coldOverCap = round(out.ColdResistOverCap, 0),
			lightningOverCap = round(out.LightningResistOverCap, 0),
			chaosOverCap = round(out.ChaosResistOverCap, 0),
		},
		attributes = {
			str = round(out.Str, 0) or 0,
			dex = round(out.Dex, 0) or 0,
			int = round(out.Int, 0) or 0,
			strReq = round(out.ReqStr, 0),
			dexReq = round(out.ReqDex, 0),
			intReq = round(out.ReqInt, 0),
		},
	}
end

local function computeDelta(before, after)
	local function diff(a, b)
		if type(a) ~= "number" or type(b) ~= "number" then return 0 end
		return round(b - a, 2) or 0
	end
	local function pct(a, b)
		if type(a) ~= "number" or type(b) ~= "number" or a == 0 then return nil end
		return round(((b - a) / a) * 100, 2)
	end

	return {
		primaryDps = diff(before.primaryDps, after.primaryDps),
		primaryDpsPct = pct(before.primaryDps, after.primaryDps),
		fullDps = diff(before.offence.fullDps, after.offence.fullDps),
		minionCombinedDps = (before.offence.minion and after.offence.minion)
			and diff(before.offence.minion.combinedDps, after.offence.minion.combinedDps) or 0,
		life = diff(before.defence.life, after.defence.life),
		energyShield = diff(before.defence.energyShield, after.defence.energyShield),
		armour = diff(before.defence.armour, after.defence.armour),
		evasion = diff(before.defence.evasion, after.defence.evasion),
		totalEhp = diff(before.defence.totalEhp, after.defence.totalEhp),
		totalEhpPct = pct(before.defence.totalEhp, after.defence.totalEhp),
		physMaxHit = diff(before.defence.physMaxHit, after.defence.physMaxHit),
		fireMaxHit = diff(before.defence.fireMaxHit, after.defence.fireMaxHit),
		coldMaxHit = diff(before.defence.coldMaxHit, after.defence.coldMaxHit),
		lightningMaxHit = diff(before.defence.lightningMaxHit, after.defence.lightningMaxHit),
		chaosMaxHit = diff(before.defence.chaosMaxHit, after.defence.chaosMaxHit),
		blockChance = diff(before.defence.blockChance, after.defence.blockChance),
		spellBlockChance = diff(before.defence.spellBlockChance, after.defence.spellBlockChance),
		spellSuppressionChance = diff(before.defence.spellSuppressionChance, after.defence.spellSuppressionChance),
		fireResist = diff(before.resistances.fire, after.resistances.fire),
		coldResist = diff(before.resistances.cold, after.resistances.cold),
		lightningResist = diff(before.resistances.lightning, after.resistances.lightning),
		chaosResist = diff(before.resistances.chaos, after.resistances.chaos),
		fireResistTotal = diff(before.resistances.fireTotal or before.resistances.fire, after.resistances.fireTotal or after.resistances.fire),
		coldResistTotal = diff(before.resistances.coldTotal or before.resistances.cold, after.resistances.coldTotal or after.resistances.cold),
		lightningResistTotal = diff(before.resistances.lightningTotal or before.resistances.lightning, after.resistances.lightningTotal or after.resistances.lightning),
		chaosResistTotal = diff(before.resistances.chaosTotal or before.resistances.chaos, after.resistances.chaosTotal or after.resistances.chaos),
		str = diff(before.attributes.str, after.attributes.str),
		dex = diff(before.attributes.dex, after.attributes.dex),
		int = diff(before.attributes.int, after.attributes.int),
	}
end

local function listEquippedSlots()
	local list = {}
	if not build or not build.itemsTab or not build.itemsTab.slots then
		return list
	end
	for slotName, slot in pairs(build.itemsTab.slots) do
		if slot.selItemId and slot.selItemId > 0 then
			local item = build.itemsTab.items[slot.selItemId]
			if item then
				table.insert(list, {
					slotName = slotName,
					itemId = slot.selItemId,
					name = item.name or "",
					baseName = item.baseName or "",
					rarity = item.rarity or "",
				})
			end
		end
	end
	table.sort(list, function(a, b) return a.slotName < b.slotName end)
	return list
end

local function buildSummary()
	if not build or not build.calcsTab or not build.calcsTab.mainOutput then
		error("No build is currently loaded")
	end
	local out = build.calcsTab.mainOutput
	local metrics = extractMetrics(out)
	local mainSkillName = nil
	if build.calcsTab.mainEnv and build.calcsTab.mainEnv.player and build.calcsTab.mainEnv.player.mainSkill then
		local ms = build.calcsTab.mainEnv.player.mainSkill
		if ms.activeEffect and ms.activeEffect.grantedEffect then
			mainSkillName = ms.activeEffect.grantedEffect.name
		end
	end
	local grp = build.skillsTab and build.skillsTab.socketGroupList and build.skillsTab.socketGroupList[build.mainSocketGroup]
	return {
		game = gameId,
		pobVersion = pobVersion,
		buildName = loadedMeta and loadedMeta.name or (build.buildName or ""),
		xmlPath = loadedMeta and loadedMeta.xmlPath or nil,
		characterLevel = build.characterLevel or nil,
		className = build.spec and build.spec.curClassName or nil,
		ascendancyName = build.spec and build.spec.curAscendClassName or nil,
		mainSkill = mainSkillName or (grp and grp.displayLabel) or nil,
		metrics = metrics,
		equippedSlots = listEquippedSlots(),
	}
end

local SLOT_ALIASES = {
	weapon = "Weapon 1",
	weapon1 = "Weapon 1",
	mainhand = "Weapon 1",
	offhand = "Weapon 2",
	weapon2 = "Weapon 2",
	shield = "Weapon 2",
	helm = "Helmet",
	helmet = "Helmet",
	body = "Body Armour",
	bodyarmour = "Body Armour",
	bodyarmor = "Body Armour",
	chest = "Body Armour",
	gloves = "Gloves",
	boots = "Boots",
	amulet = "Amulet",
	belt = "Belt",
	ring = "Ring 1",
	ring1 = "Ring 1",
	leftring = "Ring 1",
	ring2 = "Ring 2",
	rightring = "Ring 2",
	flask1 = "Flask 1",
	flask2 = "Flask 2",
	flask3 = "Flask 3",
	flask4 = "Flask 4",
	flask5 = "Flask 5",
}

local function resolveSlotName(requested)
	if not requested or requested == "" then return nil end
	if build.itemsTab.slots[requested] then return requested end
	local norm = string.lower(tostring(requested)):gsub("[%s_%-]+", "")
	local mapped = SLOT_ALIASES[norm]
	if mapped and build.itemsTab.slots[mapped] then
		return mapped
	end
	-- Case-insensitive direct scan
	for slotName, _ in pairs(build.itemsTab.slots) do
		if string.lower(slotName) == string.lower(requested) then
			return slotName
		end
	end
	return nil
end

local function parseCandidateItem(itemText)
	if type(itemText) ~= "string" or itemText == "" then
		error("itemText is required")
	end
	local ok, item = pcall(function()
		return new("Item"):Item(itemText)
	end)
	if not ok then
		item = new("Item", itemText)
	end
	if not item or not item.baseName then
		error("Failed to parse itemText into a valid PoB Item (check English PoB format and base name)")
	end
	return item
end

local function autoDetectSlot(item)
	local candidates = {}
	for slotName, slot in pairs(build.itemsTab.slots) do
		if not slot.inactive and build.itemsTab:IsItemValidForSlot(item, slotName) then
			-- Prefer primary weapon/ring/gear slots over swap slots
			if not slotName:find("Swap") then
				table.insert(candidates, slotName)
			end
		end
	end
	table.sort(candidates)
	return candidates[1]
end

local function applyConfigOverrides(configInputs, customMods)
	if not build or not build.configTab then return end
	local changed = false

	if type(configInputs) == "table" then
		for k, v in pairs(configInputs) do
			build.configTab.input[k] = v
			changed = true
		end
	end

	if type(customMods) == "table" and #customMods > 0 then
		local lines = {}
		for _, line in ipairs(customMods) do
			if type(line) == "string" then
				local trimmed = line:match("^%s*(.-)%s*$")
				if trimmed ~= "" then
					table.insert(lines, trimmed)
				end
			end
		end
		if #lines > 0 then
			local text = table.concat(lines, "\n")
			local cset = build.configTab.configSets and build.configTab.configSets[build.configTab.activeConfigSetId]
			if cset and type(cset.customModsList) == "table" then
				-- Idempotent: replace existing Supplements / PoE Copilot Overrides block to avoid double-applying
				local found = false
				for _, blk in ipairs(cset.customModsList) do
					if blk.title == "PoE Copilot Overrides" or blk.title == "Supplements" then
						blk.text = text
						blk.enabled = true
						found = true
						break
					end
				end
				if not found then
					table.insert(cset.customModsList, {
						title = "PoE Copilot Overrides",
						enabled = true,
						text = text,
					})
				end
			else
				local prev = build.configTab.input.customMods or ""
				build.configTab.input.customMods = prev ~= "" and (prev .. "\n" .. text) or text
			end
			changed = true
		end
	end

	if changed then
		build.configTab:BuildModList()
		build.buildFlag = true
		runCallback("OnFrame")
	end
end

local function handleLoadXml(params)
	local xmlText = params.xmlText
	local xmlPath = params.xmlPath
	local name = params.name or ""

	if (not xmlText or xmlText == "") and xmlPath and xmlPath ~= "" then
		local f, err = io.open(xmlPath, "rb")
		if not f then
			error("Cannot open xmlPath '" .. tostring(xmlPath) .. "': " .. tostring(err))
		end
		xmlText = f:read("*a")
		f:close()
		if name == "" then
			name = xmlPath:match("([^\\/]+)$") or xmlPath
		end
	end
	if not xmlText or xmlText == "" then
		error("Either xmlPath or xmlText is required")
	end

	local t0 = os.clock()
	loadBuildFromXML(xmlText, name)
	applyConfigOverrides(params.configInputs, params.customMods)
	loadedMeta = {
		name = name,
		xmlPath = xmlPath,
		loadedAt = os.time(),
		loadMs = math.floor((os.clock() - t0) * 1000),
	}
	local summary = buildSummary()
	summary.loadMs = loadedMeta.loadMs
	return summary
end

local function handleDiffItem(params)
	if not build or not build.calcsTab then
		error("No build is loaded; call load_xml first")
	end
	local t0 = os.clock()
	local newItem = parseCandidateItem(params.itemText)
	local slotName = resolveSlotName(params.slotName) or autoDetectSlot(newItem)
	if not slotName then
		error("Could not resolve valid target slot for item '" .. tostring(newItem.name) .. "' (requested: " .. tostring(params.slotName) .. ")")
	end
	local slot = build.itemsTab.slots[slotName]
	local prevItem = slot and slot.selItemId and build.itemsTab.items[slot.selItemId] or nil

	local calcFunc, calcBase = build.calcsTab:GetMiscCalculator()
	local afterOut = calcFunc({ repSlotName = slotName, repItem = newItem })
	local before = extractMetrics(calcBase)
	local after = extractMetrics(afterOut)
	local delta = computeDelta(before, after)

	return {
		slotName = slotName,
		replacedItem = prevItem and { name = prevItem.name, baseName = prevItem.baseName, rarity = prevItem.rarity } or nil,
		candidateItem = { name = newItem.name, baseName = newItem.baseName, rarity = newItem.rarity },
		before = before,
		after = after,
		delta = delta,
		calcMs = math.floor((os.clock() - t0) * 1000),
	}
end

local function handleDiffBatch(params)
	if not build or not build.calcsTab then
		error("No build is loaded; call load_xml first")
	end
	local items = params.items
	if type(items) ~= "table" or #items == 0 then
		error("items array must be non-empty")
	end
	local t0 = os.clock()
	local calcFunc, calcBase = build.calcsTab:GetMiscCalculator()
	local before = extractMetrics(calcBase)
	local results = {}

	for idx, entry in ipairs(items) do
		local ok, resOrErr = pcall(function()
			local cand = parseCandidateItem(entry.itemText)
			local slotName = resolveSlotName(entry.slotName or params.slotName) or autoDetectSlot(cand)
			if not slotName then
				error("No valid slot for item #" .. tostring(idx))
			end
			local slot = build.itemsTab.slots[slotName]
			local prevItem = slot and slot.selItemId and build.itemsTab.items[slot.selItemId] or nil
			local afterOut = calcFunc({ repSlotName = slotName, repItem = cand })
			local after = extractMetrics(afterOut)
			return {
				id = entry.id or tostring(idx),
				label = entry.label or cand.name or cand.baseName,
				ok = true,
				slotName = slotName,
				price = entry.price,
				currency = entry.currency,
				replacedItem = prevItem and prevItem.name or nil,
				candidateName = cand.name,
				after = after,
				delta = computeDelta(before, after),
			}
		end)
		if ok then
			table.insert(results, resOrErr)
		else
			table.insert(results, {
				id = entry.id or tostring(idx),
				label = entry.label or ("item-" .. tostring(idx)),
				ok = false,
				price = entry.price,
				currency = entry.currency,
				error = tostring(resOrErr),
			})
		end
	end

	return {
		before = before,
		count = #results,
		results = results,
		calcMs = math.floor((os.clock() - t0) * 1000),
	}
end

local function handleSimulateMod(params)
	if not build or not build.calcsTab then
		error("No build is loaded; call load_xml first")
	end
	local slotName = resolveSlotName(params.slotName)
	if not slotName then
		error("Unknown slotName: " .. tostring(params.slotName))
	end
	local slot = build.itemsTab.slots[slotName]
	local prevItem = slot and slot.selItemId and build.itemsTab.items[slot.selItemId] or nil
	if not prevItem or not prevItem.raw then
		error("No item equipped in slot: " .. slotName)
	end

	local t0 = os.clock()
	local raw = prevItem.raw

	-- Optional quality override
	if type(params.quality) == "number" then
		local qLine = "Quality: " .. tostring(math.floor(params.quality))
		if raw:find("Quality:%s*%d+") then
			raw = raw:gsub("Quality:%s*%d+", qLine, 1)
		else
			raw = raw .. "\n" .. qLine
		end
	end

	-- Optional substring replacements
	if type(params.replaceMods) == "table" then
		for _, rule in ipairs(params.replaceMods) do
			if type(rule.match) == "string" and type(rule.with) == "string" then
				-- Plain literal replace
				local s, e = raw:find(rule.match, 1, true)
				if s then
					raw = raw:sub(1, s - 1) .. rule.with .. raw:sub(e + 1)
				end
			end
		end
	end

	-- Optional mod additions
	if type(params.addMods) == "table" and #params.addMods > 0 then
		for _, modLine in ipairs(params.addMods) do
			if type(modLine) == "string" and modLine ~= "" then
				raw = raw .. "\n" .. modLine
			end
		end
	end

	local modItem = parseCandidateItem(raw)
	local calcFunc, calcBase = build.calcsTab:GetMiscCalculator()
	local afterOut = calcFunc({ repSlotName = slotName, repItem = modItem })
	local before = extractMetrics(calcBase)
	local after = extractMetrics(afterOut)

	return {
		slotName = slotName,
		originalItem = { name = prevItem.name, baseName = prevItem.baseName, rarity = prevItem.rarity },
		modifiedRaw = raw,
		before = before,
		after = after,
		delta = computeDelta(before, after),
		calcMs = math.floor((os.clock() - t0) * 1000),
	}
end

local function handleGetSlotRaw(params)
	if not build or not build.itemsTab then
		error("No build is loaded")
	end
	local slotName = resolveSlotName(params.slotName)
	if not slotName then
		error("Unknown slotName: " .. tostring(params.slotName))
	end
	local slot = build.itemsTab.slots[slotName]
	local item = slot and slot.selItemId and build.itemsTab.items[slot.selItemId] or nil
	if not item then
		return { slotName = slotName, equipped = false, raw = nil }
	end
	return {
		slotName = slotName,
		equipped = true,
		name = item.name,
		baseName = item.baseName,
		rarity = item.rarity,
		raw = item.raw,
	}
end

-- Derive the dynamic ids PoB assigns to socketed cluster-jewel passives.
--
-- Cluster passives live at `65536 + per-instance hash`, computed by PoB when it
-- builds the cluster subgraphs from the socketed jewel items. A hand-built XML
-- cannot express them (the CN character API only returns relative ids), which is
-- why exported builds silently lose cluster notables. This hands the job back to
-- PoB itself: rebuild the subgraphs, then read the ids it allocated.
--
-- The `nodes` list in <Spec nodes> is untouched by this call; the caller decides
-- which ids to persist (all ids >= 65536 are the cluster ones).
local function handleDeriveClusterNodes(params)
	if not build or not build.spec then
		error("No build is loaded")
	end
	local spec = build.spec
	if type(spec.BuildClusterJewelGraphs) ~= "function" then
		error("This PoB build has no PassiveSpec:BuildClusterJewelGraphs")
	end

	-- Optional: let the caller feed the API's relative hashes (unused by PoB when
	-- the jewel items themselves are present, but harmless and matches ImportTab).
	if type(params.hashesEx) == "table" and #params.hashesEx > 0 then
		local hashes = {}
		for _, value in ipairs(params.hashesEx) do
			hashes[#hashes + 1] = tonumber(value) or value
		end
		spec.extended_hashes = hashes
	end

	-- Optional: run PoB's own official-import path over a character passives
	-- payload (hashes / hashes_ex / mastery_effects / jewel_data). ImportTab is
	-- the only place that knows how to turn the API's relative ids into the
	-- dynamic cluster node ids, so this is the way to allocate clusters on a
	-- build that never carried them.
	local importInfo = nil
	if type(params.passivesJson) == "string" and params.passivesJson ~= "" then
		local okDec, passives = pcall(dkjson.decode, params.passivesJson)
		if okDec and type(passives) == "table" then
			-- ImportTab wants CharacterPassivesData: basic fields + passives + jewels.
			local charData = {
				class = params.className,
				league = params.league or "Standard",
				level = tonumber(params.level) or 1,
				jewels = {},
				passives = passives,
			}
			if type(charData.class) ~= "string" or charData.class == "" then
				-- Fall back to the numeric class id the API returns.
				charData.class = tonumber(passives.character) or passives.character or "Witch"
			end
			local okImp, err = pcall(function()
				build.importTab:ImportPassiveTreeAndJewels(charData, false)
			end)
			importInfo = { ok = okImp, error = okImp and nil or tostring(err), className = charData.class }
		else
			importInfo = { ok = false, error = "passivesJson is not valid JSON" }
		end
	end

	local t0 = os.clock()
	spec:BuildClusterJewelGraphs()
	if type(spec.BuildAllDependsAndPaths) == "function" then
		spec:BuildAllDependsAndPaths()
	end

	-- Everything PoB created for the socketed cluster jewels.
	local ids = {}
	local sockets = {}
	for socketId, subGraph in pairs(spec.subGraphs or {}) do
		local entry = { socketId = socketId, nodes = {} }
		for _, node in ipairs(subGraph.nodes or {}) do
			if type(node.id) == "number" then
				if node.id >= 65536 then
					ids[node.id] = true
					entry.nodes[#entry.nodes + 1] = {
						id = node.id,
						name = node.name,
						oidx = node.oidx,
						orbit = node.orbit,
						alloc = node.alloc == true,
						sd = node.sd,
						type = node.type,
					}
				end
			end
		end
		table.sort(entry.nodes, function(a, b) return a.id < b.id end)
		sockets[#sockets + 1] = entry
	end

	-- Ids PoB actually allocated, plus the full set it knows about.
	local allocated = {}
	for id in pairs(ids) do
		if spec.allocNodes and spec.allocNodes[id] then
			allocated[#allocated + 1] = id
		end
	end
	for _, id in ipairs(spec.allocSubgraphNodes or {}) do
		if type(id) == "number" and id >= 65536 then
			allocated[#allocated + 1] = id
		end
	end
	local function uniqueSorted(list)
		local seen, out = {}, {}
		for _, id in ipairs(list) do
			if not seen[id] then
				seen[id] = true
				out[#out + 1] = id
			end
		end
		table.sort(out)
		return out
	end
	local all = {}
	for id in pairs(ids) do all[#all + 1] = id end

	return {
		subgraphSockets = sockets,
		nodeIds = uniqueSorted(all),
		allocatedIds = uniqueSorted(allocated),
		importInfo = importInfo,
		deriveMs = math.floor((os.clock() - t0) * 1000),
	}
end

local UTILITY_MASTERY_PATTERNS = {
	"corrupted blood",
	"cannot be frozen",
	"cannot be ignited",
	"cannot be shocked",
	"cannot be stunned",
	"cannot be cursed",
	"cannot be slowed",
	"recover.*life on minion death",
	"increased effect of offerings",
	"critical strikes",
	"unaffected by",
	"wither",
}

local function isUtilityStatList(sdList)
	if type(sdList) ~= "table" then return false end
	for _, line in ipairs(sdList) do
		local low = string.lower(tostring(line))
		for _, pat in ipairs(UTILITY_MASTERY_PATTERNS) do
			if low:find(pat) then
				return true
			end
		end
	end
	return false
end

local function copyStringList(tbl)
	local out = {}
	if type(tbl) ~= "table" then return out end
	for _, v in ipairs(tbl) do
		if type(v) == "string" and v ~= "" then
			table.insert(out, v)
		end
	end
	return out
end

local function nodeDisplayName(node)
	if not node then return "" end
	return tostring(node.dn or node.name or node.id or "")
end

local function serializeNodePath(pathList, targetNode)
	local out = {}
	if type(pathList) ~= "table" or #pathList == 0 then
		return out
	end
	-- PoB stores node.path starting from targetNode back toward the allocated tree;
	-- normalize to allocation order (first step -> ... -> targetNode).
	local reversed = (#pathList > 1 and targetNode and pathList[1] == targetNode)
	if reversed then
		for i = #pathList, 1, -1 do
			local p = pathList[i]
			if p then
				table.insert(out, {
					id = p.id,
					nameEn = nodeDisplayName(p),
					type = p.type or "Normal",
				})
			end
		end
	else
		for i = 1, #pathList do
			local p = pathList[i]
			if p then
				table.insert(out, {
					id = p.id,
					nameEn = nodeDisplayName(p),
					type = p.type or "Normal",
				})
			end
		end
	end
	return out
end

local function scoreTreeDelta(sortBy, before, delta, points)
	local pts = math.max(1, tonumber(points) or 1)
	local dpsPctPerPt = (num(delta.primaryDpsPct) or 0) / pts
	local ehpPctPerPt = (num(delta.totalEhpPct) or 0) / pts
	local basePhys = num(before.defence.physMaxHit) or 0
	local physPctPerPt = (basePhys > 0) and (((num(delta.physMaxHit) or 0) / basePhys) * 100 / pts) or 0
	local lifePerPt = (num(delta.life) or 0) / pts
	local physPerPt = (num(delta.physMaxHit) or 0) / pts

	if sortBy == "dps" then
		return dpsPctPerPt * 10 + ehpPctPerPt * 0.25
	elseif sortBy == "ehp" or sortBy == "survival" then
		return ehpPctPerPt * 1.4 + physPctPerPt * 1.0 + (lifePerPt / 60) * 0.3 + dpsPctPerPt * 0.15
	elseif sortBy == "physMaxHit" then
		return physPerPt + ehpPctPerPt * 10
	elseif sortBy == "life" then
		return lifePerPt + ehpPctPerPt * 5
	else
		-- balanced: strong weight on both DPS% and EHP%/PhysMaxHit% per point
		return dpsPctPerPt * 1.0 + ehpPctPerPt * 1.2 + physPctPerPt * 0.7
	end
end

local function computeMaxResDelta(before, after)
	return {
		fire = (after.resistances.fireMax or 75) - (before.resistances.fireMax or 75),
		cold = (after.resistances.coldMax or 75) - (before.resistances.coldMax or 75),
		lightning = (after.resistances.lightningMax or 75) - (before.resistances.lightningMax or 75),
		chaos = (after.resistances.chaosMax or 75) - (before.resistances.chaosMax or 75),
	}
end

local function computeTreeFingerprint()
	local ids = {}
	local allocCount = 0
	if build and build.spec and build.spec.nodes then
		for id, node in pairs(build.spec.nodes) do
			if node.alloc and node.type ~= "ClassStart" and node.type ~= "AscendClassStart" then
				allocCount = allocCount + 1
				table.insert(ids, tostring(id))
			end
		end
	end
	table.sort(ids)
	local mPairs = {}
	if build and build.spec and type(build.spec.masterySelections) == "table" then
		for nid, eid in pairs(build.spec.masterySelections) do
			table.insert(mPairs, tostring(nid) .. ":" .. tostring(eid))
		end
	end
	table.sort(mPairs)
	return allocCount, table.concat(ids, ",") .. "|" .. table.concat(mPairs, ",")
end

local function handleScanTree(params)
	if not build or not build.calcsTab or not build.spec or not build.spec.nodes then
		error("No build is loaded; call load_xml first")
	end
	local t0 = os.clock()
	local maxDist = math.min(math.max(math.floor(tonumber(params.maxDist) or 4), 1), 6)
	local topK = math.min(math.max(math.floor(tonumber(params.topK) or 12), 3), 30)
	local sortBy = tostring(params.sortBy or "balanced")
	local includeSmall = params.includeSmall == true
	local includeLowValue = params.includeLowValueAllocated ~= false

	if build.spec.BuildAllDependsAndPaths then
		pcall(function() build.spec:BuildAllDependsAndPaths() end)
	end

	local calcFunc, calcBase = build.calcsTab:GetMiscCalculator()
	local before = extractMetrics(calcBase)
	local granted = (build.calcsTab.mainEnv and build.calcsTab.mainEnv.grantedPassives) or {}
	local masterySelections = (type(build.spec.masterySelections) == "table") and build.spec.masterySelections or {}
	local allocatedCount, treeSignature = computeTreeFingerprint()

	local assignedMasteryEffects = {}
	for nid, eid in pairs(masterySelections) do
		assignedMasteryEffects[eid] = nid
	end

	local addCandidates = {}
	local nearbySockets = {}
	local masteryCandidates = {}
	local utilityMasteries = {}
	local evaluatedCount = 0

	-- 1. Scan unallocated Notables / Keystones / Sockets / Masteries within maxDist
	for nodeId, node in pairs(build.spec.nodes) do
		local dist = num(node.pathDist)
		if not node.alloc
			and dist and dist >= 1 and dist <= maxDist
			and not node.ascendancyName
			and not node.isProxy
			and not node.isBlighted
			and node.type ~= "ClassStart"
			and node.type ~= "AscendClassStart"
			and not granted[nodeId]
			and type(node.path) == "table" and #node.path > 0
		then
			local points = #node.path
			if node.type == "Socket" then
				table.insert(nearbySockets, {
					id = node.id,
					nameEn = nodeDisplayName(node),
					type = node.type,
					points = points,
					path = serializeNodePath(node.path, node),
				})
			elseif node.type == "Mastery" and type(node.masteryEffects) == "table" then
				local treeMasteryEffects = build.spec.tree and build.spec.tree.masteryEffects
				if treeMasteryEffects then
					for _, me in ipairs(node.masteryEffects) do
						local eid = me.effect
						if eid and (not assignedMasteryEffects[eid] or assignedMasteryEffects[eid] == node.id) then
							local effect = treeMasteryEffects[eid]
							if effect then
								local ok, res = pcall(function()
									local effectNode = {
										id = node.id,
										type = node.type,
										name = node.name,
										sd = copyStringList(effect.sd),
									}
									build.spec.tree:ProcessStats(effectNode)
									local addSet = { [effectNode] = true }
									for _, pNode in ipairs(node.path) do
										if pNode ~= node then
											addSet[pNode] = true
										end
									end
									local afterOut = calcFunc({ addNodes = addSet })
									local after = extractMetrics(afterOut)
									local delta = computeDelta(before, after)
									local maxResDelta = computeMaxResDelta(before, after)
									local score = scoreTreeDelta(sortBy, before, delta, points)
									return {
										id = node.id,
										effectId = eid,
										nameEn = nodeDisplayName(node),
										statsEn = effectNode.sd,
										points = points,
										path = serializeNodePath(node.path, node),
										delta = delta,
										maxResDelta = maxResDelta,
										perPoint = {
											dpsPct = round((delta.primaryDpsPct or 0) / points, 2) or 0,
											ehpPct = round((delta.totalEhpPct or 0) / points, 2) or 0,
											physMaxHit = round((delta.physMaxHit or 0) / points, 1) or 0,
											life = round((delta.life or 0) / points, 1) or 0,
										},
										score = round(score, 3) or 0,
										isUtility = isUtilityStatList(effectNode.sd),
									}
								end)
								if ok and res then
									evaluatedCount = evaluatedCount + 1
									if res.score > 0.01 or res.delta.primaryDps > 0 or res.delta.totalEhp > 0 or res.delta.life > 0 or res.delta.physMaxHit > 0 then
										table.insert(masteryCandidates, res)
									end
									if res.isUtility then
										table.insert(utilityMasteries, res)
									end
								end
							end
						end
					end
				end
			elseif node.type == "Notable" or node.type == "Keystone" or (includeSmall and node.type == "Normal") then
				local ok, entry = pcall(function()
					local addSet = {}
					for _, pNode in ipairs(node.path) do
						addSet[pNode] = true
					end
					local afterOut = calcFunc({ addNodes = addSet })
					local after = extractMetrics(afterOut)
					local delta = computeDelta(before, after)
					local maxResDelta = computeMaxResDelta(before, after)
					local score = scoreTreeDelta(sortBy, before, delta, points)
					return {
						id = node.id,
						nameEn = nodeDisplayName(node),
						type = node.type,
						statsEn = copyStringList(node.sd),
						points = points,
						path = serializeNodePath(node.path, node),
						delta = delta,
						maxResDelta = maxResDelta,
						perPoint = {
							dpsPct = round((delta.primaryDpsPct or 0) / points, 2) or 0,
							ehpPct = round((delta.totalEhpPct or 0) / points, 2) or 0,
							physMaxHit = round((delta.physMaxHit or 0) / points, 1) or 0,
							life = round((delta.life or 0) / points, 1) or 0,
						},
						score = round(score, 3) or 0,
					}
				end)
				if ok and entry then
					evaluatedCount = evaluatedCount + 1
					table.insert(addCandidates, entry)
				end
			end
		end
	end

	table.sort(addCandidates, function(a, b)
		if a.score ~= b.score then return a.score > b.score end
		if a.points ~= b.points then return a.points < b.points end
		return a.id < b.id
	end)
	local topAddNodes = {}
	for i = 1, math.min(topK, #addCandidates) do
		table.insert(topAddNodes, addCandidates[i])
	end

	table.sort(masteryCandidates, function(a, b)
		if a.score ~= b.score then return a.score > b.score end
		if a.points ~= b.points then return a.points < b.points end
		return a.effectId < b.effectId
	end)
	local topMasteries = {}
	for i = 1, math.min(8, #masteryCandidates) do
		table.insert(topMasteries, masteryCandidates[i])
	end

	table.sort(utilityMasteries, function(a, b)
		if a.points ~= b.points then return a.points < b.points end
		return a.score > b.score
	end)
	local topUtilityMasteries = {}
	for i = 1, math.min(8, #utilityMasteries) do
		table.insert(topUtilityMasteries, utilityMasteries[i])
	end

	table.sort(nearbySockets, function(a, b)
		if a.points ~= b.points then return a.points < b.points end
		return a.id < b.id
	end)

	-- 2. Scan removable allocated dead-end stubs & leaf notables/masteries
	local lowValueAllocated = {}
	if includeLowValue then
		-- First collect all pure-Normal dead-end stubs (1..3 nodes) to keep only maximal stubs
		local pureStubById = {}
		local coveredByLargerStub = {}
		for nodeId, node in pairs(build.spec.nodes) do
			if node.alloc
				and not node.ascendancyName
				and node.type == "Normal"
				and type(node.depends) == "table" and #node.depends >= 1 and #node.depends <= 3
			then
				local allNormal = true
				for _, d in ipairs(node.depends) do
					if d.type ~= "Normal" or d.ascendancyName then
						allNormal = false
						break
					end
				end
				if allNormal then
					pureStubById[nodeId] = node
				end
			end
		end
		for rootId, rootNode in pairs(pureStubById) do
			if #rootNode.depends > 1 then
				for _, d in ipairs(rootNode.depends) do
					if d.id ~= rootId and pureStubById[d.id] and #pureStubById[d.id].depends < #rootNode.depends then
						coveredByLargerStub[d.id] = true
					end
				end
			end
		end

		for nodeId, node in pairs(build.spec.nodes) do
			if node.alloc
				and not node.ascendancyName
				and node.type ~= "ClassStart"
				and node.type ~= "AscendClassStart"
				and node.type ~= "Socket"
				and type(node.depends) == "table" and #node.depends >= 1
			then
				local isStub = (pureStubById[nodeId] ~= nil) and (not coveredByLargerStub[nodeId])
				local isSingleLeaf = (node.type ~= "Normal") and (#node.depends == 1)
				if isStub or isSingleLeaf then
					local ok, rem = pcall(function()
						local remSet = {}
						local remNodes = {}
						for _, d in ipairs(node.depends) do
							remSet[d] = true
							table.insert(remNodes, {
								id = d.id,
								nameEn = nodeDisplayName(d),
								type = d.type or "Normal",
							})
						end
						local pts = #node.depends
						local afterOut = calcFunc({ removeNodes = remSet })
						local after = extractMetrics(afterOut)
						local delta = computeDelta(before, after)

						local breaksAttr = false
						if before.attributes.strReq and before.attributes.str >= before.attributes.strReq and after.attributes.str < (after.attributes.strReq or before.attributes.strReq) then
							breaksAttr = true
						end
						if before.attributes.dexReq and before.attributes.dex >= before.attributes.dexReq and after.attributes.dex < (after.attributes.dexReq or before.attributes.dexReq) then
							breaksAttr = true
						end
						if before.attributes.intReq and before.attributes.int >= before.attributes.intReq and after.attributes.int < (after.attributes.intReq or before.attributes.intReq) then
							breaksAttr = true
						end

						local breaksRes = false
						if (before.resistances.fire >= before.resistances.fireMax and after.resistances.fire < after.resistances.fireMax)
							or (before.resistances.cold >= before.resistances.coldMax and after.resistances.cold < after.resistances.coldMax)
							or (before.resistances.lightning >= before.resistances.lightningMax and after.resistances.lightning < after.resistances.lightningMax)
							or (before.resistances.chaos >= before.resistances.chaosMax and after.resistances.chaos < after.resistances.chaosMax)
						then
							breaksRes = true
						end

						local lossPerPt = math.abs(math.min(0, num(delta.primaryDpsPct) or 0)) / pts
							+ math.abs(math.min(0, num(delta.totalEhpPct) or 0)) / pts * 1.2
						return {
							id = node.id,
							nameEn = nodeDisplayName(node),
							type = node.type,
							statsEn = copyStringList(node.sd),
							refundPoints = pts,
							nodes = remNodes,
							isDeadEndStub = isStub,
							breaksAttrReq = breaksAttr,
							breaksResCap = breaksRes,
							delta = delta,
							lossPerPoint = round(lossPerPt, 3) or 0,
						}
					end)
					if ok and rem then
						evaluatedCount = evaluatedCount + 1
						table.insert(lowValueAllocated, rem)
					end
				end
			end
		end

		table.sort(lowValueAllocated, function(a, b)
			-- Pure dead-end small stubs that don't break attr/res come first
			local aSafeStub = a.isDeadEndStub and not a.breaksAttrReq and not a.breaksResCap
			local bSafeStub = b.isDeadEndStub and not b.breaksAttrReq and not b.breaksResCap
			if aSafeStub ~= bSafeStub then return aSafeStub end
			local aSafe = not a.breaksAttrReq and not a.breaksResCap
			local bSafe = not b.breaksAttrReq and not b.breaksResCap
			if aSafe ~= bSafe then return aSafe end
			if a.lossPerPoint ~= b.lossPerPoint then return a.lossPerPoint < b.lossPerPoint end
			return a.refundPoints > b.refundPoints
		end)
		if #lowValueAllocated > 10 then
			local trimmed = {}
			for i = 1, 10 do trimmed[i] = lowValueAllocated[i] end
			lowValueAllocated = trimmed
		end
	end

	return {
		game = gameId,
		pobVersion = pobVersion,
		buildName = loadedMeta and loadedMeta.name or (build.buildName or ""),
		xmlPath = loadedMeta and loadedMeta.xmlPath or nil,
		characterLevel = build.characterLevel or nil,
		treeMeta = {
			allocatedCount = allocatedCount,
			treeSignature = treeSignature,
			evaluatedCount = evaluatedCount,
		},
		sortBy = sortBy,
		maxDist = maxDist,
		before = before,
		topAddNodes = topAddNodes,
		topMasteries = topMasteries,
		utilityMasteries = topUtilityMasteries,
		nearbySockets = nearbySockets,
		lowValueAllocated = lowValueAllocated,
		calcMs = math.floor((os.clock() - t0) * 1000),
	}
end

-- Signal ready to parent Node.js WorkerPool
emit({
	event = "ready",
	ok = true,
	game = gameId,
	pobVersion = pobVersion,
	bootMs = bootMs,
})

-- Main NDJSON command loop
while true do
	local line = realStdinRead("*l")
	if not line then
		break
	end
	if line ~= "" then
		local req, _, decErr = dkjson.decode(line)
		if type(req) ~= "table" then
			emit({ id = nil, ok = false, error = "Invalid JSON request: " .. tostring(decErr) })
		else
			local id = req.id
			local method = req.method
			local params = type(req.params) == "table" and req.params or {}

			if method == "shutdown" then
				emit({ id = id, ok = true, result = { bye = true } })
				break
			elseif method == "ping" then
				emit({
					id = id,
					ok = true,
					result = {
						game = gameId,
						pobVersion = pobVersion,
						bootMs = bootMs,
						uptimeMs = math.floor((os.clock() - bootStart) * 1000),
						loadedBuild = loadedMeta,
					},
				})
			else
				local ok, result = pcall(function()
					if method == "load_xml" then
						return handleLoadXml(params)
					elseif method == "get_summary" then
						return buildSummary()
					elseif method == "diff_item" then
						return handleDiffItem(params)
					elseif method == "diff_items_batch" then
						return handleDiffBatch(params)
					elseif method == "simulate_mod" then
						return handleSimulateMod(params)
					elseif method == "get_slot_raw" then
						return handleGetSlotRaw(params)
					elseif method == "scan_tree" then
						return handleScanTree(params)
					elseif method == "derive_cluster_nodes" then
						return handleDeriveClusterNodes(params)
					else
						error("Unknown method: " .. tostring(method))
					end
				end)
				if ok then
					emit({ id = id, ok = true, result = result })
				else
					emit({ id = id, ok = false, error = tostring(result) })
				end
			end
		end
	end
end

-- Run from the repository root: lua tests/company-cash.test.lua
local lines, calls, state = {}, 0, {}
local repeated = 0
package.preload.HJOnce = function()
    return { repeated = function() repeated = repeated + 1; return true end }
end
local originalPrint = print
print = function(line) lines[#lines + 1] = line end
local cur = {}
cur.CurrencyMap = { Find = function()
    if state.unreadable then error("unreadable") end
    return state.balance
end }
function cur:AddCurrency(amount, reason, effect, forced, actor, career, business, format)
    calls = calls + 1
    state.lastDelta = amount
    assert(reason == 0 and effect.Value == 1 and actor.Value == 1 and forced == true)
    assert(career == "None" and business.Value == -1 and type(format) == "table")
    if state.mode == "throw_before" then error("payment_error") end
    if state.mode ~= "unchanged" then state.balance = state.balance + amount end
    if state.mode == "throw_after" then error("reply_error") end
    if state.mode == "partial" then state.balance = state.balance - 1 end
    if state.mode == "unreadable_after" then state.unreadable = true end
    return true
end
local household = { GetComponent = function() if not state.noCurrency then return cur end end }
inzoi = {
    FB1EntityId = function() return {} end,
    EB2ComponentType = { Currency = 17 },
    EB1TransactionReason = { Default = 0 },
    getB2Manager = function()
        return { FindHousehold = function(_, id)
            assert(id.Value == 10)
            if not state.noHousehold then return household end
        end }
    end
}
local owner = {
    GetEntityId = function() return { Value = state.actor or 1 } end,
    GetHouseholdEntityId = function() return { Value = 10 } end
}
local handler = assert(loadfile("mods/HouseholdJournal_N4CZ4Z/lua/B2/Zoi/CareerServer.lua"))()
local seq = 0
local function request(arg, number, op)
    if not number then seq = seq + 1; number = seq end
    handler.on_lua_message({}, owner, "HouseholdJournal.career", tostring(number) .. ":" .. (op or "m") .. ":" .. arg)
    return lines[#lines], number
end
local function expect(arg, detail, opts, op)
    state = opts or { balance = 100 }
    if state.balance == nil then state.balance = 100 end
    local line = request(arg, nil, op)
    assert(line:sub(-#detail) == detail, line .. " expected " .. detail)
end

expect("25/10", "ok,1,m,credited_25_100_125")
assert(calls == 1 and state.balance == 125)
local first, creditedSeq = lines[#lines], seq
request("25/10", creditedSeq)
request("99/10", creditedSeq)
assert(calls == 1 and state.balance == 125 and lines[#lines] == first)
assert(repeated == 0, "money uses lifetime deduplication before HJOnce")

for _, amount in ipairs({ "0", "-1", "1.5", "abc", "2147483648", "999999999999999999999999999" }) do
    expect(amount .. "/10", "refused_bad_amount")
end
expect("25/11", "refused_household_changed")
expect("25/10", "refused_no_household", { noHousehold = true })
expect("25/10", "refused_no_currency", { noCurrency = true })
expect("25/10", "refused_bad_balance", { unreadable = true })
expect("25/10", "refused_bad_balance", { balance = 0 / 0 })
expect("25/10", "refused_bad_balance", { balance = math.huge })
expect("25/10", "refused_bad_balance", { balance = 9007199254740990 })
assert(calls == 1, "preflight refusals cannot call AddCurrency")

for _, mode in ipairs({ "throw_before", "throw_after", "unchanged", "partial", "unreadable_after" }) do
    state = { balance = 100, mode = mode }
    local beforeCalls = calls
    local line, uncertainSeq = request("25/10")
    assert(line:find(",fail,1,m,uncertain_", 1, true), line)
    assert(calls == beforeCalls + 1)
    request("25/10", uncertainSeq)
    assert(calls == beforeCalls + 1 and lines[#lines] == line, "uncertain credit must never repeat")
end
expect("2147483647/10", "credited_2147483647_100_2147483747")
expect("1/10", "credited_1_9007199254740990_9007199254740991", { balance = 9007199254740990 })

expect("25/10", "ok,1,d,debited_25_100_75", nil, "d")
assert(state.balance == 75 and state.lastDelta == -25)
local debited, debitedSeq, debitCalls = lines[#lines], seq, calls
request("25/10", debitedSeq, "d")
request("99/10", debitedSeq, "d")
assert(calls == debitCalls and state.balance == 75 and lines[#lines] == debited)
request("25/10", debitedSeq, "m")
assert(lines[#lines]:find("uncertain_duplicate_operation", 1, true) and calls == debitCalls)
request("25/10", creditedSeq, "d")
assert(lines[#lines]:find("uncertain_duplicate_operation", 1, true) and calls == debitCalls)
assert(repeated == 0, "both transfer directions bypass the short deduplication window")

for _, amount in ipairs({ "0", "-1", "1.5", "abc", "2147483648", "999999999999999999999999999" }) do
    expect(amount .. "/10", "refused_bad_amount", nil, "d")
end
expect("25/11", "refused_household_changed", nil, "d")
expect("101/10", "refused_insufficient_funds", nil, "d")
expect("1/10", "refused_insufficient_funds", { balance = 0 }, "d")
expect("25/10", "refused_no_household", { noHousehold = true }, "d")
expect("25/10", "refused_no_currency", { noCurrency = true }, "d")
expect("25/10", "refused_bad_balance", { unreadable = true }, "d")
expect("25/10", "refused_bad_balance", { balance = 0 / 0 }, "d")
expect("25/10", "refused_bad_balance", { balance = math.huge }, "d")
expect("25/10", "refused_bad_balance", { balance = 9007199254740992 }, "d")
assert(calls == debitCalls, "deposit refusals cannot debit the household")

for _, mode in ipairs({ "throw_before", "throw_after", "unchanged", "partial", "unreadable_after" }) do
    state = { balance = 100, mode = mode }
    local beforeCalls = calls
    local line, uncertainSeq = request("25/10", nil, "d")
    assert(line:find(",fail,1,d,uncertain_", 1, true), line)
    assert(calls == beforeCalls + 1 and state.lastDelta == -25)
    request("25/10", uncertainSeq, "d")
    assert(calls == beforeCalls + 1 and lines[#lines] == line, "uncertain debit must never repeat")
end
expect("100/10", "debited_100_100_0", nil, "d")
expect("2147483647/10", "debited_2147483647_2147483647_0", { balance = 2147483647 }, "d")
expect("1/10", "debited_1_9007199254740991_9007199254740990", { balance = 9007199254740991 }, "d")
print = originalPrint
print("company cash Lua checks passed")

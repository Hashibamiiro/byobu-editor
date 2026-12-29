/**
 * Phase 5.2: Built-in Lua templates and asset-hint scanner for the World Editor "Engine" tab.
 */

export interface EngineTemplateSpec {
  id: string;
  label: string;
  description: string;
  lua: string;
}

export const ENGINE_TEMPLATES: ReadonlyArray<EngineTemplateSpec> = [
  {
    id: 'scene_composer',
    label: '行為シーン・コンポーザ（標準 byobuEngine）',
    description: '複数の軸選択を組み合わせて行動文・フラグ・変数を制御する標準テンプレートです。',
    lua: `-- byobuEngine v1: 行為シーン・コンポーザ
function init(ctx)
  host.log("scene_composer initialized on surface:", ctx.surface)
  return {
    state = {
      vars = { turn_count = 0 }
    }
  }
end

function on_reply(ctx)
  local prev = (ctx.state and ctx.state.vars and ctx.state.vars.turn_count) or 0
  local next_turn = prev + 1
  host.log("turn:", next_turn, "rng:", string.format("%.3f", host.rng()))
  return {
    state = {
      vars = { turn_count = next_turn }
    }
  }
end

function confirm(ctx, pending)
  local parts = {}
  if type(pending) == "table" then
    for axis_id, opt_id in pairs(pending) do
      table.insert(parts, tostring(axis_id) .. "=" .. tostring(opt_id))
    end
  end
  table.sort(parts)
  local summary = table.concat(parts, " / ")
  return {
    text = summary ~= "" and ("【行動確定】" .. summary) or "",
    state = {
      vars = { last_confirmed = summary }
    }
  }
end

function on_button(ctx, id)
  host.log("button clicked:", id)
  return {
    send = "ボタン「" .. tostring(id) .. "」を実行する。",
    clearPending = true
  }
end
`,
  },
  {
    id: 'figure_motion',
    label: '立ち絵の動き（呼吸など）',
    description: 'ボタンで人物の呼吸や揺れを強めたり、元に戻したりするテンプレートです。',
    lua: `-- byobuEngine v1: 立ち絵の動き
-- state.motion に「人物の名前かID = 項目と数値」を返す。"*" は全員。
-- 項目: breath 呼吸 / head 首 / sway 髪・袖・裾 / lean 重心 / chest 胸元 / hip 腰まわり / mouth 話すときの口 / eye 目の微かな動き
-- 数値は普段の何倍か（0〜4）。0で止まり、1で元に戻る。"normal" はすべて元に戻す。
-- 今の値は ctx.state.motion["人物のID"].breath などで読める（普段どおりの項目は入らない）。
local WHO = "*"

function ui(ctx)
  return {
    buttons = {
      { id = "motion_excited", label = "息をはずませる", dock = "right" },
      { id = "motion_still", label = "息をひそめる", dock = "right" },
      { id = "motion_normal", label = "落ち着く", dock = "right" },
    }
  }
end

function on_button(ctx, id)
  if id == "motion_excited" then
    return { state = { motion = { [WHO] = { breath = 2.5, chest = 1.5 } } } }
  elseif id == "motion_still" then
    return { state = { motion = { [WHO] = { breath = 0.3, sway = 0.5, lean = 0 } } } }
  elseif id == "motion_normal" then
    return { state = { motion = { [WHO] = "normal" } } }
  end
end
`,
  },
  {
    id: 'fuf_shim_starter',
    label: 'FUF / RisuAI 互換スターター',
    description: 'getChatVar / setChatVar / onOutput を使う RisuAI Lua スクリプト移植用テンプレートです。',
    lua: `-- RisuAI / FUF 互換スターター（byobuEngine 薄いシム対応）
function onStart(triggerId)
  local day = getChatVar(triggerId, "fuf_day")
  if day == "" then
    setChatVar(triggerId, "fuf_day", "1")
  end
  print("FUF onStart: day=" .. getChatVar(triggerId, "fuf_day"))
end

function onOutput(triggerId)
  local len = getChatLength(triggerId)
  local day = tonumber(getChatVar(triggerId, "fuf_day")) or 1
  if len > 0 then
    local last = getChatData(triggerId, len - 1)
    if string.find(last, "翌日") then
      day = day + 1
      setChatVar(triggerId, "fuf_day", tostring(day))
      reloadDisplay(triggerId)
    end
  end
end

function onButtonClick(triggerId, code)
  addChat(triggerId, "user", "【操作】" .. tostring(code))
  sendChat(triggerId)
end
`,
  },
];

const ASSET_EXT_PATTERN = /["']([A-Za-z0-9_.\-/]+\.(?:png|jpe?g|webp|avif|gif|mp3|wav|ogg|m4a|flac|aac))["']/gi;

/**
 * Scan Lua string literals for referenced asset filenames and return matching names
 * present in `availableAssets` (plus any explicit filename literals up to 200 items).
 */
export function extractAssetHintsFromLua(
  lua: string,
  availableAssets: ReadonlyArray<string>,
): string[] {
  if (!lua) return [];
  const available = new Set(availableAssets);
  const found: string[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  ASSET_EXT_PATTERN.lastIndex = 0;
  while ((match = ASSET_EXT_PATTERN.exec(lua)) !== null) {
    const raw = match[1].trim();
    if (!raw || seen.has(raw)) continue;
    if (available.size === 0 || available.has(raw)) {
      seen.add(raw);
      found.push(raw);
      if (found.length >= 200) break;
    }
  }
  return found;
}

/**
 * Match asset names using a simple glob pattern (* and ? wildcards, case-insensitive).
 * Useful for FUF-style dynamically constructed asset names (e.g. `yantar_*_act_*`).
 */
export function matchAssetPattern(
  pattern: string,
  availableAssets: ReadonlyArray<string>,
): string[] {
  const clean = pattern.trim().replace(/\*+/g, '*');
  if (!clean) return [];
  const escaped = clean.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  const re = new RegExp(`^${escaped}$`, 'i');
  return availableAssets.filter((name) => re.test(name)).slice(0, 200);
}

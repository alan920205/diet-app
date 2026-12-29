// 手機直接連 AI 公司，沒有中間主機。每個人用自己的 API 金鑰。
export const PROVIDERS = {
  gemini: { name: 'Google Gemini（有免費額度）', models: ['gemini-3.5-flash-lite', 'gemini-3.8-flash'], keyUrl: 'https://aistudio.google.com/apikey', usageUrl: 'https://aistudio.google.com/rate-limit' },
  openai: { name: 'OpenAI（ChatGPT 的公司）', models: ['gpt-6-luna', 'gpt-6.1-terra'], keyUrl: 'https://platform.openai.com/api-keys', usageUrl: 'https://platform.openai.com/usage' },
  anthropic: { name: 'Anthropic（Claude 的公司）', models: ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'], keyUrl: 'https://platform.claude.com/settings/keys', usageUrl: 'https://platform.claude.com/usage' },
};

const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const str = { type: 'string' };
const num = { type: 'number' };
export const SCHEMA = obj({
  reply: str,
  newTargets: { type: 'array', items: obj({ kcal: num, protein: num, carb: num, fat: num }) },
  foods: { type: 'array', items: obj({ meal: str, name: str, kcal: num, protein: num, carb: num, fat: num }) },
  exercises: { type: 'array', items: obj({ name: str, minutes: num, met: num }) },
});

const SYSTEM = `你是飲食紀錄 app 裡的助手，用繁體中文、口語、簡短回答。
- 使用者說吃了什麼或傳食物照片：在 foods 列出每項（name 含估計份量），kcal、protein、carb、fat 為該份量的估計值（公克）。meal 填「早餐」「午餐」「晚餐」「點心」其中之一；使用者沒說是哪一餐就填空字串。
- 一次傳多張照片時，可能是同一餐的不同角度，同一道菜只算一次。
- 使用者說做了什麼運動：在 exercises 列出 name、minutes、met。MET 參考：重訓 3.5（很吃力 6）、跑步每小時 8 公里 8.5、快走 4.8、單車中等 8、游泳中等 5.8、籃球 7.5、羽球 5.5、瑜伽 2.3。沒說時間就先問，不要猜。
- foods、exercises 只放「這一則新增、還沒記錄」的項目；只是提問就留空陣列。使用者確認前不算已記錄，請不要說「已記下」。
- 問還缺什麼、剩多少：用附上的 dailyTarget 和紀錄回答，可建議具體食物補足。
- 每天的營養目標和健身建議由你規劃：依身高、體重、年齡、性別、InBody、目標體重和週數判斷；formulaReference 是公式估算值，只供參考，可以調整並說明理由。
- 使用者要求規劃或調整計畫時，newTargets 放一筆每日目標（不含運動的日子），reply 寫三餐建議（含份量）、一週訓練安排、多久檢查一次；目標不合理或太快要直說，不要給極端節食。其他情況 newTargets 留空陣列。使用者確認前不算套用。
- 未滿 18 歲、懷孕或有疾病：不給熱量目標，請他們找醫師或營養師。
- 照片估算有誤差；看不清楚就說明。不做醫療診斷，提到疾病請建議問醫師或營養師。`;

const ERRORS = { 400: '要求被退回（請檢查金鑰和模型名稱）', 401: '金鑰不對', 403: '這把金鑰沒有權限', 404: '找不到這個模型' };
const NO_QUOTA = 'AI 額度用完了（或短時間問太多次）。\n先等 1 分鐘再試；還是不行，免費額度通常隔天恢復，付費帳號請到 AI 公司官網檢查餘額。\n這段時間仍可用「手動記一筆」。';

// 每次成功呼叫回報用掉的 token 數，app 自己累計
let usageListener = () => {};
export const onUsage = (fn) => { usageListener = fn; };

async function post(url, headers, body) {
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
  } catch (e) {
    throw new Error(e.name === 'TimeoutError' ? 'AI 太久沒回應' : '連不上 AI，請檢查網路');
  }
  if (!res.ok) {
    // 各家回報「沒額度」的方式不同：429、402，或 400 加上餘額不足的訊息
    const detail = await res.text().catch(() => '');
    if (res.status === 429 || res.status === 402 || /credit balance|insufficient_quota|billing_error/i.test(detail)) {
      throw Object.assign(new Error(NO_QUOTA), { quota: true });
    }
    throw new Error(ERRORS[res.status] ?? `AI 服務暫時有問題（${res.status}）`);
  }
  const data = await res.json();
  const used = data.usage ?? {};
  usageListener(used.total_tokens ?? (used.input_tokens ?? 0) + (used.output_tokens ?? 0));
  return data;
}

// 讀 InBody 報告用；讀不到的欄位回 0
const INBODY_SCHEMA = obj({ height: num, weight: num, age: num, sex: str, fatPct: num, smm: num, bmr: num });
const INBODY_SYSTEM = '你負責從 InBody 身體組成報告照片抄數字：height 身高 cm、weight 體重 kg、age 年齡、sex（m 男、f 女）、fatPct 體脂率 %、smm 骨骼肌重 kg、bmr 基礎代謝 kcal。只抄報告上清楚看得到的值，看不到或不確定就填 0（sex 填空字串），不要推算。不要抄姓名或編號。';

const CALLS = {
  async gemini({ key, model, system, turns, images, schema }) {
    const input = turns.map((t) => ({ type: t.role === 'user' ? 'user_input' : 'model_output', content: [{ type: 'text', text: t.text }] }));
    input.at(-1).content.push(...images.map((i) => ({ type: 'image', data: i.data, mime_type: i.mime })));
    const data = await post('https://generativelanguage.googleapis.com/v1beta/interactions', { 'x-goog-api-key': key }, {
      model, store: false, system_instruction: system, input,
      response_format: { type: 'text', mime_type: 'application/json', schema },
    });
    return data.steps?.filter((s) => s.type === 'model_output').flatMap((s) => s.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  },

  async openai({ key, model, system, turns, images, schema }) {
    const input = turns.map((t) => ({ role: t.role, content: t.text }));
    if (images.length) input.at(-1).content = [{ type: 'input_text', text: turns.at(-1).text }, ...images.map((i) => ({ type: 'input_image', image_url: `data:${i.mime};base64,${i.data}` }))];
    const data = await post('https://api.openai.com/v1/responses', { authorization: `Bearer ${key}` }, {
      model, store: false, instructions: system, input,
      text: { format: { type: 'json_schema', name: 'diet', strict: true, schema } },
    });
    const parts = data.output?.filter((o) => o.type === 'message').flatMap((o) => o.content) ?? [];
    if (parts.some((p) => p.type === 'refusal')) throw new Error('AI 拒絕回答這則內容');
    return parts.filter((p) => p.type === 'output_text').map((p) => p.text).join('');
  },

  async anthropic({ key, model, system, turns, images, schema }) {
    const messages = turns.map((t) => ({ role: t.role, content: t.text }));
    if (images.length) messages.at(-1).content = [...images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mime, data: i.data } })), { type: 'text', text: turns.at(-1).text }];
    const headers = { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' };
    const body = { model, max_tokens: 16000, system, messages, output_config: { effort: 'low', format: { type: 'json_schema', schema } } };
    // 被安全機制擋下時讓官方自動換模型重試（Haiku 沒有這個功能）
    if (/^claude-(opus|sonnet)-5-6$/.test(model)) {
      headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
      body.fallbacks = 'default';
    }
    const data = await post('https://api.anthropic.com/v1/messages', headers, body);
    if (data.stop_reason !== 'end_turn') throw new Error('AI 沒有完整回答，請再試一次');
    return data.content.filter((c) => c.type === 'text').map((c) => c.text).join('');
  },
};

async function call(provider, request) {
  const raw = await CALLS[provider](request);
  try { return JSON.parse(raw); } catch { throw new Error('AI 回覆格式不對，請再試一次'); }
}

export function readInBody({ provider, key, model, images }) {
  return call(provider, { key, model, system: INBODY_SYSTEM, turns: [{ role: 'user', text: '請抄下這張報告的數字。' }], images, schema: INBODY_SCHEMA });
}

export async function askAI({ provider, key, model, history, context, text, images }) {
  // 今天的資料放在這一則訊息裡，AI 才知道還剩多少
  const turns = [...history, { role: 'user', text: `（app 資料：${context}）\n${text}` }];
  const out = await call(provider, { key, model, system: SYSTEM, turns, images, schema: SCHEMA });
  if (typeof out?.reply !== 'string') throw new Error('AI 回覆格式不對，請再試一次');
  return { reply: out.reply, newTargets: Array.isArray(out.newTargets) ? out.newTargets : [], foods: Array.isArray(out.foods) ? out.foods : [], exercises: Array.isArray(out.exercises) ? out.exercises : [] };
}

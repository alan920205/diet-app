// 套用 AI 依使用者要求做的修改。AI 的輸出一律當成不可信的資料：只接受列出的類型和合理範圍。
// 刻意沒有任何可以碰 API 金鑰的類型。

const RANGES = { height: [100, 250], weight: [25, 300], age: [18, 100], fatPct: [3, 70], smm: [5, 80], bmr: [600, 4000], targetWeight: [25, 300], weeks: [1, 104] };
const CHOICES = {
  sex: { m: '男', f: '女' },
  goal: { lean: '增肌', fast: '增肌・積極', maintain: '維持' },
  proteinPerKg: { '1.4': '1.4', '1.6': '1.6', '1.8': '1.8', '2.0': '2.0' },
};
const NAMES = { height: '身高', weight: '體重', age: '年齡', sex: '性別', fatPct: '體脂率', smm: '骨骼肌重', bmr: '基礎代謝', goal: '目標', proteinPerKg: '每公斤蛋白質', targetWeight: '目標體重', weeks: '達成週數' };

export const validDate = (s, today) => (/^\d{4}-\d{2}-\d{2}$/.test(s ?? '') && s <= today && !Number.isNaN(Date.parse(s)) ? s : null);
const number = (v, min, max) => {
  const n = Number(String(v ?? '').trim() || NaN);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

// 重訓明細的簡寫：「臥推:40x12,45x10;引體向上:x10」，重量空白代表自體重
export const liftsText = (lifts) => (lifts ?? []).map((x) => `${x.name}:${x.series
  ? x.series.map((r) => `${r.weight ?? ''}x${r.reps}`).join(',')
  : Array(Math.min(Number(x.sets) || 0, 50)).fill(`${x.weight ?? ''}x${x.reps}`).join(',')}`).join(';');

export function parseLifts(text) {
  const lifts = [];
  for (const part of String(text ?? '').split(/[;；]/).filter((p) => p.trim())) {
    const m = part.match(/^([^:：]+)[:：](.+)$/);
    if (!m) return null;
    const series = m[2].split(/[,，]/).map((s) => {
      const r = s.trim().match(/^(\d+(?:\.\d+)?)?\s*[x×*]\s*(\d+)$/i);
      return r && +r[2] > 0 ? { weight: r[1] === undefined ? null : +r[1], reps: +r[2] } : null;
    });
    if (series.some((s) => !s)) return null;
    lifts.push({ name: m[1].trim(), series });
  }
  return lifts.length ? lifts : null;
}

// 回傳 done（含復原函式）、skipped（看不懂或超出範圍）、deletes（要先問使用者）、burns（要重估熱量的訓練）
export function applyActions(state, actions, { date, today, newId }) {
  const done = [], skipped = [], deletes = [], burns = [];
  const day = (key) => (state.days[key] ??= { foods: [], exercises: [] });
  const find = (kind, id) => {
    for (const [key, d] of Object.entries(state.days)) {
      const item = id && d[kind]?.find((x) => x.id === id);
      if (item) return { key, item };
    }
    return null;
  };
  // 改一個屬性，並記住原值
  const put = (obj, key, value) => {
    const had = Object.hasOwn(obj, key), old = obj[key];
    if (value === undefined) delete obj[key]; else obj[key] = value;
    return () => { if (had) obj[key] = old; else delete obj[key]; };
  };
  const log = (text, ...undos) => done.push({ text, undo: () => undos.reverse().forEach((u) => u()) });

  for (const a of actions ?? []) {
    const type = String(a?.type ?? ''), field = String(a?.field ?? '').trim(), value = String(a?.value ?? '').trim();
    const when = a?.date ? validDate(a.date, today) : date;
    const fail = (why) => skipped.push(why);
    if (!when) { fail(`日期「${a.date}」不能用（不能是未來的日子）`); continue; }

    if (type === 'weight' || (type === 'profile' && field === 'weight')) {
      const n = number(value, ...RANGES.weight);
      if (n === null) { fail(`體重「${value}」超出 25–300 kg`); continue; }
      state.weighIns ??= {};
      const kg = Math.round(n * 10) / 10;
      const undos = [put(state.weighIns, when, kg)];
      // 跟「記錄體重」按鈕一樣：最新那天的體重才更新身體資料
      if (when >= Object.keys(state.weighIns).sort().at(-1)) undos.push(put(state.profile, 'weight', String(kg)));
      log(`${when} 體重 ${kg} kg`, ...undos);
    } else if (type === 'profile') {
      let v = null, label = '';
      if (RANGES[field]) { v = number(value, ...RANGES[field]); label = v; if (v !== null) v = String(v); }
      else if (CHOICES[field]) {
        const key = field === 'proteinPerKg' && Number(value) ? Number(value).toFixed(1) : value;
        if (Object.hasOwn(CHOICES[field], key)) { v = key; label = CHOICES[field][key]; }
      }
      if (v === null) { fail(`${NAMES[field] ?? field}「${value}」沒辦法填`); continue; }
      // 身體資料改了，舊的 AI 計畫就不適用（跟手動儲存一樣）
      const undos = [put(state.profile, field, v)];
      const hadPlan = !!state.aiPlan;
      if (hadPlan) undos.push(put(state, 'aiPlan', undefined));
      log(`${NAMES[field]} → ${label}${hadPlan ? '（原本套用的 AI 計畫已停用）' : ''}`, ...undos);
    } else if (type === 'water') {
      const n = number(value, -10000, 10000);
      if (n === null || (field !== 'add' && n < 0)) { fail(`喝水量「${value}」看不懂`); continue; }
      const d = day(when);
      const ml = Math.max(0, Math.round(field === 'add' ? (Number(d.waterMl) || 0) + n : n));
      log(`${when} 喝水 → ${ml} ml`, put(d, 'waterMl', ml));
    } else if (type === 'delete') {
      const hit = find('foods', a.id) ?? find('exercises', a.id);
      if (!hit) { fail('找不到要刪的那筆紀錄'); continue; }
      deletes.push({ date: hit.key, kind: find('foods', a.id) ? 'foods' : 'exercises', item: hit.item });
    } else if (type === 'exercise') {
      const hit = find('exercises', a.id);
      if (!hit) { fail('找不到要改的運動'); continue; }
      const { item, key } = hit;
      if (field === 'name' && value) log(`${key} 運動改名為「${value}」`, put(item, 'name', value));
      else if (field === 'minutes' && number(value, 1, 600) !== null) {
        const minutes = Math.round(Number(value));
        const kcal = item.minutes > 0 ? Math.round((Number(item.kcal) || 0) * minutes / item.minutes) : Number(item.kcal) || 0;
        log(`${key}「${item.name}」→ ${minutes} 分鐘・約 ${kcal} kcal`, put(item, 'minutes', minutes), put(item, 'kcal', kcal), put(item, 'timeEstimated', false));
      } else if (field === 'kcal' && number(value, 0, 5000) !== null) {
        const kcal = Math.round(Number(value));
        log(`${key}「${item.name}」→ 消耗 ${kcal} kcal`, put(item, 'kcal', kcal), put(item, 'aiBurn', ''));
      } else fail(`運動的「${value}」沒辦法填`);
    } else if (type === 'lifts') {
      const lifts = parseLifts(value);
      if (!lifts) { fail('重訓的重量、次數看不懂'); continue; }
      const hit = find('exercises', a.id);
      if (a.id && !hit) { fail('找不到要改的訓練'); continue; }
      const text = lifts.map((x) => `${x.name} ${x.series.map((r) => `${r.weight ?? '自體重'}×${r.reps}`).join('、')}`).join('；');
      if (hit) {
        const { item, key } = hit;
        log(`${key}「${item.name}」訓練改為：${text}`, put(item, 'lifts', lifts), put(item, 'kcal', 0), put(item, 'aiBurn', 'waiting'), put(item, 'burnNote', ''));
        burns.push({ item, date: key });
      } else {
        const item = { id: newId(), createdAt: Date.now(), name: field || '重量訓練', lifts, minutes: 0, kcal: 0, aiBurn: 'waiting', timeEstimated: true, burnNote: '' };
        const list = day(when).exercises;
        list.push(item);
        log(`${when} 新增訓練「${item.name}」：${text}`, () => { const i = list.indexOf(item); if (i >= 0) list.splice(i, 1); });
        burns.push({ item, date: when });
      }
    } else if (type === 'favorite_add' || type === 'favorite_new') {
      let food;
      if (type === 'favorite_add') food = find('foods', a.id)?.item;
      else {
        const nums = value.split(/[,，]/).map((x) => number(x, 0, 5000));
        if (field && nums.length === 4 && !nums.includes(null)) food = { name: field, kcal: nums[0], protein: nums[1], carb: nums[2], fat: nums[3] };
      }
      if (!food) { fail('常用食物的資料不完整'); continue; }
      if (state.favoriteFoods.some((x) => x.name === food.name)) { fail(`「${food.name}」已在常用食物`); continue; }
      const entry = { id: newId(), ...(food.id && { sourceId: food.id }), meal: food.meal ?? '', name: food.name, kcal: food.kcal, protein: food.protein, carb: food.carb, fat: food.fat };
      log(`常用食物加入「${food.name}」`, put(state, 'favoriteFoods', [...state.favoriteFoods, entry]));
    } else if (type === 'favorite_remove' || type === 'preset_delete') {
      const list = type === 'favorite_remove' ? 'favoriteFoods' : 'workoutPresets';
      const item = state[list].find((x) => x.id === a.id);
      if (!item) { fail('找不到要移除的項目'); continue; }
      log(`移除${type === 'favorite_remove' ? '常用食物' : '常態課表'}「${item.name}」`, put(state, list, state[list].filter((x) => x !== item)));
    } else if (type === 'preset_save') {
      const moves = value.split(/[,，、;；]/).map((s) => s.trim()).filter(Boolean);
      if (!field || !moves.length) { fail('課表要有名稱和動作'); continue; }
      const preset = { strength: true, id: newId(), name: field, items: moves.map((name) => ({ name, minutes: 0, met: 0, kcal: 0 })) };
      const old = state.workoutPresets.find((x) => x.name === field);
      log(`${old ? '更新' : '建立'}常態課表「${field}」：${moves.join('、')}`, put(state, 'workoutPresets', [...state.workoutPresets.filter((x) => x !== old), preset]));
    } else fail('有一項修改我不支援');
  }
  return { done, skipped, deletes, burns };
}

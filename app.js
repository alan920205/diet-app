import { targets, totals, remaining, exerciseKcal, dateKey, SOURCES } from './calc.js?v=lift1230';
import { PROVIDERS, trainingEstimate, askAI, readInBody, onUsage } from './ai.js?v=edit31a';
import { applyActions, validDate, liftsText } from './edit.js?v=edit31a';
import { renderDiary, savePhotos, dropPhotos, wipePhotos } from './diary.js';

const $ = (s) => document.querySelector(s);
const STORE = 'dietapp.v1';
const state = Object.assign({ profile: {}, days: {}, ai: { provider: 'gemini', models: {}, keys: {} } },
  JSON.parse(localStorage.getItem(STORE) || '{}'));
state.chat ??= []; // 畫面上的對話（只有文字，存在手機）
state.history ??= []; // 給 AI 接續上下文的最近幾則
state.workoutPresets ??= [];
state.favoriteFoods ??= [];
const history = state.history;
// 深淺模式：auto 跟隨手機；light／dark 固定
function applyTheme() {
  const theme = state.theme === 'light' || state.theme === 'dark' ? state.theme : 'auto';
  if (theme === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  document.querySelector('#themePicker').replaceChildren(...[['light', '☀️ 淺色'], ['dark', '🌙 深色'], ['auto', '📱 跟隨手機']].map(([value, text]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.className = value === theme ? 'on' : 'ghost';
    b.setAttribute('aria-pressed', value === theme);
    b.onclick = () => { state.theme = value; save(); applyTheme(); };
    return b;
  }));
}
applyTheme();

// 下方按鈕圖片：使用者自己選的圖，只存在本機
const NAV_SLOTS = [['home', '今日'], ['gym', '健身'], ['diary', '日記'], ['trends', '趨勢'], ['chat', '相機']];
const ICON_SLOTS = [...NAV_SLOTS, ['title', '左上角標題'], ['gear', '設定'], ['protein', '蛋白質'], ['carb', '碳水'], ['fat', '脂肪'], ['water', '喝水'], ['exercise', '今日運動'], ['streak', '連續記錄'], ['meal-早餐', '早餐'], ['meal-午餐', '午餐'], ['meal-晚餐', '晚餐'], ['meal-點心', '點心']];

// 有自訂圖片就用圖片，沒有就用原本的表情符號
function iconNode(key, emoji) {
  const src = state.icons?.[key];
  if (!src) return document.createTextNode(emoji);
  const img = document.createElement('img');
  img.src = src;
  img.alt = '';
  img.className = 'pic';
  return img;
}

// 縮小、去掉和邊緣相連的白底、裁掉空白
async function toIcon(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 320 / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, w, h);
  const image = ctx.getImageData(0, 0, w, h);
  const px = image.data;
  const seen = new Uint8Array(w * h);
  const stack = [];
  const visit = (x, y) => {
    const i = y * w + x;
    if (x < 0 || y < 0 || x >= w || y >= h || seen[i]) return;
    seen[i] = 1;
    if (px[i * 4 + 3] < 10 || Math.min(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]) >= 248) {
      px[i * 4 + 3] = 0;
      stack.push(i);
    }
  };
  for (let x = 0; x < w; x++) { visit(x, 0); visit(x, h - 1); }
  for (let y = 0; y < h; y++) { visit(0, y); visit(w - 1, y); }
  while (stack.length) {
    const i = stack.pop();
    const x = i % w;
    const y = (i - x) / w;
    visit(x + 1, y); visit(x - 1, y); visit(x, y + 1); visit(x, y - 1);
  }
  ctx.putImageData(image, 0, 0);
  let left = w, top = h, right = -1, bottom = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (px[(y * w + x) * 4 + 3] > 10) {
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
  }
  if (right < 0) throw new Error('empty');
  const size = Math.max(right - left, bottom - top) + 1;
  const out = document.createElement('canvas');
  out.width = out.height = 160;
  const fit = 160 / size;
  const dw = (right - left + 1) * fit;
  const dh = (bottom - top + 1) * fit;
  out.getContext('2d').drawImage(canvas, left, top, right - left + 1, bottom - top + 1, (160 - dw) / 2, (160 - dh) / 2, dw, dh);
  return out.toDataURL('image/png');
}

function applyIcons() {
  for (const [tab] of NAV_SLOTS) {
    const nav = document.querySelector(`nav [data-tab="${tab}"]`);
    const span = nav.querySelector('span');
    span.dataset.emoji ||= span.textContent;
    nav.classList.toggle('custom', !!state.icons?.[tab]);
    span.replaceChildren(iconNode(tab, span.dataset.emoji));
  }
  const h1 = document.querySelector('header h1');
  const appName = state.appName ?? '飲控小幫手';
  h1.replaceChildren(iconNode('title', '🍔'), ` ${appName}`);
  document.title = appName || '飲控小幫手';
  document.querySelector('#appName').value = appName;
  document.querySelector('#gear').replaceChildren(iconNode('gear', '⚙️'));
  const defaults = { home: '🏠', gym: '🏋️', diary: '📖', trends: '📈', chat: '📷', title: '🍔', gear: '⚙️', protein: '🥩', carb: '🍚', fat: '🥑', water: '💧', exercise: '🏋️', streak: '🔥' };
  const rows = ICON_SLOTS.map(([key, name]) => {
    const row = document.createElement('div');
    row.className = 'icon-row';
    const preview = document.createElement('i');
    preview.append(iconNode(key, defaults[key] ?? MEAL_ICONS[name]));
    const label = document.createElement('label');
    label.className = 'btn ghost';
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.hidden = true;
    input.dataset.icon = key;
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      try {
        state.icons = { ...state.icons, [key]: await toIcon(file) };
        save(); applyIcons(); renderHome(); toast(`${name}圖片換好了`);
      } catch { toast('這張圖片讀不出來，換一張試試'); }
    };
    label.append('換圖片', input);
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'ghost';
    reset.textContent = '還原';
    reset.onclick = () => { delete state.icons?.[key]; save(); applyIcons(); renderHome(); };
    const title = document.createElement('span');
    title.textContent = name;
    row.append(preview, title, label, reset);
    return row;
  });
  document.querySelector('#iconPicker').replaceChildren(...rows);
}
// 主題顏色：[代號, 名稱, 淺色用, 深色用]
const ACCENTS = [['green', '綠', '#1f7a4d', '#4cc287'], ['blue', '藍', '#1d63c4', '#5a9bf0'], ['purple', '紫', '#6d45c4', '#a688ee'], ['pink', '粉', '#c22f6c', '#ee739f'], ['orange', '橘', '#b4540a', '#ee9142']];
function applyAccent() {
  const picked = ACCENTS.find(([id]) => id === state.accent) ?? ACCENTS[0];
  const [id, , light] = picked;
  const custom = state.accent === 'custom';
  const { h, l } = state.custom ?? { h: 150, l: 30 };
  const mixed = `hsl(${h}, 60%, ${l}%)`;
  document.documentElement.dataset.accent = custom ? 'custom' : id;
  if (custom) document.documentElement.style.setProperty('--accent', mixed);
  else document.documentElement.style.removeProperty('--accent');
  const hue = document.querySelector('#hue');
  const lightness = document.querySelector('#light');
  hue.value = h;
  lightness.value = l;
  lightness.style.background = `linear-gradient(90deg, hsl(${h}, 60%, 20%), hsl(${h}, 60%, 65%))`;
  hue.oninput = lightness.oninput = () => {
    state.accent = 'custom';
    state.custom = { h: Number(hue.value), l: Number(lightness.value) };
    save(); applyAccent();
  };
  document.querySelector('meta[name="theme-color"]').content = custom ? mixed : light;
  document.querySelector('#accentPicker').replaceChildren(...ACCENTS.map(([value, name, color]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = !custom && value === id ? 'swatch on' : 'swatch';
    b.setAttribute('aria-pressed', !custom && value === id);
    const dot = document.createElement('i');
    dot.style.background = color;
    b.append(dot, name);
    b.onclick = () => { state.accent = value; save(); applyAccent(); };
    return b;
  }));
}
applyAccent();

const estimating=new WeakSet();

function save() {
  try { localStorage.setItem(STORE, JSON.stringify(state)); }
  catch { toast('手機儲存空間不足，這次沒有存到'); }
}
let viewDay = null; // null 代表今天
const current = () => viewDay ?? dateKey();
const day = (key = current()) => (state.days[key] ??= { foods: [], exercises: [] });
const recordId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
function ensureFoodId(food) { return food.id ??= recordId(); }
for (const d of Object.values(state.days)) for (const item of [...(d.foods ?? []), ...(d.exercises ?? [])]) ensureFoodId(item);
state.weighIns ??= {};
const toDate = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
const short = (key) => `${toDate(key).getMonth() + 1}/${toDate(key).getDate()}`;
const dayName = (key) => (key === dateKey() ? '今天' : short(key));

// 沒額度要跳出視窗，其他錯誤照原本方式顯示
// 只用 Gemini：舊版選過別家的人也切回來
Object.assign(state.ai, { provider: 'gemini', models: {} });
function warnQuota(e) { if (e.quota) alert(e.message); }
function el(tag, text, cls) {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text; // 一律用 textContent，AI 回覆不會被當成網頁執行
  if (cls) n.className = cls;
  return n;
}
let toastTimer;
function toast(text) {
  const t = $('#toast');
  t.style.pointerEvents='none';
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 4000);
}

// 有套用 AI 計畫就用 AI 的目標，沒有才用公式
const goals = () => state.aiPlan?.targets ?? targets(state.profile);

// AI 給的數字超出合理範圍就不採用
function validTargets(t) {
  const ok = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
  if (!t || !ok(t.kcal, 1200, 5000) || !ok(t.protein, 30, 400) || !ok(t.carb, 0, 900) || !ok(t.fat, 20, 250)) return null;
  return { kcal: Math.round(t.kcal), protein: Math.round(t.protein), carb: Math.round(t.carb), fat: Math.round(t.fat) };
}

function offerPlan(result) {
  if (!result.newTargets.length) return;
  const t = validTargets(result.newTargets[0]);
  if (!t) return keep(bubble('AI 給的每日目標超出安全範圍，沒有採用。'));
  const card = el('div', undefined, 'card');
  const ok = el('button', '改用這組目標');
  ok.type = 'button';
  ok.onclick = () => {
    state.aiPlan = { date: dateKey(), targets: t, text: result.reply };
    save(); card.remove(); renderHome(); toast('已套用 AI 計畫');
  };
  card.append(el('h2', 'AI 建議的每日目標'), el('p', `${t.kcal} kcal・蛋白質 ${t.protein} g・碳水 ${t.carb} g・脂肪 ${t.fat} g`), ok);
  $('#log').append(card);
  toBottom();
}

// ---------- 今日 ----------
function renderWeek() {
  const sel = toDate(current());
  const monday = new Date(sel);
  monday.setDate(sel.getDate() - ((sel.getDay() + 6) % 7));
  $('#month').textContent = `${sel.getFullYear()} 年 ${sel.getMonth() + 1} 月 📅`;
  $('#datePick').value = current();
  $('#days').replaceChildren(...[...'一二三四五六日'].map((name, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    const key = dateKey(d);
    const b = el('button', undefined, [key === current() && 'on', key === dateKey() && 'today', state.days[key]?.foods.length && 'has'].filter(Boolean).join(' '));
    b.type = 'button';
    b.setAttribute('aria-label', key);
    b.setAttribute('aria-pressed', key === current());
    b.append(el('small', name), el('span', d.getDate()));
    b.onclick = () => pickDay(key);
    return b;
  }));
}
function pickDay(key) {
  viewDay = !key || key === dateKey() ? null : key;
  renderHome();
}

function bar(value, goal, cls = '') {
  const b = el('div', undefined, `bar ${cls}`);
  const fill = el('i');
  fill.style.width = `${Math.min(100, goal > 0 ? (value / goal) * 100 : 0)}%`;
  b.append(fill);
  return b;
}
// 連續有記飲食的天數；今天還沒記就從昨天算起
function streak() {
  const d = new Date();
  if (!state.days[dateKey(d)]?.foods.length) d.setDate(d.getDate() - 1);
  let n = 0;
  while (state.days[dateKey(d)]?.foods.length) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
function renderHome() {
  const key = current();
  const [yy, mm, dd] = key.split('-').map(Number);
  $('#today').textContent = `${yy === new Date().getFullYear() ? '' : ```年```}${mm}月${dd}日 週${'日一二三四五六'[new Date(yy, mm - 1, dd).getDay()]}`;
  $('#entriesTitle').textContent = `${dayName(key)}的紀錄`;
  $('#dayNote').hidden = !viewDay;
  $('#dayNote').textContent = viewDay ? `現在記錄的日期是 ${short(key)}，不是今天。` : '';
  renderWeek();
  const box = $('#summary');
  box.replaceChildren();
  const t = goals();
  const d = state.days[key];
  const sum = totals(d);
  const r = t && remaining(t, d);
  const over = !!r && r.kcal < 0;
  const hero = el('div', undefined, 'hero');
  const ring = el('div', undefined, over ? 'ring over-ring' : 'ring');
  const budget = t ? t.kcal + sum.burned : 0;
  ring.style.setProperty('--pct', `${budget > 0 ? Math.min(100, (sum.kcal / budget) * 100) : 0}%`);
  const inner = el('div');
  inner.append(el('small', over ? '超過' : '還能吃'), el('b', r ? Math.abs(r.kcal) : '?'), el('small', 'kcal'));
  ring.append(inner);
  const macros = el('div', undefined, 'macros');
  for (const [k, name, icon] of [['protein', '蛋白質', '🥩'], ['carb', '碳水', '🍚'], ['fat', '脂肪', '🥑']]) {
    const label = el('span');
    label.append(iconNode(k, icon), ` ${name}`);
    const goal = t ? t[k] + (k === 'carb' ? Math.round(sum.burned / 4) : 0) : 0;
    const m = el('div', undefined, k);
    const line = el('p');
    line.append(label, el('span', `${Math.round(sum[k])}/${t ? goal : '?'}g`, r && r[k] < 0 ? 'over' : ''));
    m.append(line, bar(sum[k], goal));
    macros.append(m);
  }
  hero.append(ring, macros);
  const foot = el('div', undefined, 'hero-foot');
  const fact = (label, value) => { const s = el('span', `${label} `); s.append(el('b', value)); return s; };
  foot.append(fact('吃了', Math.round(sum.kcal)), fact('運動', `+${Math.round(sum.burned)}`), fact('連續記錄', `${streak()} 天`));
  foot.lastChild.prepend(iconNode('streak', '🔥'), ' ');
  box.append(hero, foot);
  if (!t) box.append(el('p', '先到「我的」上傳 InBody，或填身高、體重、年齡、性別，就會算出每天該吃多少。', 'muted'));
  renderEntries(d);
  renderWater(d);
  renderExerciseToday(d);
  renderFavoriteFoods();
  renderTrendPage();
}

let favMeal = null;          // 常用食物要記到哪一餐
const favPicked = new Set(); // 勾選中的常用食物，按「加入」才記錄
function renderFavoriteFoods() {
  const box = $('#favoriteFoods');
  box.replaceChildren(el('summary', `常用食物（${state.favoriteFoods.length}）`));
  if (!state.favoriteFoods.length) return box.append(el('p', '目前沒有常用食物；點一下餐點，再按「常吃＋」即可加入。', 'muted'));
  const [label, select] = mealSelect(favMeal);
  const list = el('div', undefined, 'favorite-list');
  const submit = el('button', '', 'fav-submit');
  submit.type = 'button';
  const picked = () => state.favoriteFoods.filter((f) => favPicked.has(f.id));
  const update = () => {
    const n = picked().length;
    submit.textContent = n ? `加入到${select.value}（${n} 項）` : '先勾選食物';
    submit.disabled = !n;
  };
  select.onchange = () => { favMeal = select.value; update(); };
  for (const food of state.favoriteFoods) {
    const row = el('div', undefined, 'favorite-item');
    const pick = el('label', undefined, 'fav-pick');
    const check = el('input');
    check.type = 'checkbox';
    check.checked = favPicked.has(food.id);
    check.onchange = () => { if (check.checked) favPicked.add(food.id); else favPicked.delete(food.id); update(); };
    pick.append(check, el('span', `${food.name}・${Math.round(Number(food.kcal) || 0)} kcal・蛋白質 ${Math.round(Number(food.protein) || 0)} g`));
    const remove = el('button', '移除', 'ghost'); remove.type = 'button';
    remove.onclick = () => { state.favoriteFoods = state.favoriteFoods.filter(x => x.id !== food.id); favPicked.delete(food.id); save(); renderFavoriteFoods(); };
    row.append(pick, remove); list.append(row);
  }
  submit.onclick = () => {
    const foods = picked();
    const meal = select.value;
    for (const f of foods) day().foods.push({ id: recordId(), meal, name: f.name, kcal: Number(f.kcal) || 0, protein: Number(f.protein) || 0, carb: Number(f.carb) || 0, fat: Number(f.fat) || 0 });
    favPicked.clear(); favMeal = null;
    save(); renderHome(); renderDiaryPage(); toast(`已加入${meal} ${foods.length} 項`);
  };
  update();
  box.append(label, list, submit);
}
function saveFavoriteFood(food) {
  ensureFoodId(food);
  if (state.favoriteFoods.some(x => x.sourceId === food.id)) return toast('這項已在常吃清單');
  state.favoriteFoods.push({ id: recordId(), sourceId: food.id, meal: food.meal, name: food.name, kcal: Number(food.kcal) || 0, protein: Number(food.protein) || 0, carb: Number(food.carb) || 0, fat: Number(food.fat) || 0 });
  save(); renderHome(); toast(`「${food.name}」已加入常吃清單`);
}

function renderWater(d) {
  const box = $('#water');
  const amount = Number(d?.waterMl) || 0;
  const waterTitle = el('summary');
  waterTitle.append(iconNode('water', '💧'), ' 喝水');
  box.replaceChildren(waterTitle, el('p', `${amount.toLocaleString()} ml`, 'mini-total'));
  const actions = el('div', undefined, 'water-actions');
  const input = el('input');
  const clamp = (v) => Math.max(1, Math.min(10000, Math.round(Number(v) || Number(state.waterStepMl) || 250)));
  input.type = 'number'; input.inputMode = 'numeric'; input.min = '1'; input.max = '10000';
  input.setAttribute('aria-label', '每次調整量（ml）');
  input.value = clamp(state.waterStepMl);
  input.onchange = () => { state.waterStepMl = clamp(input.value); input.value = state.waterStepMl; save(); };
  const button = (text, label, direction) => {
    const b = el('button', text, 'ghost');
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.onclick = () => {
      const target = day();
      state.waterStepMl = clamp(input.value);
      target.waterMl = Math.max(0, (Number(target.waterMl) || 0) + direction * state.waterStepMl);
      save(); renderHome();
    };
    return b;
  };
  actions.append(button('－', '扣除', -1), input, button('＋', '加水', 1));
  box.append(actions, el('p', '中間是每次的 ml', 'muted'));
}
function renderExerciseToday(d) {
  const items = d?.exercises ?? [];
  const total = items.reduce((sum, item) => sum + (Number(item.kcal) || 0), 0);
  const list = el('ul', undefined, 'today-exercises');
  for (const item of items) {
    const li = el('li');
    li.append(el('span', item.name), el('small', item.aiBurn === 'waiting' ? '待估算' : `${Number(item.minutes) || 0} 分・${Math.round(Number(item.kcal) || 0)} kcal`, 'muted'));
    list.append(li);
  }
  const exerciseTitle = el('summary');
  exerciseTitle.append(iconNode('exercise', '🏋️'), ` ${dayName(current())}運動`);
  $('#exerciseToday').replaceChildren(exerciseTitle, el('p', `${Math.round(total)} kcal`, 'mini-total'), items.length ? list : el('p', '還沒運動', 'muted'));
}
let exerciseMonth = null;      // 趨勢頁目前看哪個月（YYYY-MM）
let exerciseMonthFor = null;   // 上方日期一換，就跳回那天的月份
function renderExerciseMonth() {
  if (exerciseMonthFor !== current()) { exerciseMonthFor = current(); exerciseMonth = current().slice(0, 7); }
  const dates = Object.keys(state.days).filter((k) => state.days[k]?.exercises?.length).sort().reverse();
  const months = [...new Set([...dates.map((k) => k.slice(0, 7)), current().slice(0, 7), exerciseMonth])].sort();
  const year = current().slice(0, 4);
  const tabs = el('div', undefined, 'month-tabs');
  for (const month of months) {
    const [y, m] = month.split('-');
    const tab = el('button', `${y === year ? '' : `${y}年`}${Number(m)}月`, month === exerciseMonth ? 'on' : 'ghost');
    tab.type = 'button';
    tab.setAttribute('aria-pressed', month === exerciseMonth);
    tab.onclick = () => { exerciseMonth = month; renderExerciseMonth(); };
    tabs.append(tab);
  }
  const weeks = new Map(); // 週一日期 → 這個月裡有運動的日子（新的在前）
  for (const key of dates.filter((k) => k.startsWith(exerciseMonth))) {
    const monday = toDate(key); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const start = dateKey(monday);
    if (!weeks.has(start)) weeks.set(start, []);
    weeks.get(start).unshift(key);
  }
  const box = $('#exerciseWeek');
  box.replaceChildren(tabs);
  let first = true;
  for (const [start, keys] of weeks) {
    const end = toDate(start); end.setDate(end.getDate() + 6);
    const block = el('details', undefined, 'week-block');
    block.open = first; first = false;
    block.append(el('summary', `${short(start)}–${short(dateKey(end))}`));
    for (const key of keys) {
      const list = el('ul');
      for (const x of state.days[key].exercises) {
        const li = el('li');
        li.append(el('b', x.name), el('span', x.aiBurn === 'waiting' ? '待估算' : `${Number(x.minutes) || 0} 分・約 ${Math.round(Number(x.kcal) || 0)} kcal`, 'muted'));
        const moves = (x.lifts ?? []).map((m) => `${m.name} ${Array.isArray(m.series) ? m.series.length : Number(m.sets) || 0} 組`).join('、');
        if (moves) li.append(el('span', moves, 'muted'));
        list.append(li);
      }
      block.append(el('h3', `${short(key)}（${'日一二三四五六'[toDate(key).getDay()]}）`), list);
    }
    box.append(block);
  }
  box.append(el('p', weeks.size ? '消耗熱量是估算值。' : '這個月還沒有運動紀錄。', 'muted'));
}
function renderTrendPage() {
  renderTrend(goals());
  const weight = state.weighIns[current()];
  $('#weightInput').value = weight ?? '';
  const keys = [...Array(14)].map((_, i) => {
    const d = toDate(current());
    d.setDate(d.getDate() - (13 - i));
    const key = dateKey(d);
    return { key, value: Number(state.weighIns[key]) || null };
  });
  const recorded = keys.filter(x => x.value !== null);
  const trend = $('#weightTrend');
  trend.replaceChildren();
  if (!recorded.length) {
    trend.append(el('p', '記錄幾天後，這裡會顯示近 14 天體重變化。', 'muted'));
  } else {
    const values = recorded.map(x => x.value);
    const lastWeight = recorded[recorded.length - 1].value;
    const min = Math.min(...values) - 0.5, max = Math.max(...values) + 0.5;
    const y = (v) => 118 - ((v - min) / Math.max(1, max - min)) * 90;
    const points = recorded.map(x => `${12 + keys.findIndex(k => k.key === x.key) * 25},${y(x.value)}`).join(' ');
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 350 145');
    const line = document.createElementNS(ns, 'polyline');
    line.setAttribute('points', points); line.setAttribute('fill', 'none'); line.setAttribute('stroke', 'var(--accent)'); line.setAttribute('stroke-width', '3'); line.setAttribute('stroke-linecap', 'round'); line.setAttribute('stroke-linejoin', 'round');
    svg.append(line);
    recorded.forEach(x => {
      const cx = 12 + keys.findIndex(k => k.key === x.key) * 25;
      const dot = document.createElementNS(ns, 'circle');
      dot.setAttribute('cx', cx); dot.setAttribute('cy', y(x.value)); dot.setAttribute('r', '4'); dot.setAttribute('fill', 'var(--accent)'); svg.append(dot);
      const label = document.createElementNS(ns, 'text'); label.setAttribute('x', cx); label.setAttribute('y', '139'); label.setAttribute('text-anchor', 'middle'); label.textContent = short(x.key); svg.append(label);
    });
    trend.append(svg, el('p', `近 14 天：${recorded[0].value.toFixed(1)} → ${lastWeight.toFixed(1)} kg（${(lastWeight - recorded[0].value >= 0 ? '+' : '')}${(lastWeight - recorded[0].value).toFixed(1)} kg）`, 'muted'));
  }
  renderExerciseMonth();
  renderExerciseRecords($('#exerciseRecords'));
  renderWorkoutPresets();
}

function renderExerciseRecords(box) {
  $('#gymDate').textContent=short(current())+' 運動紀錄';

  box.replaceChildren();
  const items = state.days[current()]?.exercises ?? [];
  const list = el('ul');
  items.forEach((item) => {
    const row = el('li');
    row.append(el('span', `🏃 ${item.name}・${item.minutes} 分・約 ${item.kcal} kcal`));
    if(item.lifts) {
      row.firstChild.textContent='🏋️ '+item.name+(item.minutes?'・'+item.minutes+' 分':'')+(item.kcal?'・約 '+item.kcal+' kcal':'・未計熱量');
      const detail=el('details');
      detail.append(el('summary',item.lifts.length+' 個動作・查看各組'));
      for(const x of item.lifts){
        detail.append(el('strong',x.name));
        if(!x.series) detail.append(el('p',x.sets+' 組 × '+x.reps+' 次・'+loadLabel(x)));
        else x.series.forEach((r,i)=>{
          const line=el('div',undefined,'read-set');
          line.append(el('span','第 '+(i+1)+' 組'),el('b',loadLabel(r)),el('span',r.reps+' 次'));
          detail.append(line);
        });
      }
      const edit=el('button','編輯','ghost');
      edit.onclick=()=>openTraining({name:item.name,items:item.lifts,strength:true},item);
      edit.disabled=estimating.has(item);
      row.append(detail);
      if(estimating.has(item)) row.append(el('p','AI 估算中…','muted'));
      else if(item.aiBurn==='done')row.append(el('p','AI 估算消耗'+(item.timeEstimated?'・時間也是估計值':''),'muted'));
      else if(item.aiBurn==='waiting'){
        const retry=el('button','重新估算','ghost');
        retry.onclick=()=>estimateBurn(item,current());
        row.append(el('p',item.burnNote||'尚未估算消耗','muted'),retry);
      }
      row.append(edit);
    }
    const del = el('button', '刪除', 'ghost'); del.type = 'button';
    del.onclick = () => {
      if (!confirm(`刪除「${item.name}」運動紀錄？`)) return;
      const exercises = state.days[current()]?.exercises ?? [];
      const index = exercises.indexOf(item);
      if (index >= 0) exercises.splice(index, 1);
      save(); renderHome();
    };
    row.append(del); list.append(row);
  });
  if(!items.length) return box.append(el('p','這天還沒有運動紀錄。','muted'));
  box.append(list);
}

function renderWorkoutPresets() {
  const box = $('#workoutPresets');
  box.replaceChildren();
  const form = el('form', undefined, 'routine-form');
  const name = el('input'); name.required = true; name.placeholder = '例如：上半身 A';
  const move = el('input'); move.placeholder = '動作名稱，例如：臥推';
  const moves = el('div', undefined, 'routine-movements');
  const addMove = el('button', '＋ 加動作', 'ghost'); addMove.type = 'button';
  addMove.onclick = () => { if (!move.value.trim()) return toast('先輸入動作名稱'); const row=el('div',undefined,'routine-movement'); row.append(el('span',move.value.trim())); const del=el('button','移除','ghost'); del.type='button'; del.onclick=()=>row.remove(); row.append(del); row.dataset.move=move.value.trim(); moves.append(row); move.value=''; };
  const create = el('button', '建立常態課表'); create.type = 'submit';
  form.append(el('label','課表名稱'), name, el('label','加入訓練動作'), move, addMove, moves, create);
  form.onsubmit = ev => { ev.preventDefault(); if(!name.value.trim())return toast('請填課表名稱'); if (move.value.trim()) addMove.click(); const items=[...moves.children].map(row=>({name:row.dataset.move,minutes:0,met:0,kcal:0})); if(!items.length)return toast('請先加入至少一個動作'); state.workoutPresets.push({strength:true,id:recordId(),name:name.value.trim(),items}); save(); renderHome(); toast('常態課表已建立'); };
  const createPanel=el('details');
  createPanel.append(el('summary','＋ 建立課表'),form);
  createPanel.open=!state.workoutPresets.length;
  box.append(createPanel);
  const selectedExercises = (state.days[current()]?.exercises ?? []).filter(x=>!x.lifts);
  if (selectedExercises.length) {
    const form = el('form', undefined, 'routine-form');
    const nameLabel = el('label', '課表名稱，例如：上半身、下半身');
    const nameInput = el('input'); nameInput.name = 'name'; nameInput.required = true; nameInput.placeholder = '例如：上半身';
    nameLabel.append(nameInput);
    form.append(nameLabel, el('p', `勾選要存成常態的項目（${dayName(current())}）：`,'muted'));
    selectedExercises.forEach((item, index) => {
      const choice = el('label', undefined, 'routine-choice');
      const check = el('input'); check.type = 'checkbox'; check.name = 'exerciseIndex'; check.value = String(index);
      choice.append(check, el('span', `${item.name}・${item.minutes} 分・約 ${item.kcal} kcal`));
      form.append(choice);
    });
    const savePreset = el('button', '存成常態課表'); savePreset.type = 'submit';
    form.append(savePreset);
    form.onsubmit = (ev) => {
      ev.preventDefault();
      const name = nameInput.value.trim();
      const selected = [...form.querySelectorAll('input[name="exerciseIndex"]:checked')].map(input => selectedExercises[Number(input.value)]).filter(Boolean);
      if (!selected.length) return toast('先勾選要存成常態的運動');
      const items = selected.map(x => ({ name: String(x.name), minutes: Number(x.minutes) || 0, met: Number(x.met) || 0, kcal: Number(x.kcal) || 0 }));
      state.workoutPresets.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name, items });
      save(); renderHome(); toast(`「${name}」已存成常態課表`);
    };
    const fromLog=el('details');
    fromLog.append(el('summary','從當天運動建立課表'),form);
    box.append(fromLog);
  }
  if (!state.workoutPresets.length) return;
  const list = el('ul');
  for (const preset of state.workoutPresets) {
    const li = el('li');
    const info=el('strong',preset.name); info.append(el('div',preset.items.map(x=>x.name).join('、'),'muted'));
    const actions = el('span', undefined, 'preset-actions');
    const add = el('button', '開始訓練');
    add.type = 'button'; add.onclick = () => recordWorkoutPreset(preset);
    const remove = el('button', '刪除', 'ghost');
    remove.type = 'button';
    remove.onclick = () => {
      if (!confirm(`刪除常態課表「${preset.name}」？已記錄的運動不會刪除。`)) return;
      state.workoutPresets = state.workoutPresets.filter(x => x.id !== preset.id);
      save(); renderHome();
    };
    if(!preset.strength){
      const quick=el('button','一鍵記錄','ghost');
      quick.onclick=()=>recordWorkoutPreset(preset);
      add.onclick=()=>openTraining(preset);
      actions.append(quick);
    }
    actions.append(add, remove); li.append(info, actions); list.append(li);
  }
  box.append(list);
}

function workoutItemKcal(item) {
  return Number(item.met) > 0 && Number(state.profile.weight) > 0
    ? exerciseKcal(Number(item.met), Number(item.minutes) || 0, Number(state.profile.weight))
    : Number(item.kcal) || 0;
}

function recordWorkoutPreset(preset) {
  if(preset.strength) return openTraining(preset);
  const target = day();
  for (const item of preset.items) target.exercises.push({ ...item, kcal: workoutItemKcal(item), routineName: preset.name });
  save(); renderHome(); toast(`已記錄「${preset.name}」課表`);
}

function loadLabel(r){ return r.weight==null?'自體重':r.weight+' kg'; }
async function estimateBurn(item,date){
  if(estimating.has(item))return;
  const kg=Number(state.profile.weight),key=state.ai.keys.gemini;
  if(!key||!(kg>0)){
    item.burnNote='訓練已記錄，請到「我的」'+(!key?'設定 Gemini 金鑰':'填寫體重')+'後再估算';
    renderHome();toast(item.burnNote);save();return;
  }
  estimating.add(item);renderHome();toast('訓練已記錄，正在估算消耗');save();
  try{
    const out=await trainingEstimate({key,model:PROVIDERS.gemini.models[0],lifts:item.lifts,minutes:item.minutes||null});
    if(!state.days[date]?.exercises.includes(item))return;
    const minutes=item.minutes||Math.round(out.minutes);
    if(!(minutes>=1&&minutes<=600&&Number.isFinite(out.met)&&out.met>1&&out.met<=12))throw Error();
    item.minutes=minutes;
    item.kcal=exerciseKcal(out.met,minutes,kg);
    item.aiBurn='done';item.burnNote='';
    toast(item.name+'・估計消耗 '+item.kcal+' kcal');
  }catch(e){
    if(!state.days[date]?.exercises.includes(item))return;
    item.burnNote='已保留訓練，'+(e.quota?'額度不足或請求太頻繁':'暫時無法估算消耗');
    toast(item.burnNote);warnQuota(e);
  }finally{
    estimating.delete(item);
    if(state.days[date]?.exercises.includes(item)){save();if(current()===date)renderHome();}
  }
}

function openTraining(preset,original){
  if(original && preset.items.some(x=>!x.series && x.sets>500))return toast('舊紀錄組數過多，無法展開編輯');
  const host=$('#training');
  if(host.firstChild && !confirm('放棄目前未儲存的訓練？'))return;
  document.querySelector('[data-tab="gym"]').click();
  const key=current();
  const form=el('form',undefined,'card gym-session');
  const header=el('div',undefined,'gym-head');
  header.append(el('small',key+(original?' ｜ 編輯訓練':' ｜ 訓練中')),el('h2',preset.name));
  form.append(header,el('p','重量留空代表自體重。新增一組會帶入上一組數字。','muted'));
  const fields=[];
  function input(label,value,decimal=false){
    const n=el('input');n.type='number';n.inputMode=decimal?'decimal':'numeric';
    n.min='0';n.step=decimal?'any':'1';n.value=value??'';n.setAttribute('aria-label',label);
    return n;
  }
  preset.items.forEach((x,index)=>{
    const block=el('div',undefined,'movement');
    const rows=el('div'), head=el('div',undefined,'set-grid set-head');
    head.append(el('span','組'),el('span','重量 kg'),el('span','次數'));
    block.append(el('h3',(index+1)+'　'+x.name),head,rows);
    const controls=[];
    function renumber(){
      controls.forEach(({num,w,r,del},i)=>{
        num.textContent=i+1;
        const label=x.name+' 第'+(i+1)+'組';
        w.setAttribute('aria-label',label+'重量');r.setAttribute('aria-label',label+'次數');
        del.setAttribute('aria-label','移除'+label);
      });
    }
    function addRow(data={}){
      const line=el('div',undefined,'set-grid'),num=el('b');
      const w=input('',data.weight,true),r=input('',data.reps),del=el('button','−','ghost');
      w.placeholder='自體重';r.min='1';r.required=true;r.placeholder='次';
      del.type='button';
      const entry={num,w,r,del};
      del.onclick=()=>{controls.splice(controls.indexOf(entry),1);line.remove();renumber();};
      controls.push(entry);line.append(num,w,r,del);rows.append(line);renumber();
    }
    if(x.series)x.series.forEach(addRow);
    else if(original){

      for(let n=0;n<x.sets;n++)addRow(x);
    }else addRow();
    const add=el('button','＋ 新增一組','ghost');add.type='button';
    add.onclick=()=>{const last=controls.at(-1);addRow({weight:last?.w.value,reps:last?.r.value});};
    block.append(add);form.append(block);fields.push({name:x.name,controls});
  });
  const minutes=input('分鐘',original?.timeEstimated?'':original?.minutes||'');
  minutes.max='600';minutes.min='1';minutes.placeholder='選填，留空由 AI 估算';
  if(!preset.strength)minutes.value=preset.items.reduce((n,x)=>n+Number(x.minutes||0),0)||'';
  const totals=el('label','訓練總時間（分鐘，含休息）');
  totals.append(minutes);
  const info=el('p','送出後將動作、各組重量、次數與時間交給 Gemini 估算強度。體重留在手機換算消耗，填實際時間會更準。','muted');
  totals.append(info);
  const actions=el('div',undefined,'gym-pair');
  const cancel=el('button','取消','ghost'),submit=el('button',original?'儲存並重估':'儲存並估熱量');
  cancel.type='button';cancel.onclick=()=>{if(confirm('放棄這次未儲存的變更？'))form.remove();};
  actions.append(cancel,submit);form.append(totals,actions);
  form.onsubmit=e=>{
    e.preventDefault();
    const lifts=fields.map(({name,controls})=>({name,series:controls.map(({w,r})=>({weight:w.value===''?null:+w.value,reps:+r.value}))})).filter(x=>x.series.length);
    if(!lifts.length)return toast('至少要記錄一組');
    const list=day(key).exercises;
    const record={name:preset.name,lifts,minutes:+minutes.value,kcal:0,aiBurn:'waiting',timeEstimated:!minutes.value,burnNote:''};
    if(original && !list.includes(original))return toast('原紀錄已移除，請取消編輯');
    const entry=original||{createdAt:Date.now()};
    Object.assign(entry,record);
    if(!original)list.push(entry);
    form.remove();pickDay(key);
    estimateBurn(entry,key);
    $('#exerciseRecords').scrollIntoView();
  };
  host.replaceChildren(form);form.scrollIntoView();
}

$('#weightForm').onsubmit = (ev) => {
  ev.preventDefault();
  const value = Number($('#weightInput').value);
  if (!(value >= 25 && value <= 300)) return toast('請輸入 25–300 kg 之間的體重');
  const key = current();
  state.weighIns[key] = Math.round(value * 10) / 10;
  const dateKeys = Object.keys(state.weighIns).sort();
  const latest = dateKeys[dateKeys.length - 1];
  if (key >= latest) state.profile.weight = String(state.weighIns[key]);
  save(); renderHome(); toast(`${dayName(current())}體重已記錄`);
};
const MEALS = ['早餐', '午餐', '晚餐', '點心'];
// 沒說是哪一餐就照現在時間猜，使用者可以改
function guessMeal() {
  const d = new Date();
  const h = d.getHours() + d.getMinutes() / 60;
  return h >= 4 && h < 10.5 ? '早餐' : h >= 10.5 && h < 15 ? '午餐' : h >= 17 && h < 21 ? '晚餐' : '點心';
}
function mealSelect(value) {
  const l = el('label', '哪一餐', 'full');
  const s = el('select');
  s.name = 'meal';
  for (const m of MEALS) s.add(new Option(m));
  s.value = MEALS.includes(value) ? value : guessMeal();
  l.append(s);
  return [l, s];
}

let openMeal = null;  // 哪一餐的「＋」打開了
let openFood = null;  // 哪一筆食物展開了按鈕
const MEAL_ICONS = { 早餐: '🍳', 午餐: '🍱', 晚餐: '🍲', 點心: '🍎', 其他: '🍽️' };
function action(text, onclick, cls = 'ghost') {
  const b = el('button', text, cls);
  b.type = 'button';
  b.onclick = onclick;
  return b;
}
function mealAdder(meal) {
  const panel = el('div', undefined, 'meal-add');
  const goChat = () => { openMeal = null; renderEntries(state.days[current()]); document.querySelector('nav [data-tab="chat"]').click(); };
  panel.append(
    action('📷 拍照／問 AI', () => { goChat(); if (!$('#msg').value.trim()) $('#msg').value = `${meal}吃了`; }),
    action('✏️ 手動記', () => { goChat(); $('#manualBox').open = true; $('#manual [name=meal]').value = meal; $('#manualBox').scrollIntoView(); }),
  );
  return panel;
}
function renderEntries(d) {
  const list = $('#entries');
  list.replaceChildren();
  const foods = d?.foods ?? [];
  for (const meal of [...MEALS, '其他']) {
    const items = foods.filter((f) => (MEALS.includes(f.meal) ? f.meal : '其他') === meal);
    if (!items.length && meal === '其他') continue;
    const sum = totals({ foods: items });
    const li = el('li', undefined, 'meal');
    const head = el('div', undefined, 'meal-head');
    const title = el('div', undefined, 'meal-title');
    title.append(el('b', meal), el('small', items.length ? `蛋 ${Math.round(sum.protein)}・碳 ${Math.round(sum.carb)}・脂 ${Math.round(sum.fat)} g` : '還沒記'));
    const mealIcon = el('span', undefined, 'meal-icon');
    mealIcon.append(iconNode(`meal-${meal}`, MEAL_ICONS[meal]));
    head.append(mealIcon, title, el('b', items.length ? Math.round(sum.kcal) : ''));
    if (meal !== '其他') {
      const plus = action('＋', () => { openMeal = openMeal === meal ? null : meal; renderEntries(state.days[current()]); }, 'plus');
      plus.setAttribute('aria-label', `新增${meal}`);
      plus.setAttribute('aria-expanded', openMeal === meal);
      head.append(plus);
    }
    li.append(head);
    if (openMeal === meal) li.append(mealAdder(meal));
    for (const f of items) {
      ensureFoodId(f);
      const row = action('', () => { openFood = openFood === f.id ? null : f.id; renderEntries(state.days[current()]); }, 'food-row');
      row.setAttribute('aria-expanded', openFood === f.id);
      row.append(el('span', f.name), el('span', `${Math.round(f.kcal)} kcal ›`));
      li.append(row);
      if (openFood !== f.id) continue;
      const isFav = state.favoriteFoods.some((x) => x.sourceId === f.id);
      const buttons = el('div', undefined, 'food-actions');
      buttons.append(
        action('編輯', () => editFood(f)),
        action(isFav ? '取消常吃' : '常吃＋', () => {
          if (isFav) { state.favoriteFoods = state.favoriteFoods.filter((x) => x.sourceId !== f.id); save(); renderHome(); toast('已從常吃清單移除'); }
          else saveFavoriteFood(f);
        }),
        action('刪除', () => { if (confirm(`刪除「${f.name}」？`)) removeRecord(current(), 'foods', f); }, 'danger'),
      );
      li.append(buttons);
    }
    list.append(li);
  }
}
function editFood(food) {
  const wrap = el('div', undefined, 'card edit-food');
  wrap.append(el('h3', `編輯：${food.name}`));
  const fields = el('div', undefined, 'grid');
  const [mealLabel, mealInput] = mealSelect(food.meal);
  fields.append(mealLabel);
  const inputs = {};
  for (const [label, key] of [['食物', 'name'], ['熱量 kcal', 'kcal'], ['蛋白質 g', 'protein'], ['碳水 g', 'carb'], ['脂肪 g', 'fat']]) {
    const l = el('label', label, key === 'name' ? 'wide' : '');
    const input = el('input'); input.value = food[key] ?? '';
    input.type = key === 'name' ? 'text' : 'number';
    if (key !== 'name') { input.min = 0; input.step = 'any'; }
    inputs[key] = input; l.append(input); fields.append(l);
  }
  const buttons = el('div', undefined, 'row wide');
  const saveEdit = el('button', '儲存修改'); saveEdit.type = 'button';
  saveEdit.onclick = () => {
    food.meal = mealInput.value;
    food.name = inputs.name.value.trim() || food.name;
    for (const key of ['kcal', 'protein', 'carb', 'fat']) food[key] = Math.max(0, Math.round(Number(inputs[key].value) || 0));
    for (const favorite of state.favoriteFoods) if (favorite.sourceId === food.id) Object.assign(favorite, { meal: food.meal, name: food.name, kcal: food.kcal, protein: food.protein, carb: food.carb, fat: food.fat });
    save(); renderHome(); wrap.remove(); toast('餐點已更新');
  };
  const cancel = el('button', '取消', 'ghost'); cancel.type = 'button'; cancel.onclick = () => wrap.remove();
  buttons.append(saveEdit, cancel); fields.append(buttons); wrap.append(fields);
  $('#tab-home').append(wrap); wrap.scrollIntoView({ block: 'nearest' });
}
function renderTrend(t) {
  const days = [...Array(7)].map((_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    return { label: `${d.getMonth() + 1}/${d.getDate()}`, kcal: Math.round(totals(state.days[dateKey(d)]).kcal) };
  });
  const max = Math.max(t?.kcal ?? 0, ...days.map((d) => d.kcal), 1);
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 350 140');
  const add = (tag, attrs, text) => {
    const n = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (text !== undefined) n.textContent = text;
    svg.append(n);
  };
  days.forEach((d, i) => {
    const h = (d.kcal / max) * 100;
    add('rect', { x: i * 50 + 10, y: 120 - h, width: 30, height: h, rx: 4 });
    add('text', { x: i * 50 + 25, y: 136, 'text-anchor': 'middle' }, d.label);
    if (d.kcal) add('text', { x: i * 50 + 25, y: 115 - h, 'text-anchor': 'middle' }, d.kcal);
  });
  if (t) add('line', { x1: 0, x2: 350, y1: 120 - (t.kcal / max) * 100, y2: 120 - (t.kcal / max) * 100, stroke: 'currentColor', 'stroke-dasharray': '4 4' });
  $('#trend').replaceChildren(svg, el('div', t ? `虛線是每日目標 ${t.kcal} kcal` : '', 'muted'));
}

// ---------- 記錄・問 AI ----------
// 只捲聊天框本身；scrollIntoView 會連整頁一起推動
const toBottom = () => { $('#log').scrollTop = $('#log').scrollHeight; };
function bubble(text, me) {
  const b = el('div', text, me ? 'msg me' : 'msg');
  $('#log').append(b);
  toBottom();
  return b;
}

// 把一則訊息存進手機，最多留 200 則
function keep(node) {
  state.chat.push({ text: node.textContent, me: node.classList.contains('me') });
  state.chat.splice(0, Math.max(0, state.chat.length - 200));
  save();
}

// 手機照片很大，先縮小再傳，省費用也比較快
async function shrink(file, max = 1280) {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * scale);
  c.height = Math.round(img.height * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return { mime: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.85).split(',')[1] };
}

function context(date = current()) {
  const t = goals();
  const d = state.days[date];
  // 最近 7 天加上選取的日期：AI 要拿到 id 才能更正
  const keys = new Set([date, ...[...Array(7)].map((_, i) => { const x = new Date(); x.setDate(x.getDate() - i); return dateKey(x); })]);
  const recent = {};
  for (const key of keys) {
    const r = state.days[key];
    if (!r) continue;
    recent[key] = {
      waterMl: r.waterMl,
      foods: r.foods.map((f) => { ensureFoodId(f); const { photo, ...rest } = f; return rest; }),
      exercises: r.exercises.map((e) => ({ id: ensureFoodId(e), name: e.name, minutes: e.minutes, kcal: e.kcal, lifts: e.lifts && liftsText(e.lifts) })),
    };
  }
  return JSON.stringify({
    date,
    today: dateKey(),
    body: state.profile,
    weighIns: Object.fromEntries(Object.entries(state.weighIns).sort().slice(-14)),
    dailyTarget: t,
    formulaReference: targets(state.profile),
    eatenAndBurnedToday: totals(d),
    remaining: t ? remaining(t, d) : null,
    records: recent,
    favoriteFoods: state.favoriteFoods.map(({ id, name, kcal, protein }) => ({ id, name, kcal, protein })),
    workoutPresets: state.workoutPresets.map((p) => ({ id: p.id, name: p.name, moves: p.items.map((x) => x.name) })),
  });
}

// 刪一筆紀錄；它的照片沒有其他食物在用就一起刪
function removeRecord(date, kind, item) {
  const list = state.days[date]?.[kind] ?? [];
  if (!list.includes(item)) return;
  list.splice(list.indexOf(item), 1);
  save(); renderHome();
  if (item.photo && !Object.values(state.days).some((x) => x.foods.some((f) => f.photo === item.photo))) dropPhotos(item.photo);
}

// AI 認出的食物和運動直接記下來（照片一起存），卡片上可以改或刪
async function review(result, date, files = []) {
  const foods = result.foods ?? [];
  const updates = result.updates ?? [];
  let exercises = result.exercises ?? [];
  if (exercises.length && !state.profile.weight) {
    exercises = [];
    keep(bubble('運動還沒記：先到「我的」填體重，才能算消耗。填好再跟我說一次。'));
  }
  const updated = [];
  const num = (v) => Math.max(0, Math.round(Number(v) || 0));
  for (const change of updates) {
    const existing = Object.values(state.days).flatMap(d => d.foods).find(f => f.id === change.id);
    if (!existing) continue;
    existing.name = String(change.name || existing.name);
    existing.meal = MEALS.includes(change.meal) ? change.meal : existing.meal;
    for (const key of ['kcal', 'protein', 'carb', 'fat']) existing[key] = num(change[key]);
    for (const favorite of state.favoriteFoods) if (favorite.sourceId === existing.id) Object.assign(favorite, { meal: existing.meal, name: existing.name, kcal: existing.kcal, protein: existing.protein, carb: existing.carb, fat: existing.fat });
    updated.push(existing);
  }
  if (!foods.length && !exercises.length) {
    if (updated.length) {
      save(); renderHome();
      const left = goals() && remaining(goals(), state.days[date]);
      const summary = left ? `還剩 ${left.kcal} kcal、蛋白質 ${left.protein} g、碳水 ${left.carb} g、脂肪 ${left.fat} g。` : '';
      keep(bubble(`已更正原本的${updated.map(x => `「${x.name}」`).join('、')}紀錄並重算營養素。${summary}`));
    }
    return;
  }

  let photo;
  if (files.length && foods.length) {
    try {
      const id = Date.now();
      await savePhotos(id, (await Promise.all(files.map((f) => shrink(f, 800)))).map((i) => `data:${i.mime};base64,${i.data}`));
      photo = id;
    } catch {
      toast('照片沒存到（手機空間可能不足），文字紀錄照常記下');
    }
  }
  const on = (x) => validDate(x.date, dateKey()) ?? date;
  const added = [
    ...foods.map((f) => ['foods', { id: recordId(), meal: MEALS.includes(f.meal) ? f.meal : guessMeal(), name: String(f.name), kcal: num(f.kcal), protein: num(f.protein), carb: num(f.carb), fat: num(f.fat), ...(photo && { photo }) }, on(f)]),
    ...exercises.map((e) => ['exercises', { id: recordId(), name: String(e.name), minutes: num(e.minutes), met: Number(e.met) || 0, kcal: exerciseKcal(Number(e.met) || 0, num(e.minutes), state.profile.weight) }, on(e)]),
  ];
  for (const [kind, item, when] of added) day(when)[kind].push(item);
  const dates = [...new Set(added.map((x) => x[2]))];
  if (dates.length === 1) date = dates[0];
  save(); renderHome();

  const card = el('div', undefined, 'card');
  card.append(el('h2', `已記到${dates.map(dayName).join('、')}（數字是 AI 估的，可以直接改）`));
  for (const [kind, item, when] of added) {
    const wrap = el('div', undefined, 'item');
    const field = (label, key, full = false) => {
      const l = el('label', label, full ? 'full' : '');
      const input = el('input');
      const text = key === 'name';
      input.type = text ? 'text' : 'number';
      if (!text) { input.min = 0; input.step = 'any'; }
      input.value = item[key];
      input.onchange = () => {
        if (text) item.name = input.value.trim() || item.name;
        else item[key] = Math.max(0, Number(input.value) || 0);
        if (kind === 'exercises') item.kcal = exerciseKcal(item.met, item.minutes, state.profile.weight);
        save(); renderHome();
      };
      l.append(input);
      wrap.append(l);
    };
    if (kind === 'foods') {
      const [label, meal] = mealSelect(item.meal);
      meal.onchange = () => { item.meal = meal.value; save(); renderHome(); };
      wrap.append(label);
      field('食物', 'name', true);
      for (const [label2, key] of [['熱量', 'kcal'], ['蛋白質', 'protein'], ['碳水', 'carb'], ['脂肪', 'fat']]) field(label2, key);
    } else {
      field('運動', 'name', true);
      field('分鐘', 'minutes');
      field('強度 MET', 'met');
    }
    const remove = el('button', '刪掉這筆', 'ghost full');
    remove.type = 'button';
    remove.onclick = () => { removeRecord(when, kind, item); wrap.remove(); };
    wrap.append(remove);
    card.append(wrap);
  }
  const done = el('button', '好了');
  done.type = 'button';
  done.onclick = () => card.remove();
  card.append(done);
  $('#pending').replaceChildren(card);
  $('main').scrollTop += card.getBoundingClientRect().top - $('main').getBoundingClientRect().top;

  const t = goals();
  const left = t && remaining(t, state.days[date]);
  keep(bubble(left ? `已記錄。${dayName(date)}剩 ${left.kcal} kcal，蛋白質 ${left.protein} g、碳水 ${left.carb} g、脂肪 ${left.fat} g（負數代表超過）。` : '已記錄。'));
}
// AI 依使用者的話改資料：直接套用並列出改了什麼，可以復原；刪除要先確認
function refreshProfile() {
  profileForm.reset();
  fillProfile();
}
function applyEdits(actions, date) {
  const result = applyActions(state, actions, { date, today: dateKey(), newId: recordId });
  if (result.done.length) { save(); refreshProfile(); renderHome(); }
  return result;
}
function reportEdits({ done, skipped, deletes, burns }) {
  if (deletes.length) {
    const names = deletes.map((x) => `${x.date} ${x.item.name}`).join('\n');
    if (confirm(`確定刪除這些紀錄？\n${names}`)) {
      for (const x of deletes) removeRecord(x.date, x.kind, x.item);
      keep(bubble(`已刪除 ${deletes.map((x) => `${x.date}「${x.item.name}」`).join('、')}。`));
    } else keep(bubble('好，沒有刪除。'));
  }
  if (skipped.length) keep(bubble(`這些沒有改：${skipped.join('；')}`));
  if (done.length) {
    const card = el('div', undefined, 'card edits');
    const list = el('ul');
    for (const x of done) list.append(el('li', x.text));
    const ok = el('button', '好了'), undo = el('button', '復原', 'ghost');
    ok.type = undo.type = 'button';
    ok.onclick = () => card.remove();
    undo.onclick = () => {
      [...done].reverse().forEach((x) => x.undo());
      save(); refreshProfile(); renderHome(); card.remove();
      keep(bubble('已復原剛剛的修改。'));
    };
    const buttons = el('div', undefined, 'row');
    buttons.append(ok, undo);
    card.append(el('h2', 'AI 幫您改了'), list, buttons);
    $('#pending').prepend(card);
    keep(bubble(`已修改：${done.map((x) => x.text).join('；')}`));
  }
  for (const b of burns) if (state.days[b.date]?.exercises.includes(b.item)) estimateBurn(b.item, b.date);
}

// 已選的照片（最多 4 張，只放在記憶體，不存手機）
let picked = [];
let waiting = []; // AI 先反問時，照片留到它列出食物那一則
function renderThumbs() {
  $('#thumbs').replaceChildren(...picked.map((file) => {
    const b = el('button');
    b.type = 'button';
    b.setAttribute('aria-label', '移除這張照片');
    const img = el('img');
    img.src = URL.createObjectURL(file);
    img.onload = () => URL.revokeObjectURL(img.src);
    b.append(img, el('span', '✕'));
    b.onclick = () => { picked = picked.filter((f) => f !== file); renderThumbs(); };
    return b;
  }));
}
document.querySelectorAll('.pick').forEach((input) => (input.onchange = () => {
  const all = [...picked, ...input.files];
  if (all.length > 4) toast('一次最多 4 張');
  picked = all.slice(0, 4);
  input.value = '';
  renderThumbs();
}));

let chatBusy = false;
$('#chat').onsubmit = async (ev) => {
  ev.preventDefault();
  if (chatBusy) return;
  const text = $('#msg').value.trim();
  const files = [...picked];
  if (!text && !files.length) return;
  const { provider, keys, models } = state.ai;
  if (!keys[provider]) return toast('先到「我的」綁定 AI 金鑰');
  chatBusy = true;
  $('#send').disabled = true;
  bubble(`${files.length ? `📷×${files.length} ` : ''}${text}`, true);
  keep($('#log').lastChild);
  const wait = bubble('AI 思考中…');
  const date = current();
  try {
    const images = await Promise.all(files.map((f) => shrink(f)));
    const message = text || '請辨識照片中的食物並估算營養素。';
    const result = await askAI({ provider, key: keys[provider], model: models[provider] || PROVIDERS[provider].models[0], history, context: context(date), text: message, images });
    wait.textContent = result.reply;
    history.push({ role: 'user', text: message }, { role: 'assistant', text: JSON.stringify(result) });
    history.splice(0, Math.max(0, history.length - 8));
    $('#msg').value = '';
    picked = picked.filter((f) => !files.includes(f));
    renderThumbs();
    keep(wait);
    toBottom();
    const photos = files.length ? files : waiting;
    waiting = result.foods.length ? [] : photos;
    // 先套用修改（例如剛告知的體重），後面算運動消耗才用得到
    $('#pending').replaceChildren();
    const edits = applyEdits(result.actions, date);
    await review(result, date, photos);
    reportEdits(edits);
    offerPlan(result);
  } catch (e) {
    wait.textContent = `沒有成功：${e.message}`;
    keep(wait);
    warnQuota(e);
  } finally {
    chatBusy = false;
    $('#send').disabled = false;
  }
};

$('#manual').onsubmit = (ev) => {
  ev.preventDefault();
  const v = Object.fromEntries(new FormData(ev.target));
  day().foods.push({ meal: v.meal, name: v.name, kcal: +v.kcal, protein: +v.protein, carb: +v.carb, fat: +v.fat });
  save(); ev.target.reset(); $('#manual [name=meal]').value = v.meal; renderHome(); toast('已加入');
};

// ---------- 我的 ----------
const profileForm = $('#profile');
const aiForm = $('#ai');

function fillProfile() {
  for (const [k, v] of Object.entries(state.profile)) if (profileForm.elements[k]) profileForm.elements[k].value = v;
}
function saveProfile() {
  const next = Object.fromEntries(new FormData(profileForm));
  // 身體資料或目標改了，舊的 AI 計畫就不適用
  if (JSON.stringify(next) !== JSON.stringify(state.profile)) delete state.aiPlan;
  state.profile = next;
  save(); renderHome();
  const t = goals();
  toast(t ? `每天 ${t.kcal} kcal，蛋白質 ${t.protein} g、碳水 ${t.carb} g、脂肪 ${t.fat} g` : '資料還不夠：請填體脂率，或身高、年齡、性別');
  return t;
}
profileForm.onsubmit = (ev) => { ev.preventDefault(); saveProfile(); };

$('#plan').onclick = () => {
  if (!profileForm.reportValidity() || !saveProfile()) return;
  const { provider, keys } = state.ai;
  if (!keys[provider]) return toast('先在下面綁定 AI 金鑰');
  if ($('#send').disabled) return toast('AI 還在回覆上一則');
  document.querySelector('nav [data-tab="chat"]').click();
  $('#msg').value = '請依我的身體資料和目標，排一份計畫：目標是否合理、一天三餐怎麼吃（附份量）、一週訓練怎麼安排、多久檢查一次。';
  $('#chat').requestSubmit();
};

// 讀到的數字只先填進表格，使用者核對後按儲存才算數
$('#inbody').onchange = async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  const { provider, keys, models } = state.ai;
  if (!keys[provider]) return toast('先在下面綁定 AI 金鑰');
  toast('AI 讀報告中…');
  try {
    const found = await readInBody({ provider, key: keys[provider], model: models[provider] || PROVIDERS[provider].models[0], images: [await shrink(file)] });
    const filled = Object.entries(found).filter(([k, v]) => v && profileForm.elements[k]);
    for (const [k, v] of filled) profileForm.elements[k].value = v;
    toast(filled.length ? `填好 ${filled.length} 項，請核對後按「儲存並計算」` : '看不出數字，請拍清楚一點');
  } catch (e) {
    toast(e.message);
    warnQuota(e);
  }
};

// 用量是這支手機自己記的，不是 AI 公司的剩餘額度
// Gemini 的每日額度照美國太平洋時間換日（台灣下午）
const quotaDay = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
// Google 沒公布免費版的固定上限，500 是網路整理的估計值，使用者可以改成自己帳號的數字
const FREE_LIMIT = 500;
function renderUsage() {
  const p = state.ai.provider;
  const s = state.usage?.[p];
  const today = s?.date === quotaDay() ? s : { calls: 0, tokens: 0 };
  const own = state.limits?.[p];
  const limit = own ?? FREE_LIMIT;
  $('#limit').value = own ?? '';
  const pct = Math.max(0, Math.floor(((limit - today.calls) * 100) / limit));
  $('#quota').replaceChildren(el('div', `免費版今天剩約 ${pct}%（${Math.max(0, limit - today.calls)} / ${limit} 次${own ? '' : '，估計值'}）`, pct <= 20 ? 'over' : ''),
    bar(pct, 100, pct <= 20 ? 'bad' : ''));
  $('#usage').textContent = `這支手機今天用了 ${today.calls} 次、${today.tokens.toLocaleString()} tokens；累計 ${s?.allCalls ?? 0} 次、${(s?.allTokens ?? 0).toLocaleString()} tokens。`;
  $('#usageLink').href = PROVIDERS[p].usageUrl;
}
onUsage((tokens) => {
  const all = (state.usage ??= {});
  const s = (all[state.ai.provider] ??= { allCalls: 0, allTokens: 0 });
  const date = quotaDay();
  if (s.date !== date) Object.assign(s, { date, calls: 0, tokens: 0 });
  s.calls++; s.tokens += tokens; s.allCalls++; s.allTokens += tokens;
  save(); renderUsage();
});

$('#limit').onchange = (e) => {
  const n = Math.floor(Number(e.target.value));
  (state.limits ??= {})[state.ai.provider] = n > 0 ? n : undefined;
  save(); renderUsage();
};

function fillAI() {
  const p = state.ai.provider;
  aiForm.elements.key.value = state.ai.keys[p] || '';
  $('#keyLink').href = PROVIDERS[p].keyUrl;
  renderUsage();
}
function saveAI() {
  state.ai.keys.gemini = aiForm.elements.key.value.trim();
  save();
}
aiForm.onsubmit = (ev) => { ev.preventDefault(); saveAI(); toast('已儲存'); };
$('#testKey').onclick = async (ev) => {
  saveAI();
  const { provider, keys, models } = state.ai;
  if (!keys[provider]) return toast('請先貼上金鑰');
  ev.target.disabled = true;
  toast('測試中…');
  try {
    await askAI({ provider, key: keys[provider], model: PROVIDERS[provider].models[0], history: [], context: '{}', text: '回覆「好」就好', images: [] });
    toast('連線成功');
  } catch (e) {
    toast(e.message);
    warnQuota(e);
  } finally {
    ev.target.disabled = false;
  }
};

$('#export').onclick = () => {
  const blob = new Blob([JSON.stringify({ profile: state.profile, days: state.days, weighIns: state.weighIns, aiPlan: state.aiPlan, favoriteFoods: state.favoriteFoods, workoutPresets: state.workoutPresets })], { type: 'application/json' });
  const a = el('a');
  a.href = URL.createObjectURL(blob);
  a.download = `飲控備份-${dateKey()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$('#import').onchange = async (ev) => {
  try {
    const data = JSON.parse(await ev.target.files[0].text());
    const okDay = (d) => Array.isArray(d?.foods) && Array.isArray(d?.exercises);
    if (!data.profile || !data.days || !Object.values(data.days).every(okDay)) throw new Error();
    if (!confirm('用備份蓋掉目前的紀錄？')) return;
    state.profile = data.profile;
    state.days = data.days;
    state.weighIns = data.weighIns && typeof data.weighIns === 'object' ? data.weighIns : {};
    state.favoriteFoods = Array.isArray(data.favoriteFoods) ? data.favoriteFoods : [];
    state.workoutPresets = Array.isArray(data.workoutPresets) ? data.workoutPresets : [];
    for (const d of Object.values(state.days)) for (const food of d.foods ?? []) ensureFoodId(food);
    const t = validTargets(data.aiPlan?.targets);
    state.aiPlan = t ? { date: String(data.aiPlan.date), text: String(data.aiPlan.text), targets: t } : undefined;
    save(); fillProfile(); renderHome(); toast('已還原');
  } catch {
    toast('這個檔案不是飲控備份');
  } finally {
    ev.target.value = '';
  }
};
$('#wipe').onclick = () => {
  if (!confirm('清除這支手機上的全部紀錄、照片和金鑰？無法復原。')) return;
  localStorage.removeItem(STORE);
  wipePhotos().then(() => location.reload());
};

function renderDiaryPage() {
  const box = $('#tab-diary');
  renderDiary(box, state.days);
}

document.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => {
  document.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === b));
  for (const id of ['home', 'chat', 'diary', 'gym', 'trends', 'me']) $(`#tab-${id}`).hidden = id !== b.dataset.tab;
  $('main').scrollTop = 0;
  if (b.dataset.tab === 'me') renderUsage();
  if (b.dataset.tab === 'chat') toBottom();
  if (b.dataset.tab === 'diary') renderDiaryPage();
  if (b.dataset.tab === 'trends') renderTrendPage();
  if (b.dataset.tab === 'home') renderHome();
}));

$('#prevWeek').onclick = () => shiftWeek(-7);
$('#nextWeek').onclick = () => shiftWeek(7);
function shiftWeek(n) {
  const d = toDate(current());
  d.setDate(d.getDate() + n);
  pickDay(dateKey(d));
}
$('#backToday').onclick = () => pickDay(null);
$('#datePick').onchange = (e) => pickDay(e.target.value);
$('#clearChat').onclick = () => {
  if (!confirm('清除聊天紀錄？飲食紀錄不會刪。')) return;
  state.chat.length = 0;
  history.length = 0;
  save();
  $('#log').replaceChildren();
  $('#pending').replaceChildren();
};

for (const [label, url] of SOURCES) {
  const a = el('a', label);
  a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
  const li = el('li');
  li.append(a);
  $('#sources').append(li);
}
// iPhone 收起鍵盤後畫面有時會停在偏移的位置，拉回原位
document.addEventListener('focusout', () => setTimeout(() => {
  if (!document.activeElement?.matches('input,select,textarea')) window.scrollTo(0, 0);
}, 100));
fillProfile();
fillAI();
$('#manual').prepend(mealSelect()[0]);
for (const m of state.chat) bubble(m.text, m.me);
renderHome();
applyIcons();
document.querySelector('#appNameSave').onclick = () => { state.appName = document.querySelector('#appName').value.trim(); save(); applyIcons(); toast('名稱已更新'); };
document.querySelector('#appNameReset').onclick = () => { delete state.appName; save(); applyIcons(); toast('已改回原本名稱'); };

// 手機主畫面的 App 常沿用舊版：打開或切回來時比對版本，有新版就重新載入
const myVersion = new URL(import.meta.url).searchParams.get('v');
async function checkUpdate() {
  // 正在打字、確認 AI 結果或記錄訓練時不打斷
  const busy = [...document.querySelectorAll('textarea')].some((x) => x.value.trim())
    || document.querySelector('#pending')?.children.length
    || document.querySelector('#training')?.children.length;
  if (!myVersion || busy) return;
  try {
    const html = await (await fetch(`./?fresh=${Date.now()}`, { cache: 'no-store' })).text();
    const latest = html.match(/app\.js\?v=(\w+)/)?.[1];
    if (!latest || latest === myVersion || sessionStorage.getItem('updated') === latest) return;
    sessionStorage.setItem('updated', latest);
    location.replace(`./?v=${latest}`);
  } catch { /* 沒網路就用現有版本 */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(); });
checkUpdate();

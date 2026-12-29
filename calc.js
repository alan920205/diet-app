// 營養計算（純函式）。出處寫在 SOURCES，畫面「我的」頁會顯示。
export const SOURCES = [
  ['食材熱量與營養素參考：衛福部食品藥物管理署「食品營養成分資料庫」（食材樣本值；複合料理與包裝商品以實際標示為準）', 'https://data.gov.tw/en/datasets/8543'],
  ['基礎代謝：370 + 21.6 × 除脂體重(kg)，Cunningham 1991（InBody 有填基礎代謝就用您填的）', 'https://pubmed.ncbi.nlm.nih.gov/1957828/'],
  ['沒有體脂率時：Mifflin-St Jeor 1990（身高、體重、年齡、性別）', 'https://doi.org/10.1093/ajcn/51.2.241'],
  ['日常活動倍數 1.4：FAO/WHO/UNU 久坐或輕度活動的下限，運動另外加', 'https://www.fao.org/4/y5686e/y5686e07.htm'],
  ['蛋白質 1.4–2.0 g/kg：國際運動營養學會 (ISSN) 2017 立場聲明', 'https://doi.org/10.1186/s12970-017-0177-8'],
  ['增肌熱量盈餘與脂肪 0.5–1.5 g/kg：Iraki 等人 2019', 'https://doi.org/10.3390/sports7070154'],
  ['步數消耗為粗估：假設每分鐘約 100 步、步行約 3 MET；實際依步速、步幅和地形不同，可能與已記錄運動部分重疊。', 'https://pacompendium.com/walking/'],
  ['運動強度 (MET)：Compendium of Physical Activities', 'https://pacompendium.com/'],
];

export const BASE_FACTOR = 1.4; // 日常活動；刻意安排的運動另外記

export function targets(p) {
  const weight = Number(p.weight);
  const fatPct = Number(p.fatPct);
  if (!(weight >= 25 && weight <= 300)) return null;
  const lbm = fatPct >= 3 && fatPct <= 70 ? weight * (1 - fatPct / 100) : null;
  const height = Number(p.height);
  const age = Number(p.age);
  // 優先順序：InBody 報告的基礎代謝 → 體脂率公式 → 身高年齡性別公式
  const given = Number(p.bmr);
  let bmr = null;
  if (given >= 600 && given <= 4000) bmr = given;
  else if (lbm) bmr = 370 + 21.6 * lbm;
  else if (height >= 100 && height <= 250 && age >= 18 && age <= 100 && (p.sex === 'm' || p.sex === 'f')) {
    bmr = 10 * weight + 6.25 * height - 5 * age + (p.sex === 'm' ? 5 : -161);
  }
  if (!bmr) return null;
  const surplus = p.goal === 'maintain' ? 0 : p.goal === 'fast' ? 0.15 : 0.1;
  const kcal = Math.round(bmr * BASE_FACTOR * (1 + surplus));
  const protein = Math.round(weight * (Number(p.proteinPerKg) || 1.6));
  const fat = Math.round(weight * 1);
  const carb = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4));
  return { bmr: Math.round(bmr), lbm: lbm && Math.round(lbm * 10) / 10, kcal, protein, fat, carb };
}

// 扣掉休息本來就會消耗的 1 MET
export function exerciseKcal(met, minutes, weight) {
  const m = Math.min(Math.max(Number(met) || 0, 1), 23);
  const t = Math.min(Math.max(Number(minutes) || 0, 0), 600);
  return Math.round(((m - 1) * 3.5 * (Number(weight) || 0) / 200) * t);
}

export function totals(day) {
  const sum = { kcal: 0, protein: 0, carb: 0, fat: 0, burned: 0 };
  for (const f of day?.foods ?? []) for (const k of ['kcal', 'protein', 'carb', 'fat']) sum[k] += Number(f[k]) || 0;
  for (const e of day?.exercises ?? []) sum.burned += Number(e.kcal) || 0;
  sum.burned += Number(day?.stepsKcal) || 0;
  return sum;
}

// 運動消耗的熱量加回目標，全部算在碳水
export function remaining(t, day) {
  const s = totals(day);
  return {
    kcal: Math.round(t.kcal + s.burned - s.kcal),
    protein: Math.round(t.protein - s.protein),
    carb: Math.round(t.carb + s.burned / 4 - s.carb),
    fat: Math.round(t.fat - s.fat),
  };
}

export function dateKey(d = new Date()) {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}


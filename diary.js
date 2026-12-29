// 食物日記。照片放在手機瀏覽器的 IndexedDB（空間比 localStorage 大很多），不上傳到任何地方
const DB = 'dietapp.photos';
let opening;
const open = () => (opening ??= new Promise((ok, fail) => {
  const req = indexedDB.open(DB, 1);
  req.onupgradeneeded = () => req.result.createObjectStore('photos');
  req.onsuccess = () => ok(req.result);
  req.onerror = () => { opening = undefined; fail(req.error); };
}));

async function run(mode, work) {
  const db = await open();
  return new Promise((ok, fail) => {
    const tx = db.transaction('photos', mode);
    const req = work(tx.objectStore('photos'));
    tx.oncomplete = () => ok(req.result);
    tx.onerror = tx.onabort = () => fail(tx.error);
  });
}

export const savePhotos = async (id, urls) => {
  await run('readwrite', (s) => s.put(urls, id));
  navigator.storage?.persist?.(); // 請瀏覽器不要自動清掉
};
export const dropPhotos = (id) => run('readwrite', (s) => s.delete(id)).catch(() => {});
export async function wipePhotos() {
  (await opening?.catch(() => null))?.close();
  opening = undefined;
  await new Promise((ok) => { const r = indexedDB.deleteDatabase(DB); r.onsuccess = r.onerror = r.onblocked = ok; });
}

const make = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};

function zoom(src) {
  const view = make('button', undefined, 'viewer');
  view.type = 'button';
  view.setAttribute('aria-label', '關閉照片');
  const img = make('img');
  img.src = src;
  view.append(img);
  view.onclick = () => view.remove();
  document.body.append(view);
}

const MEALS = ['早餐', '午餐', '晚餐', '點心', '其他'];
let shown = 14; // 一次顯示幾天

export function renderDiary(box, days) {
  const keys = Object.keys(days).filter((k) => days[k].foods.length).sort().reverse();
  box.replaceChildren();
  if (!keys.length) {
    box.append(make('p', '還沒有紀錄。拍照給 AI 估算，按「加入」後照片就會出現在這裡。', 'card muted'));
    return;
  }
  for (const key of keys.slice(0, shown)) {
    const card = make('div', undefined, 'card');
    const total = Math.round(days[key].foods.reduce((n, f) => n + (f.kcal || 0), 0));
    card.append(make('h2', `${key}・${total} kcal`));
    for (const meal of MEALS) {
      const foods = days[key].foods.filter((f) => (MEALS.includes(f.meal) ? f.meal : '其他') === meal);
      if (!foods.length) continue;
      card.append(make('h3', meal));
      const strip = make('div', undefined, 'photos');
      card.append(strip);
      for (const id of new Set(foods.map((f) => f.photo).filter(Boolean))) {
        const slot = make('div', undefined, 'photos'); // 先佔位置，照片讀到後順序才不會亂
        strip.append(slot);
        run('readonly', (s) => s.get(id)).then((urls = []) => {
          for (const url of urls) {
            const b = make('button');
            b.type = 'button';
            b.setAttribute('aria-label', `看 ${key} ${meal}的照片`);
            const img = make('img');
            img.src = url;
            img.alt = '';
            b.append(img);
            b.onclick = () => zoom(url);
            slot.append(b);
          }
        }).catch(() => slot.append(make('span', '照片讀不到', 'muted')));
      }
      for (const f of foods) card.append(make('div', `${f.name}・${Math.round(f.kcal)} kcal`, 'muted'));
    }
    box.append(card);
  }
  if (keys.length > shown) {
    const more = make('button', '看更早的紀錄', 'ghost');
    more.type = 'button';
    more.onclick = () => { shown += 14; renderDiary(box, days); };
    box.append(more);
  }
}

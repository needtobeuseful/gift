// Сайт подарков: вещи игрока, которые можно подарить другому игроку.
//
// Ссылку присылает бот - у новогодней ёлки и в чужой комнате. После # в ней -
// один код (shared/codec.js, encodeLink): ник игрока, свободная мебель, обои
// и пол (номера и сколько штук) и свободная одежда (набор номеров). Старые
// ссылки (#n=ник&i=мебель&w=одежда) тоже открываются. «Свободная» - не стоит
// в комнате и не надета. Всё после # браузер никуда не отправляет -
// страница читает это сама.
//
// Игрок нажимает на вещь - в буфер обмена копируется строка из config.js
// (по умолчанию «подарить ID»). Её он вставляет в чат стрима. Сам сайт
// ничего не сохраняет и не проверяет - это делает бот.
//
// Без ссылки игрока сайт показывает каталог публичных вещей и их ID.

import { decodeInventory, decodeWardrobe, LINK_GIFTS, readLink } from './shared/codec.js';
import { Wardrobe } from './shared/figure.js';
import { furniturePictures, OutfitPainter } from './pictures.js';

const $ = (selector) => document.querySelector(selector);

const CONFIG = Object.assign({
  copyTemplate: 'подарить {id}',
  title: 'Подарки от {name}',
  titleCatalog: 'Каталог вещей',
  hint: '',
  hintCatalog: '',
  empty: 'Свободных вещей пока нет.',
}, window.GIFT_CONFIG || {});

// ---------------------------------------------------------------- мелочи

const toastEl = $('#toast');
let toastTimer = 0;
function toast(html, ms = 2400, bad = false) {
  toastEl.innerHTML = html;
  toastEl.classList.toggle('bad', bad);
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
}

function esc(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function plural(n, forms) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b > 1 && b < 5) return forms[1];
  if (b === 1) return forms[0];
  return forms[2];
}
const THING_FORMS = ['вещь', 'вещи', 'вещей'];

const norm = (text) => String(text || '').toLowerCase().replace(/ё/g, 'е').trim();

// Совпадение с поиском подсвечивается
function highlight(text, query) {
  if (!query) return esc(text);
  const i = norm(text).indexOf(query);
  if (i < 0) return esc(text);
  return esc(text.slice(0, i)) + `<mark>${esc(text.slice(i, i + query.length))}</mark>` + esc(text.slice(i + query.length));
}

async function loadJson(path) {
  const response = await fetch(path, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
}

// ---------------------------------------------------------------- каталоги

const [furnitureCatalog, outfitCatalog] = await Promise.all([loadJson('data/furniture.json'), loadJson('data/outfits.json')]);
const wardrobe = new Wardrobe(outfitCatalog);
const retiredFurniture = new Set(Object.values(furnitureCatalog.retired || {}));
const furnitureByCode = new Map(furnitureCatalog.items.map((type) => [type.code, type]));
const RARITIES = { ...(outfitCatalog.rarities || {}), ...(furnitureCatalog.rarities || {}) };
const SETS = furnitureCatalog.sets || {};
const SLOT_NAMES = Object.fromEntries(wardrobe.slots.map((slot) => [slot.id, slot.name || slot.id]));
// Номера одежды, убранной из игры: в старых ссылках она просто пропускается
const RETIRED = new Set(Object.values(outfitCatalog.retired || {}));

// Разделы: вкладки над карточками
const SECTIONS = [
  { id: 'all', title: 'Всё' },
  { id: 'floor', title: 'Мебель' },
  { id: 'wall', title: 'На стены' },
  { id: 'finish', title: 'Обои и пол' },
  { id: 'outfit', title: 'Одежда' },
];

function sectionOf(type) {
  if (type.surface === 'wall') return 'wall';
  if (type.surface === 'wallpaper' || type.surface === 'flooring') return 'finish';
  return 'floor';
}

// ---------------------------------------------------------------- что пришло в ссылке

const incoming = readLink(location.hash);
const params = incoming.params || new URLSearchParams();
const linked = incoming.link && incoming.link.page === LINK_GIFTS ? incoming.link : null;
const playerName = incoming.name;
const inventoryText = params.get('i');
const wardrobeText = params.get('w');
const catalogMode = !incoming.link && !incoming.error && inventoryText === null && wardrobeText === null;
let unknown = 0;
let broken = '';

const items = [];   // {key, kind, type, id, name, section, slot, count, rarity}

function addFurniture(type, count) {
  if (type.private) return;
  items.push({ key: `f:${type.id}`, kind: 'furniture', type, id: type.id, name: type.name, section: sectionOf(type),
    slot: type.surface, count, rarity: type.rarity || '' });
}

function addOutfit(item) {
  items.push({ key: `o:${item.id}`, kind: 'outfit', type: item, id: item.id, name: item.name, section: 'outfit',
    slot: item.slot, count: 1, rarity: item.rarity || '' });
}

if (catalogMode) {
  for (const type of furnitureCatalog.items) addFurniture(type, 0);
  // Стартовая одежда есть у всех - её не дарят
  for (const item of wardrobe.items) if (!item.starter) addOutfit(item);
} else {
  try {
    if (incoming.error || (incoming.link && !linked)) {
      throw new Error(incoming.error || 'это ссылка на другую страницу');
    }
    const furniture = linked ? linked.inventory : inventoryText ? decodeInventory(inventoryText) : new Map();
    const outfits = linked ? linked.outfits : wardrobeText ? decodeWardrobe(wardrobeText) : [];
    for (const [code, count] of furniture) {
      if (retiredFurniture.has(code)) continue;
      const type = furnitureByCode.get(code);
      if (type) addFurniture(type, count);
      else unknown += count;
    }
    for (const code of outfits) {
      if (RETIRED.has(code)) continue;
      const item = wardrobe.byCode.get(code);
      if (item) addOutfit(item);
      else unknown += 1;
    }
  } catch (error) {
    items.length = 0;
    broken = `Ссылка повреждена (${error.message}). Попроси у бота новую - он присылает её у ёлки в подвале.`;
  }
}

// Порядок: по разделам, внутри - редкие ниже, по названию
const RARITY_ORDER = { common: 0, uncommon: 1, rare: 2, epic: 3, mythical: 4 };
const SECTION_ORDER = Object.fromEntries(SECTIONS.map((s, i) => [s.id, i]));
const SLOT_ORDER = Object.fromEntries(wardrobe.slots.map((slot, i) => [slot.id, i]));
items.sort((a, b) => SECTION_ORDER[a.section] - SECTION_ORDER[b.section]
  || (a.kind === 'outfit' ? (SLOT_ORDER[a.slot] ?? 99) - (SLOT_ORDER[b.slot] ?? 99) : 0)
  || (RARITY_ORDER[a.rarity] ?? 5) - (RARITY_ORDER[b.rarity] ?? 5)
  || a.name.localeCompare(b.name, 'ru'));

// ---------------------------------------------------------------- шапка

const total = items.reduce((sum, item) => sum + Math.max(1, item.count), 0);
$('#title').textContent = catalogMode ? CONFIG.titleCatalog : (playerName ? CONFIG.title.replace('{name}', playerName) : 'Мои подарки');
$('#subtitle').textContent = catalogMode
  ? `${items.length} ${plural(items.length, THING_FORMS)} - нажми, чтобы скопировать команду`
  : `${total} ${plural(total, THING_FORMS)} можно подарить`;
document.title = $('#title').textContent;
$('#count-text').textContent = catalogMode ? items.length : total;
const hint = catalogMode ? CONFIG.hintCatalog : CONFIG.hint;
if (hint) {
  $('#hint').innerHTML = hint;
  $('#hint').hidden = false;
}

// ---------------------------------------------------------------- картинки

const pictures = new Map();   // key -> data URL
const waiting = new Map();    // key -> [img]
let painter = null;

function pictureFor(item, img) {
  const url = pictures.get(item.key);
  if (url) {
    img.src = url;
    img.parentElement.classList.remove('wait');
    return;
  }
  if (!waiting.has(item.key)) waiting.set(item.key, []);
  waiting.get(item.key).push(img);
}

function deliver(key, url) {
  pictures.set(key, url);
  for (const img of waiting.get(key) || []) {
    img.src = url;
    img.parentElement.classList.remove('wait');
  }
  waiting.delete(key);
}

// Картинки рисуются понемногу, чтобы страница не замирала: сначала то, что видно
async function paintAll() {
  const queue = items.filter((item) => !pictures.has(item.key));
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  while (queue.length) {
    // Видимые - вперёд
    const visible = new Set([...document.querySelectorAll('.card')].filter((card) => {
      const r = card.getBoundingClientRect();
      return r.bottom > -200 && r.top < innerHeight + 400;
    }).map((card) => card.dataset.key));
    queue.sort((a, b) => Number(visible.has(b.key)) - Number(visible.has(a.key)));
    const furniture = [];
    while (queue.length && furniture.length < 8 && queue[0].kind === 'furniture') furniture.push(queue.shift());
    try {
      if (furniture.length) {
        const urls = furniturePictures(furniture.map((item) => item.type), 160);
        for (const item of furniture) deliver(item.key, urls[item.id]);
      } else {
        const item = queue.shift();
        painter = painter || new OutfitPainter(wardrobe, 160);
        deliver(item.key, painter.paint(item.type));
      }
    } catch (error) {
      console.warn('Картинка не нарисовалась:', error);
    }
    await nextFrame();
  }
  if (painter) painter.dispose();
  painter = null;
}

// ---------------------------------------------------------------- список

const listEl = $('#list');
const tabsEl = $('#tabs');
const chipsEl = $('#chips');
const searchEl = $('#search');
const clearEl = $('#clear');
let section = 'all';
let slot = '';
let query = '';

const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#2b9e5a"/><path d="M7 12.5l3.3 3.3L17 9" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function cardFor(item) {
  const rarity = RARITIES[item.rarity];
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'card';
  card.dataset.key = item.key;
  if (rarity) card.style.setProperty('--rc', rarity.color);
  const setName = item.kind === 'furniture' && item.type.set && SETS[item.type.set];
  const label = item.kind === 'outfit' ? SLOT_NAMES[item.slot] : setName || (rarity ? rarity.name : '');
  card.innerHTML = `<span class="pic wait"><img alt=""></span>`
    + (item.count > 1 ? `<span class="count">×${item.count}</span>` : '')
    + `<span class="name">${highlight(item.name, query)}</span>`
    + `<span class="meta"><span class="rarity">${esc(label || '')}</span><span class="id" title="ID">${highlight(item.id, query)}</span></span>`
    + `<span class="done">${CHECK}Скопировано</span>`;
  card.title = `${item.name} - нажми, чтобы скопировать команду`;
  pictureFor(item, card.querySelector('img'));
  card.addEventListener('click', () => copy(item, card));
  return card;
}

function matches(item) {
  if (query && !norm(item.name).includes(query) && !norm(item.id).includes(query)) return false;
  if (section !== 'all' && item.section !== section) return false;
  if (section === 'outfit' && slot && item.slot !== slot) return false;
  return true;
}

function renderTabs() {
  tabsEl.replaceChildren();
  for (const { id, title } of SECTIONS) {
    const count = id === 'all' ? items.length : items.filter((item) => item.section === id).length;
    if (id !== 'all' && !count) continue;
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.dataset.section = id;
    tab.innerHTML = `${title}<b>${count}</b>`;
    tab.classList.toggle('on', id === section);
    tab.addEventListener('click', () => {
      section = id;
      slot = '';
      render();
    });
    tabsEl.append(tab);
  }
  tabsEl.hidden = tabsEl.children.length < 3;   // «Всё» и один раздел - вкладки ни к чему
}

// Одежда по слотам: шапки, причёски, обувь...
function renderChips() {
  const slots = [...new Set(items.filter((item) => item.section === 'outfit').map((item) => item.slot))];
  chipsEl.replaceChildren();
  chipsEl.hidden = section !== 'outfit' || slots.length < 2;
  if (chipsEl.hidden) return;
  for (const id of ['', ...slots]) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.textContent = id ? SLOT_NAMES[id] : 'Вся одежда';
    chip.classList.toggle('on', id === slot);
    chip.addEventListener('click', () => {
      slot = id;
      render();
    });
    chipsEl.append(chip);
  }
}

const EMPTY_ICON = `
  <svg viewBox="0 0 64 64" aria-hidden="true">
    <path d="M32 20c-4.3-8.2-14-11.2-16.7-5.8-2.1 4.5 5.2 6.9 16.7 5.8zM32 20c4.3-8.2 14-11.2 16.7-5.8 2.1 4.5-5.2 6.9-16.7 5.8z" fill="#ff8fb8" stroke="#7d1d48" stroke-width="2.4" stroke-linejoin="round"/>
    <rect x="10" y="20" width="44" height="12" rx="3" fill="#b28cff" stroke="#3d2470" stroke-width="2.4"/>
    <path d="M13.5 32h37v20a3 3 0 0 1-3 3h-31a3 3 0 0 1-3-3z" fill="#8b6cf0" stroke="#3d2470" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="M28 20h8v35h-8z" fill="#ffd36b" stroke="#8a5a12" stroke-width="2.4" stroke-linejoin="round"/>
  </svg>`;

function renderEmpty(title, text) {
  const empty = document.createElement('div');
  empty.className = 'empty';
  empty.innerHTML = `${EMPTY_ICON}<b>${esc(title)}</b><span>${esc(text)}</span>`;
  listEl.append(empty);
}

function render() {
  renderTabs();
  renderChips();
  listEl.replaceChildren();
  if (broken) {
    renderEmpty('Ссылка не открылась', broken);
    return;
  }
  if (!items.length) {
    renderEmpty('Дарить пока нечего', CONFIG.empty);
    return;
  }
  const shown = items.filter(matches);
  if (!shown.length) {
    renderEmpty('Ничего не нашлось', query ? `Нет вещей, похожих на «${searchEl.value.trim()}».` : 'В этом разделе пусто.');
    return;
  }
  // Во вкладке «Всё» - с заголовками разделов
  const groups = section === 'all'
    ? SECTIONS.slice(1).map((s) => ({ title: s.title, list: shown.filter((item) => item.section === s.id) })).filter((g) => g.list.length)
    : [{ title: '', list: shown }];
  for (const group of groups) {
    const box = document.createElement('div');
    box.className = 'group';
    if (group.title && groups.length > 1) {
      const h = document.createElement('h2');
      h.textContent = group.title;
      box.append(h);
    }
    const cards = document.createElement('div');
    cards.className = 'cards';
    for (const item of group.list) cards.append(cardFor(item));
    box.append(cards);
    listEl.append(box);
  }
}

searchEl.addEventListener('input', () => {
  const before = query;
  query = norm(searchEl.value);
  clearEl.hidden = !searchEl.value;
  // Ищем сразу по всем разделам
  if (query && !before) {
    section = 'all';
    slot = '';
  }
  render();
});

clearEl.addEventListener('click', () => {
  searchEl.value = '';
  query = '';
  clearEl.hidden = true;
  render();
  searchEl.focus();
});

// ---------------------------------------------------------------- копирование

async function writeClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    // Без https или без разрешения - по старинке, через выделение
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    area.remove();
    return ok;
  }
}

async function copy(item, card) {
  const text = CONFIG.copyTemplate.replaceAll('{id}', item.id).replaceAll('{name}', item.name);
  const ok = await writeClipboard(text);
  if (ok) {
    for (const other of listEl.querySelectorAll('.card.copied')) other.classList.remove('copied');
    card.classList.add('copied');
    clearTimeout(card._timer);
    card._timer = setTimeout(() => card.classList.remove('copied'), 1600);
    toast(`Скопировано: <code>${esc(text)}</code>`);
  } else {
    toast(`Не получилось скопировать. Вот команда: <code>${esc(text)}</code>`, 6000, true);
  }
}

// ---------------------------------------------------------------- запуск

render();
$('#loading').hidden = true;
window.__giftsReady = true;
if (unknown) toast(`Ещё ${unknown} ${plural(unknown, THING_FORMS)} этот сайт не знает - его пора обновить`, 4500, true);
paintAll();

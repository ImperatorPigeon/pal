// Окно pal на ноуте. Без сборки и библиотек: обычный JS.
// Данные — с локального сервера pal (/local/api), он же синхронизируется с телефоном.
// Запись с микрофона: через Python (окно pywebview, window.pywebview.api), иначе — через браузер.
'use strict';

const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const icon = (name, w, h, alt = '') => `<img src="/app/icons/${name}.svg" width="${w}" height="${h}" alt="${alt}">`;

// ---------- формат (как app/src/lib/format.ts) ----------
const MONTHS = ['Января', 'Февраля', 'Марта', 'Апреля', 'Мая', 'Июня', 'Июля', 'Августа', 'Сентября', 'Октября', 'Ноября', 'Декабря'];
const pad = (n) => String(n).padStart(2, '0');
const longDate = (ms) => { const d = new Date(ms); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
const shortDate = (ms) => { const d = new Date(ms); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${String(d.getFullYear()).slice(2)}`; };
const clock = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
function durationHuman(sec) {
  const s = Math.round(sec || 0);
  if (s < 60) return `${s}с`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}м ${s % 60}с`;
  return `${Math.floor(m / 60)}ч ${m % 60}м`;
}
const timerHms = (ms) => { const s = Math.floor(ms / 1000); return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`; };
const timerMs = (sec) => { const s = Math.floor(sec || 0); return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`; };

const STATUS = { recorded: 'в очереди..', transcribing: 'распознаю..', queued_laptop: 'ждёт ПК..', processing_laptop: 'улучшение..', error: 'ошибка' };
const textOf = (r) => (r.transcriptEdited ?? r.transcriptRaw ?? '');
const titleOf = (r) => r.title || `Запись ${clock(r.createdAt)}`;
const isMeeting = (r) => r.processedBy?.kind === 'meeting';
const statusHtml = (r) => {
  const t = STATUS[r.status];
  if (!t) return '';
  return `<span class="status ${r.status === 'error' ? 'error' : ''}">${t}${r.status !== 'error' ? icon('spark', 10, 10) : ''}</span>`;
};

// ---------- API ----------
async function api(path, opts = {}) {
  const res = await fetch(`/local/api${path}`, {
    ...opts,
    headers: opts.body && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json' } : undefined,
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || res.statusText);
  return res.json();
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add('hidden'), msg.startsWith('ошибка') ? 6000 : 1800);
}

async function copyText(text, msg = 'скопировано') {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast(msg);
}

// ---------- состояние ----------
const state = {
  view: 'list', // list | detail | settings
  id: null,
  recs: [],
  searching: false,
  query: '',
  found: [],
  selected: null, // Set | null
  editing: false,
};

function go(view, id = null) {
  state.view = view;
  state.id = id;
  state.editing = false;
  if (view !== 'list') { state.searching = false; state.selected = null; }
  render();
  $('#screen').scrollTop = 0;
}

// ---------- список ----------
function cardHtml(r, selecting) {
  const sel = selecting ? state.selected.has(r.id) : false;
  const text = textOf(r);
  return `<div class="card ${sel ? 'selected' : ''}" data-id="${r.id}">
    <div class="meta-row">
      <span class="meta"><span>${shortDate(r.createdAt)}</span><span>${durationHuman(r.durationSec)}</span>${isMeeting(r) ? '<span>митинг</span>' : ''}</span>
      ${selecting ? (sel ? icon('check-on', 18, 18) : '<span class="select-off"></span>') : statusHtml(r)}
    </div>
    <div class="card-title">${esc(titleOf(r))}</div>
    ${text ? `<div class="card-preview">${esc(text)}</div>` : r.status === 'error' ? `<div class="card-preview muted">${esc(r.errorMessage)}</div>` : ''}
  </div>`;
}

function headerHtml() {
  const sel = state.selected;
  return `<div class="header">
    <div class="title">${sel ? `выбрано: ${sel.size}` : 'pal'}</div>
    <div class="pill">
      ${sel ? `<button data-act="share" title="Скопировать для Claude">${icon('share', 18.5, 20.5)}</button>` : ''}
      <button data-act="search" title="Поиск (Ctrl+F)">${icon(state.searching ? 'search-active' : 'search', 18, 18)}</button>
      <button data-act="settings" title="Настройки">${icon('gear', 19.136, 20)}</button>
    </div>
  </div>`;
}

function renderList() {
  const selecting = !!state.selected;
  const cards = state.recs.map((r) => cardHtml(r, selecting)).join('');
  let html = `${headerHtml()}<div class="cards">${cards || '<div class="empty">записей пока нет — нажми на микрофон</div>'}</div>`;
  if (state.searching) {
    html += `<div class="search-layer" id="search-layer">
      ${headerHtml()}
      <div class="search-field">${icon('search-field', 18, 18)}<input id="q" placeholder="поиск" value="${esc(state.query)}" autocomplete="off"></div>
      <div class="cards">${state.found.map((r) => cardHtml(r, false)).join('')}</div>
    </div>`;
  }
  $('#screen').innerHTML = html;
  if (state.searching) {
    const q = $('#q');
    q.focus();
    q.setSelectionRange(q.value.length, q.value.length);
  }
}

// ---------- запись детально ----------
let player = null; // { audio, id }

function renderDetail() {
  const r = state.recs.find((x) => x.id === state.id) || state.detail;
  if (!r) {
    $('#screen').innerHTML = `<div class="header"><button data-act="back">${icon('back-button', 38, 38)}</button></div><div class="empty">Запись не найдена.</div>`;
    return;
  }
  state.detail = r;
  const text = textOf(r);
  const busy = ['recorded', 'transcribing', 'queued_laptop', 'processing_laptop'].includes(r.status);
  const quote = (r.quotes || []).find((q) => q.pinned) || (r.quotes || [])[0];
  const edited = r.transcriptEdited !== null && r.transcriptEdited !== undefined;
  const e = state.editing;

  $('#screen').innerHTML = `<div class="detail">
    <div class="header" style="margin-bottom:0">
      <button data-act="back" title="Назад (Esc)">${icon('back-button', 38, 38)}</button>
      <div class="header-date">${longDate(r.createdAt).toLowerCase()}</div>
      <button class="round38" data-act="settings" title="Настройки">${icon('gear-detail', 19.136, 20)}</button>
    </div>

    <div class="block">
      <div class="meta-row"><span class="meta">${shortDate(r.createdAt)}${isMeeting(r) ? ' · митинг' : ''}</span>${statusHtml(r)}</div>
      ${e ? `<input id="ed-title" class="editable h18" value="${esc(titleOf(r))}">` : `<div class="h18" style="user-select:text">${esc(titleOf(r))}</div>`}
      ${(r.bullets || []).length ? `<div class="body14">${r.bullets.map((b) => `— ${esc(b)}`).join('\n')}</div>` : ''}
      ${quote ? `<div class="h18">«${esc(quote.text)}»</div>` : ''}
    </div>

    <div class="player" id="player">
      <button class="play" data-act="play">${icon('player-play', 32, 32, 'Играть')}</button>
      <div class="track" id="track">
        <div class="bg"></div><div class="fill" style="width:3px"></div>
        ${(r.moments || []).map((m) => `<div class="moment" style="left:${r.durationSec ? (m / r.durationSec) * 100 : 0}%"></div>`).join('')}
        <div class="dot" style="left:0"></div>
      </div>
      <div class="time" id="ptime">${timerMs(r.durationSec)}</div>
    </div>

    <div class="block">
      <div class="h18">Полная расшифровка</div>
      ${edited && !e ? '<span class="link" data-act="revert">правлено · вернуть как сказано</span>' : ''}
      ${r.status === 'error' ? `<div class="body14" style="color:var(--danger)">Не получилось распознать: ${esc(r.errorMessage)}</div>` : ''}
      ${e ? `<textarea id="ed-text" class="editable body14">${esc(text)}</textarea>`
        : text ? `<div class="body14">${esc(text)}</div>`
        : busy ? '<div class="body14 muted">распознаю текст…</div>'
        : '<div class="body14 muted">тишина — текста нет</div>'}
    </div>

    <div class="actions">
      ${e ? `<button class="btn main" data-act="save-edit">готово</button><button class="btn" data-act="cancel-edit">отмена</button>`
        : `<button class="btn" data-act="edit" ${busy ? 'disabled' : ''}>редактировать</button>
           <button class="btn main" data-act="claude" ${text ? '' : 'disabled'}>для Claude</button>
           <button class="btn" data-act="copy" ${text ? '' : 'disabled'}>копировать</button>
           <button class="btn" data-act="reprocess" ${busy || !r.hasAudio ? 'disabled' : ''}>распознать заново</button>
           <button class="btn danger" data-act="delete">удалить</button>`}
    </div>
  </div>`;

  setupPlayer(r);
}

function setupPlayer(r) {
  if (!player || player.id !== r.id) {
    if (player) player.audio.pause();
    player = r.hasAudio ? { id: r.id, audio: new Audio(`/local/api/recordings/${r.id}/audio`) } : null;
  }
  const el = $('#player');
  if (!player) { el.style.opacity = 0.5; return; }
  const a = player.audio;
  const dur = () => (Number.isFinite(a.duration) && a.duration > 0 ? a.duration : r.durationSec || 0);
  const paint = () => {
    const p = dur() ? Math.min(1, a.currentTime / dur()) : 0;
    const track = $('#track');
    if (!track) return;
    $('.fill', track).style.width = `max(3px, ${p * 100}%)`;
    $('.dot', track).style.left = `calc(${p * 100}% - 3px)`;
    $('#ptime').textContent = timerMs(a.paused && !a.currentTime ? dur() : a.currentTime);
    $('[data-act="play"]').innerHTML = a.paused ? icon('player-play', 32, 32, 'Играть') : '<span class="pause"><i></i><i></i></span>';
  };
  a.ontimeupdate = paint;
  a.onplay = paint;
  a.onpause = paint;
  a.onended = () => { a.currentTime = 0; paint(); };
  $('#track').onclick = (ev) => {
    const box = ev.currentTarget.getBoundingClientRect();
    a.currentTime = Math.max(0, Math.min(1, (ev.clientX - box.left) / box.width)) * dur();
    paint();
  };
  paint();
}

// ---------- настройки ----------
async function renderSettings() {
  let st = {};
  let hk = { hotkey: '', error: null };
  let ai = {};
  let s = {};
  try {
    [st, hk, ai, s] = await Promise.all([api('/status'), api('/hotkey'), api('/llm'), api('/settings')]);
  } catch { /* сервер перезапускается */ }
  state.code = s.code;
  setMeeting(s.meetingRec);
  const tgl = (key, on) => `<button class="tgl${on ? ' on' : ''}" data-act="toggle" data-key="${key}" data-on="${on ? 1 : 0}"></button>`;
  const peers = (s.peers || []).map((p) => `<div class="row"><div><span class="dot${p.online ? ' on' : ''}"></span>${esc(p.name || 'ПК')}
      <div class="hint">${p.online ? 'на связи' + (p.lastSync ? ' · синк ' + new Date(p.lastSync).toLocaleTimeString().slice(0, 5) : '') : 'не на связи — синхронизирую, когда появится'}</div></div>
      <button class="btn danger" data-act="peer-del" data-id="${esc(p.id)}">убрать</button></div>`).join('');
  $('#screen').innerHTML = `<div class="settings">
    <div class="header" style="margin-bottom:8px">
      <button data-act="back">${icon('back-button', 38, 38)}</button>
      <div class="header-date">настройки</div>
      <span style="width:38px"></span>
    </div>
    <div class="sec">Телефон</div>
    <div class="block">
      <div class="row"><div>Tailscale<div class="hint">${st.pairingUrl ? esc(st.pairingUrl) : 'не найден — запусти Tailscale'}</div></div>
        <button class="btn" data-act="qr">QR для телефона</button></div>
      <div class="row"><div>Напрямую, без Tailscale<div class="hint">${s.lanAccess ? (s.lanUrls || []).length ? esc(s.lanUrls.join(' · ')) : 'сейчас нет домашней сети' : 'выключено — только через Tailscale'}</div></div>
        ${tgl('lanAccess', s.lanAccess)}</div>
      <div class="row"><div>Улучшать записи телефона<div class="hint">распознанное на телефоне распознать заново здесь — точнее; текст телефона сохраняется</div></div>
        ${tgl('improvePhone', s.improvePhone)}</div>
      <div class="small">Записи с ПК уходят на телефон, а с телефона — сюда, сами, когда оба в сети (домашний Wi-Fi, раздача с телефона или Tailscale). Пока ПК на связи, записи с телефона распознаёт ПК.</div>
    </div>
    <div class="sec">Этот ПК</div>
    <div class="block">
      <div class="row"><div>Имя<div class="hint">так его видно на телефоне и других ПК</div></div>
        <input class="inp" id="dev-name" style="max-width:160px;text-align:right" value="${esc(s.deviceName || '')}"></div>
      <div class="row"><div>Не засыпать на зарядке<div class="hint">${esc(s.powerState || 'на батарее — засыпает как обычно')}</div></div>
        ${tgl('stayAwake', s.stayAwake)}</div>
      <div class="row"><div>Запускать с Windows</div>${tgl('autostart', s.autostart)}</div>
      <div class="row"><div>Не сохранять записи короче 5 с<div class="hint">случайные нажатия не попадут в список</div></div>
        ${tgl('skipShort', s.skipShort)}</div>
      <div class="row"><div>Бар записи — мгновенно<div class="hint">держать бар готовым в фоне (около 100 МБ памяти)</div></div>
        ${tgl('barReady', s.barReady)}</div>
    </div>
    <div class="sec">Обновления</div>
    <div class="block">
      <div class="row"><div>Обновлять pal с GitHub<div class="hint">${esc(updHint(state.update))}</div></div>
        ${tgl('autoUpdate', s.autoUpdate)}</div>
      ${state.update?.available ? `<div class="row"><div>Новая версия<div class="hint">${esc(state.update.available.message || '')}</div></div>
        <button class="btn main" data-act="update-install">обновить</button></div>` : ''}
      <div class="row"><div>Проверить сейчас</div><button class="btn" data-act="update-check">проверить</button></div>
      <div class="small">При запуске pal обновляется сам. Пока работает — только предлагает, чтобы не прервать запись.</div>
    </div>
    <div class="sec">Другие ПК</div>
    <div class="block">
      ${peers || '<div class="small">Пока нет. Записи, словарик и правки синхронизируются между ПК сами, когда они в одной сети или в Tailscale.</div>'}
      <div class="row"><div>Код этого ПК<div class="hint">скопируй и вставь на другом ПК</div></div>
        <button class="btn" data-act="copy-code">скопировать</button></div>
      <div class="row"><input class="inp" id="peer-code" placeholder="вставь код другого ПК"><button class="btn main" data-act="peer-add">подключить</button></div>
      <div class="row"><div>Поставить pal на другой ПК<div class="hint">одна команда: всё скачает и само свяжется с этим ПК</div></div>
        <button class="btn" data-act="setup-cmd">показать команду</button></div>
      <div id="setup-box" class="small" style="display:none"></div>
    </div>
    <div class="sec">Распознавание на ПК</div>
    <div class="block">
      <div class="row"><div>Модель<div class="hint">${esc(st.model || '—')} · ${esc((st.device || 'cpu').toUpperCase())}</div></div></div>
      <div class="row"><div>Очередь<div class="hint">${st.queue ?? '—'}${st.processing ? ' · сейчас распознаю' : ''}</div></div></div>
      ${(st.history || []).length ? `<div class="small">${st.history.map(esc).join('<br>')}</div>` : ''}
    </div>
    <div class="sec">ИИ на ПК</div>
    <div class="block">
      <div class="row"><div>Модель<div class="hint">${esc(ai.model || 'выключен')} · Ollama, только на этом ПК</div></div>
        <div class="hint">${esc(ai.state || '—')}</div></div>
      <div class="small">Пишет заголовок, саммари (пункты) и выбирает цитату для каждой записи, с телефона тоже. То, что правила руками, не трогает.</div>
    </div>
    <div class="sec">Быстрая запись</div>
    <div class="block">
      <div class="row"><div>Из любого окна<div class="hint" id="hk-hint">${hk.error ? esc(hk.error) : 'сверху появится бар, запись начнётся сразу · ещё раз — сохранить'}</div></div>
        <button class="btn" data-act="hotkey" data-kind="mic" id="hk-btn">${esc(hotkeyLabel(hk.hotkey) || '—')}</button></div>
      <div class="row"><div>Запись митингов<div class="hint">твой микрофон + звук компа: собеседники в Zoom, Meet, Discord</div></div>
        ${tgl('meetingRec', s.meetingRec)}</div>
      ${s.meetingRec ? `<div class="row"><div>Митинг из любого окна<div class="hint" id="hk-hint-meeting">${hk.meetingError ? esc(hk.meetingError) : 'лучше в наушниках — иначе микрофон слышит собеседников второй раз'}</div></div>
        <button class="btn" data-act="hotkey" data-kind="meeting" id="hk-btn-meeting">${esc(hotkeyLabel(hk.meeting) || '—')}</button></div>` : ''}
    </div>
    <div class="sec">Горячие клавиши</div>
    <div class="block">
      <div class="small">Пробел — начать запись · во время записи: пробел — пауза, Enter — сохранить, M — момент, Esc — выбросить<br>
      Ctrl+F — поиск · Esc — назад · долгое нажатие или Ctrl+клик по карточке — выбрать несколько</div>
    </div>
  </div>`;
}

// «ctrl+shift+space» ⇄ «Ctrl + Shift + Space»
const KEY_NAMES = { ctrl: 'Ctrl', shift: 'Shift', alt: 'Alt', win: 'Win', space: 'Space', enter: 'Enter', tab: 'Tab',
  backspace: 'Backspace', insert: 'Insert', delete: 'Delete', home: 'Home', end: 'End', pageup: 'PageUp',
  pagedown: 'PageDown', pause: 'Pause', up: '↑', down: '↓', left: '←', right: '→' };
function hotkeyLabel(combo) {
  return (combo || '').split('+').filter(Boolean)
    .map((k) => KEY_NAMES[k] || (/^f\d+$/.test(k) ? k.toUpperCase() : k.toUpperCase())).join(' + ');
}

// код клавиши браузера → имя для сервера (по физической клавише, чтобы работало и в русской раскладке)
function keyName(e) {
  const c = e.code;
  if (/^Key[A-Z]$/.test(c)) return c.slice(3).toLowerCase();
  if (/^Digit\d$/.test(c)) return c.slice(5);
  if (/^F\d{1,2}$/.test(c)) return c.toLowerCase();
  const map = { Space: 'space', Enter: 'enter', Tab: 'tab', Backspace: 'backspace', Insert: 'insert', Delete: 'delete',
    Home: 'home', End: 'end', PageUp: 'pageup', PageDown: 'pagedown', Pause: 'pause', ArrowUp: 'up', ArrowDown: 'down',
    ArrowLeft: 'left', ArrowRight: 'right', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
    Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\' };
  return map[c] || null;
}

let capturingHotkey = false; // false | 'mic' | 'meeting'
const hkEl = (what, kind) => $(`#hk-${what}${kind === 'meeting' ? '-meeting' : ''}`);
function captureHotkey(kind) {
  capturingHotkey = kind;
  hkEl('btn', kind).textContent = 'нажми сочетание…';
  hkEl('hint', kind).textContent = 'например Ctrl + Shift + Space · Esc — отмена';
}

async function onHotkeyCapture(e) {
  e.preventDefault();
  e.stopPropagation();
  if (e.key === 'Escape') { capturingHotkey = false; return void renderSettings(); }
  const key = keyName(e);
  if (!key) return; // нажали только Ctrl/Shift/Alt — ждём основную клавишу
  const combo = [e.ctrlKey && 'ctrl', e.altKey && 'alt', e.shiftKey && 'shift', e.metaKey && 'win', key].filter(Boolean).join('+');
  const kind = capturingHotkey;
  capturingHotkey = false;
  try {
    await api('/hotkey', { method: 'PUT', body: JSON.stringify({ hotkey: combo, kind }) });
    toast(`${kind === 'meeting' ? 'митинг' : 'быстрая запись'}: ${hotkeyLabel(combo)}`);
    void renderSettings();
  } catch (err) {
    hkEl('btn', kind).textContent = hotkeyLabel(combo);
    hkEl('hint', kind).textContent = `не получилось: ${err.message}`;
    setTimeout(() => void renderSettings(), 2500);
  }
}

function render() {
  if (state.view === 'list') renderList();
  else if (state.view === 'detail') renderDetail();
  else void renderSettings();
}

// ---------- загрузка и обновление ----------
async function refresh() {
  try {
    const { recordings } = await api('/recordings');
    const changed = JSON.stringify(recordings) !== JSON.stringify(state.recs);
    state.recs = recordings;
    if (state.searching && state.query.trim()) {
      state.found = (await api(`/recordings?q=${encodeURIComponent(state.query.trim())}`)).recordings;
    }
    if (!changed) return;
    // не мешаем, пока что-то печатают
    if (state.view === 'list' && !state.searching) renderList();
    if (state.view === 'detail' && !state.editing) renderDetail();
  } catch {
    /* сервер недоступен — попробуем позже */
  }
}

// ---------- клики ----------
let pressTimer = null;
let longPressed = false;

document.addEventListener('pointerdown', (e) => {
  const card = e.target.closest('.card');
  if (!card || state.view !== 'list' || e.target.closest('#search-layer')) return;
  longPressed = false;
  pressTimer = setTimeout(() => { longPressed = true; toggleSelect(card.dataset.id); }, 450);
});
document.addEventListener('pointerup', () => clearTimeout(pressTimer));
document.addEventListener('pointerleave', () => clearTimeout(pressTimer));

function toggleSelect(id) {
  const s = new Set(state.selected || []);
  if (s.has(id)) s.delete(id); else s.add(id);
  state.selected = s.size ? s : null;
  renderList();
}

document.addEventListener('click', async (e) => {
  const card = e.target.closest('.card');
  if (card) {
    if (longPressed) { longPressed = false; return; }
    if (state.selected || e.ctrlKey) return toggleSelect(card.dataset.id);
    return go('detail', card.dataset.id);
  }
  if (e.target.id === 'search-layer') { state.searching = false; state.query = ''; return renderList(); }
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (!act) return;
  const r = state.detail;
  try {
    switch (act) {
      case 'search':
        state.searching = !state.searching;
        state.query = '';
        state.found = [];
        return renderList();
      case 'settings': return go('settings');
      case 'back': return go('list');
      case 'share': {
        const { text } = await api(`/claude?ids=${[...state.selected].join(',')}`);
        return copyText(text, 'скопировано для Claude');
      }
      case 'qr': return void window.open('/local/pair', '_blank');
      case 'hotkey': return captureHotkey(e.target.closest('[data-act]').dataset.kind);
      case 'toggle': {
        const btn = e.target.closest('[data-act]');
        const on = btn.dataset.on !== '1';
        btn.classList.toggle('on', on);
        await api('/settings', { method: 'PUT', body: JSON.stringify({ [btn.dataset.key]: on }) });
        return void renderSettings();
      }
      case 'copy-code': return copyText(state.code || '', 'код скопирован — вставь его на другом ПК');
      case 'setup-cmd': {
        const r = await api('/setup', { method: 'POST' });
        const box = $('#setup-box');
        box.style.display = 'block';
        if (r.error) { box.textContent = r.error; return; }
        state.setupCmd = r.command;
        box.innerHTML = `На другом ПК: Пуск → «PowerShell» → вставь или набери и нажми Enter:
          <div class="body14" style="margin:8px 0;padding:10px 12px;border-radius:12px;background:rgba(255,255,255,.06);font-family:Consolas,monospace;color:#fff">${esc(r.command)}</div>
          Код ${esc(r.code)} работает ${r.minutes} минут. Займёт 10–40 минут (качает ~6–9 ГБ), ничего нажимать не нужно.
          ${r.other.length ? `<br>Если не находит — тот ПК не в этой сети; через Tailscale: ${r.other.map(esc).join(' · ')}` : ''}
          <div style="margin-top:8px"><button class="btn" data-act="copy-setup">скопировать команду</button></div>`;
        return;
      }
      case 'copy-setup': return copyText(state.setupCmd || '', 'команда скопирована');
      case 'update-install': return void installUpdate();
      case 'update-check': {
        toast('проверяю…');
        await api('/update/check', { method: 'POST' });
        await checkUpdate();
        return void renderSettings();
      }
      case 'peer-add': {
        const code = $('#peer-code').value.trim();
        if (!code) return toast('сначала вставь код');
        toast('подключаю…');
        const p = await api('/peers', { method: 'POST', body: JSON.stringify({ code }) });
        toast(`подключён: ${p.name}`);
        return void renderSettings();
      }
      case 'peer-del': {
        const id = e.target.closest('[data-act]').dataset.id;
        if (!(await ask('Убрать этот ПК?', 'Записи на обоих останутся, просто перестанут синхронизироваться.', 'убрать'))) return;
        await api(`/peers/${id}`, { method: 'DELETE' });
        return void renderSettings();
      }
      case 'play':
        if (!player) return;
        if (player.audio.paused) await player.audio.play(); else player.audio.pause();
        return;
      case 'edit': state.editing = true; return renderDetail();
      case 'cancel-edit': state.editing = false; return renderDetail();
      case 'save-edit': {
        const title = $('#ed-title').value.trim();
        const text = $('#ed-text').value;
        const body = {};
        if (title && title !== titleOf(r)) body.title = title;
        if (text !== textOf(r)) body.transcriptEdited = text;
        if (Object.keys(body).length) state.detail = await api(`/recordings/${r.id}`, { method: 'PATCH', body: JSON.stringify(body) });
        state.editing = false;
        await refresh();
        renderDetail();
        return toast('сохранено');
      }
      case 'revert':
        await api(`/recordings/${r.id}`, { method: 'PATCH', body: JSON.stringify({ revertTranscript: true }) });
        await refresh();
        return renderDetail();
      case 'claude': {
        const { text } = await api(`/claude?ids=${r.id}`);
        return copyText(text, 'скопировано для Claude');
      }
      case 'copy': return copyText(textOf(r));
      case 'reprocess':
        await api(`/recordings/${r.id}/reprocess`, { method: 'POST' });
        toast('распознаю на ПК');
        return refresh();
      case 'delete':
        if (!(await ask('Удалить запись?', 'Аудио и текст удалятся и с телефона.', 'удалить'))) return;
        await api(`/recordings/${r.id}`, { method: 'PATCH', body: JSON.stringify({ deleted: true }) });
        if (player) { player.audio.pause(); player = null; }
        await refresh();
        return go('list');
    }
  } catch (err) {
    toast(`ошибка: ${err.message}`);
  }
});

document.addEventListener('input', async (e) => {
  if (e.target.id !== 'q') return;
  state.query = e.target.value;
  const q = state.query.trim();
  state.found = q ? (await api(`/recordings?q=${encodeURIComponent(q)}`)).recordings : [];
  if (state.query.trim() !== q) return; // уже напечатали дальше
  const layer = $('#search-layer .cards');
  if (layer) layer.innerHTML = state.found.map((r) => cardHtml(r, false)).join('');
});

// ---------- запись ----------
// Бэкенд записи: Python в окне pywebview (sounddevice) или браузерный MediaRecorder.
const recorder = {
  backend: null,
  phase: 'idle', // idle | recording | paused | saving
  startedAt: 0,
  elapsedBefore: 0, // мс до последней паузы
  resumedAt: 0,
  moments: [],
  levels: Array(33).fill(0),
};

const pyApi = () => window.pywebview && window.pywebview.api;

// окно без рамки: свои кнопки «свернуть» / «закрыть» появляются только внутри окна pal
function setupChrome() {
  const api = pyApi();
  if (!api || !api.win_close) return;
  $('#chrome').classList.remove('hidden');
  $('#win-min').onclick = () => api.win_minimize();
  $('#win-close').onclick = () => api.win_close();
  void window.fetch('/local/api/settings').then((r) => r.json()).then((s) => setMeeting(s.meetingRec)).catch(() => {});
}
// звук компа умеет писать только Python, поэтому кнопка митинга — только в окне pal
function setMeeting(on) {
  document.body.classList.toggle('can-meet', !!on && !!pyApi());
}
window.addEventListener('pywebviewready', setupChrome);
setTimeout(setupChrome, 0);

// браузерный запасной вариант
const web = {
  stream: null, rec: null, chunks: [], analyser: null, buf: null,
  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(this.stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.buf = new Float32Array(this.analyser.fftSize);
    src.connect(this.analyser);
    this.chunks = [];
    this.rec = new MediaRecorder(this.stream, { mimeType: 'audio/webm;codecs=opus' });
    this.rec.ondataavailable = (ev) => ev.data.size && this.chunks.push(ev.data);
    this.rec.start(1000);
  },
  pause() { this.rec.pause(); },
  resume() { this.rec.resume(); },
  level() {
    if (!this.analyser) return 0;
    this.analyser.getFloatTimeDomainData(this.buf);
    let sum = 0;
    for (const v of this.buf) sum += v * v;
    const db = 20 * Math.log10(Math.sqrt(sum / this.buf.length) + 1e-9);
    return Math.pow((Math.max(-55, Math.min(0, db)) + 55) / 55, 1.6);
  },
  async stop(save, meta) {
    const done = new Promise((res) => { this.rec.onstop = res; });
    this.rec.stop();
    await done;
    this.stream.getTracks().forEach((t) => t.stop());
    if (!save) return null;
    const fd = new FormData();
    fd.append('meta', JSON.stringify(meta));
    fd.append('audio', new Blob(this.chunks, { type: 'audio/webm' }), 'rec.webm');
    return api('/record', { method: 'POST', body: fd });
  },
};

const py = {
  start: (kind) => pyApi().start(kind),
  pause: () => pyApi().pause(),
  resume: () => pyApi().resume(),
  level: () => pyApi().level(),
  stop: (save, meta) => pyApi().stop(save, meta),
};

function elapsed() {
  if (recorder.phase === 'recording') return recorder.elapsedBefore + (Date.now() - recorder.resumedAt);
  return recorder.elapsedBefore;
}

/** «Точно?» в стиле pal (вместо системного confirm). Enter — да, Esc или клик мимо — нет. */
function ask(title, text, okLabel = 'да') {
  return new Promise((resolve) => {
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<div class="box"><div class="title">${esc(title)}</div><div class="text">${esc(text)}</div>
      <div class="actions"><button class="btn" data-a="no">отмена</button><button class="btn main danger" data-a="yes">${esc(okLabel)}</button></div></div>`;
    const done = (v) => {
      document.removeEventListener('keydown', onKey, true);
      m.remove();
      resolve(v);
    };
    const onKey = (e) => {
      e.stopPropagation(); // пока диалог открыт, клавиши записи (пробел, Enter) не работают
      if (e.key === 'Escape') { e.preventDefault(); done(false); }
      else if (e.key === 'Enter') { e.preventDefault(); done(true); }
    };
    m.addEventListener('click', (e) => {
      if (e.target === m) return done(false);
      const a = e.target.closest('[data-a]');
      if (a) done(a.dataset.a === 'yes');
    });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(m);
  });
}

function paintRec() {
  const rec = $('#rec');
  rec.classList.toggle('hidden', recorder.phase === 'idle');
  rec.classList.toggle('paused', recorder.phase !== 'recording');
  $('#band').classList.toggle('hidden', recorder.phase !== 'idle');
  $('#rec-pause').classList.toggle('hidden', recorder.phase !== 'recording');
  $('#rec-resume').classList.toggle('hidden', recorder.phase === 'recording');
  $('#timer-dot').classList.toggle('blink', recorder.phase === 'paused');
  const m = recorder.moments.length;
  $('#timer').textContent = recorder.phase === 'saving' ? 'сохраняю…' : `${timerHms(elapsed())}${m ? `  ·  момент ×${m}` : ''}`;
}

const DESIGN = [20.4, 33.5, 48.1, 30.6, 56.9, 70, 45.2, 25.1, 36.5, 17.5, 10.2, 16, 29.2, 43.8, 27.7, 52.5, 64.2, 39.4, 23.3, 11.7, 7.3, 13.1, 26.3, 40.8, 59.8, 46.7, 32.1, 51, 35, 19, 27.7, 16, 10.2];
const wave = $('#wave');
wave.innerHTML = DESIGN.map(() => '<i></i>').join('');
function paintWave() {
  const bars = wave.children;
  for (let i = 0; i < bars.length; i++) {
    const v = recorder.levels[i] || 0;
    bars[i].style.height = `${Math.min(70, 5 + v * 1.15 * Math.max(DESIGN[i], 18))}px`;
  }
  const lvl = recorder.levels.slice(-4).reduce((a, b) => a + b, 0) / 4;
  $('.blobs').style.setProperty('--lvl', recorder.phase === 'recording' ? lvl.toFixed(3) : '0');
}

let tick = null;
async function loop() {
  if (recorder.phase === 'recording') {
    try {
      const l = await recorder.backend.level();
      // сглаживание — волна спокойнее (как на телефоне)
      recorder.smooth = (recorder.smooth || 0) * 0.4 + (Number(l) || 0) * 0.6;
      recorder.levels = [...recorder.levels.slice(1), recorder.smooth];
    } catch { /* ignore */ }
  }
  paintWave();
  paintRec();
}

async function startRecording(kind = 'mic') {
  if (recorder.phase !== 'idle') return;
  $('#band-msg').textContent = '';
  recorder.backend = pyApi() ? py : web;
  try {
    const res = await recorder.backend.start(kind);
    if (res && res.error) throw new Error(res.error);
  } catch (err) {
    $('#band-msg').textContent = `запись не началась: ${err.message || err}`;
    return;
  }
  $('#rec-kind').classList.toggle('hidden', kind !== 'meeting');
  recorder.phase = 'recording';
  recorder.startedAt = Date.now();
  recorder.resumedAt = Date.now();
  recorder.elapsedBefore = 0;
  recorder.moments = [];
  recorder.levels = Array(33).fill(0);
  recorder.smooth = 0;
  tick = setInterval(loop, 90);
  paintRec();
}

function pauseRecording() {
  if (recorder.phase !== 'recording') return;
  recorder.backend.pause();
  recorder.elapsedBefore = elapsed();
  recorder.phase = 'paused';
  paintRec();
}

function resumeRecording() {
  if (recorder.phase !== 'paused') return;
  recorder.backend.resume();
  recorder.resumedAt = Date.now();
  recorder.phase = 'recording';
  paintRec();
}

function markMoment() {
  if (recorder.phase !== 'recording' && recorder.phase !== 'paused') return;
  recorder.moments.push(Math.round(elapsed() / 100) / 10);
  wave.classList.add('flash');
  setTimeout(() => wave.classList.remove('flash'), 250);
  paintRec();
}

async function finishRecording(save) {
  if (recorder.phase !== 'recording' && recorder.phase !== 'paused') return;
  if (!save && !(await ask('Выбросить запись?', 'Она не сохранится.', 'выбросить'))) return;
  if (recorder.phase !== 'recording' && recorder.phase !== 'paused') return;
  const durationSec = elapsed() / 1000;
  recorder.phase = 'saving';
  paintRec();
  try {
    const rec = await recorder.backend.stop(save, { createdAt: recorder.startedAt, durationSec, moments: recorder.moments });
    if (rec && rec.error) throw new Error(rec.error);
    if (rec && rec.skipped) toast('короче 5 секунд — не сохранено');
    if (save && rec && rec.id) {
      await refresh();
      go('detail', rec.id);
    }
  } catch (err) {
    toast(`не удалось сохранить: ${err.message || err}`);
  } finally {
    clearInterval(tick);
    recorder.phase = 'idle';
    recorder.levels = Array(33).fill(0);
    paintWave();
    paintRec();
  }
}

$('#mic').onclick = () => startRecording();
$('#meet').onclick = () => startRecording('meeting');
$('#rec-pause').onclick = pauseRecording;
$('#rec-resume').onclick = resumeRecording;
$('#rec-save').onclick = () => finishRecording(true);
$('#rec-discard').onclick = () => finishRecording(false);
wave.onclick = markMoment;

document.addEventListener('change', async (e) => {
  if (e.target.id !== 'dev-name' || !e.target.value.trim()) return;
  try {
    await api('/settings', { method: 'PUT', body: JSON.stringify({ deviceName: e.target.value.trim() }) });
    toast('имя сохранено');
  } catch (err) { toast(`ошибка: ${err.message}`); }
});

document.addEventListener('keydown', (e) => {
  if (capturingHotkey) return void onHotkeyCapture(e);
  const typing = ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
  if (recorder.phase !== 'idle') {
    if (e.code === 'Space') { e.preventDefault(); recorder.phase === 'recording' ? pauseRecording() : resumeRecording(); }
    else if (e.key === 'Enter') { e.preventDefault(); finishRecording(true); }
    else if (e.key.toLowerCase() === 'm' || e.key.toLowerCase() === 'ь') markMoment();
    else if (e.key === 'Escape') finishRecording(false);
    return;
  }
  if (e.ctrlKey && e.key.toLowerCase() === 'f' || e.ctrlKey && e.key.toLowerCase() === 'а') {
    e.preventDefault();
    if (state.view !== 'list') go('list');
    state.searching = true;
    return renderList();
  }
  if (typing) {
    if (e.key === 'Escape' && state.searching) { state.searching = false; state.query = ''; renderList(); }
    return;
  }
  if (e.code === 'Space') { e.preventDefault(); startRecording(); }
  else if (e.key === 'Escape') {
    if (state.selected) { state.selected = null; renderList(); }
    else if (state.searching) { state.searching = false; renderList(); }
    else if (state.view !== 'list') go('list');
  }
});

function updHint(u) {
  if (!u) return '';
  const v = u.current?.sha ? `версия ${u.current.sha.slice(0, 7)}` : 'версия неизвестна';
  return [u.dev ? 'этот ПК обновляется через git' : v, u.dev ? '' : u.state].filter(Boolean).join(' · ');
}

// ---------- обновление pal: только предлагаем, ставит кнопка ----------
async function checkUpdate() {
  let u = {};
  try { u = await api('/update'); } catch { return; }
  state.update = u;
  let b = $('#upd-banner');
  if (!u.available && !u.busy) { if (b) b.remove(); return; }
  if (!b) {
    b = document.createElement('div');
    b.id = 'upd-banner';
    b.className = 'pill upd-banner';
    document.body.appendChild(b);
  }
  b.innerHTML = u.busy ? 'обновляю… pal перезапустится сам'
    : `есть обновление pal <button class="btn main" data-act="update-install">обновить</button>`;
}

async function installUpdate() {
  await api('/update/install', { method: 'POST' });
  $('#upd-banner').textContent = 'обновляю… pal перезапустится сам';
  // сервер закроется и запустится уже новой версией — ждём и перезагружаем окно
  let down = false;
  for (let i = 0; i < 300; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const ok = await fetch('/health').then((r) => r.ok).catch(() => false);
    if (!ok) down = true;
    else if (down) return location.reload();
  }
}

// ---------- старт ----------
render();
void refresh().then(render);
setInterval(refresh, 3000);
void checkUpdate();
setInterval(checkUpdate, 60000);

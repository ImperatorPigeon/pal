// Бар быстрой записи. Звук пишет Python (window.pywebview.api — как в окне pal), здесь только интерфейс.
const $ = (s) => document.querySelector(s);
const pad = (n) => String(n).padStart(2, '0');
const timerHms = (ms) => { const s = Math.floor(ms / 1000); return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`; };

// высоты полосок волны из макета (35px — самая высокая)
const MAXH = 35;
const DESIGN = [13.4, 22, 31.6, 20.1, 37.4, 46, 29.7, 16.3, 24, 11.5, 6.7, 10.5, 19.2, 28.8, 18.2, 34.5, 42.2, 25.9, 15.3, 7.7, 4.8, 8.6, 17.3, 26.8, 39.3, 30.7, 21.1, 33.5, 23, 12.7, 18.2, 10.5, 6.7]
  .map((h) => (h * MAXH) / 46);
const st = { phase: 'starting', startedAt: Date.now(), elapsedBefore: 0, resumedAt: Date.now(), moments: [], levels: Array(33).fill(0), msg: '' };
const api = () => window.pywebview && window.pywebview.api;

const wave = $('#wave');
wave.innerHTML = DESIGN.map(() => '<i></i>').join('');

function elapsed() {
  return st.phase === 'recording' ? st.elapsedBefore + (Date.now() - st.resumedAt) : st.elapsedBefore;
}

function paint() {
  const bars = wave.children;
  for (let i = 0; i < bars.length; i++) {
    const v = st.levels[i] || 0;
    bars[i].style.height = `${Math.min(MAXH, 3 + v * Math.max(DESIGN[i] * 1.25, 10))}px`;
  }
  const lvl = st.levels.slice(-4).reduce((a, b) => a + b, 0) / 4;
  $('.blobs').style.setProperty('--lvl', st.phase === 'recording' ? lvl.toFixed(3) : '0');
  $('#bar').classList.toggle('paused', st.phase !== 'recording');
  $('#pause').classList.toggle('hidden', st.phase === 'paused');
  $('#resume').classList.toggle('hidden', st.phase !== 'paused');
  $('#dot').classList.toggle('blink', st.phase === 'paused');
  const m = st.moments.length;
  $('#timer').textContent = st.msg || `${timerHms(elapsed())}${m ? ` · момент ×${m}` : st.kind === 'meeting' ? ' · митинг' : ''}`;
}

async function loop() {
  if (st.phase === 'recording') {
    try { st.levels = [...st.levels.slice(1), Number(await api().level()) || 0]; } catch { /* ignore */ }
  }
  paint();
}

function togglePause() {
  if (st.phase === 'recording') {
    api().pause();
    st.elapsedBefore = elapsed();
    st.phase = 'paused';
  } else if (st.phase === 'paused') {
    api().resume();
    st.resumedAt = Date.now();
    st.phase = 'recording';
  }
  paint();
}

function markMoment() {
  if (st.phase !== 'recording' && st.phase !== 'paused') return;
  st.moments.push(Math.round(elapsed() / 100) / 10);
  wave.classList.add('flash');
  setTimeout(() => wave.classList.remove('flash'), 250);
  paint();
}

function close(delay = 0) {
  setTimeout(() => {
    $('#bar').classList.add('closing');
    setTimeout(async () => {
      await api().close(); // бар прячется и ждёт следующего нажатия (или закрывается совсем)
      st.phase = 'idle';
    }, 160);
  }, delay);
}

async function finish(save) {
  if (st.phase !== 'recording' && st.phase !== 'paused') return;
  const durationSec = elapsed() / 1000;
  st.phase = 'saving';
  st.msg = save ? 'сохраняю…' : 'выброшено';
  paint();
  try {
    const res = await api().stop(save, { createdAt: st.startedAt, durationSec, moments: st.moments });
    if (res && res.error) throw new Error(res.error);
    st.msg = res && res.skipped ? 'короче 5 с' : save ? 'сохранено' : 'выброшено';
    paint();
    close(450);
  } catch (err) {
    st.msg = String(err.message || err).slice(0, 60);
    paint();
    close(3500);
  }
}

window.palToggle = () => finish(true); // горячая клавиша нажата ещё раз

$('#pause').onclick = togglePause;
$('#resume').onclick = togglePause;
$('#discard').onclick = () => finish(false); // сохранить — горячей клавишей ещё раз или Enter
wave.onclick = markMoment;

// если по бару кликнули, он получает клавиатуру: пробел — пауза, Enter — сохранить, M — момент, Esc — выбросить
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space') { e.preventDefault(); togglePause(); }
  else if (e.key === 'Enter') finish(true);
  else if (e.code === 'KeyM') markMoment();
  else if (e.key === 'Escape') finish(false);
});

// запись началась (сразу при запуске бара или по горячей клавише, когда бар ждал в фоне)
function begin(info) {
  const bar = $('#bar');
  bar.classList.remove('closing');
  bar.style.animation = 'none';
  void bar.offsetHeight; // заново проиграть появление
  bar.style.animation = '';
  Object.assign(st, { elapsedBefore: 0, moments: [], levels: Array(33).fill(0), msg: '', kind: info.kind });
  if (info.error) {
    st.phase = 'error';
    st.msg = String(info.error).slice(0, 60);
    paint();
    close(3500);
    return;
  }
  st.startedAt = info.startedAt;
  st.resumedAt = info.startedAt;
  st.phase = 'recording';
  paint();
}
window.palBegin = begin;

let started = false;
async function init() {
  if (started || !api() || !api().info) return;
  started = true;
  setInterval(() => { if (st.phase !== 'idle') loop(); }, 90);
  const info = await api().info();
  if (info.active) begin(info);
  else st.phase = 'idle'; // запущен заранее — ждём горячую клавишу
}

window.addEventListener('pywebviewready', init);
init();
paint();

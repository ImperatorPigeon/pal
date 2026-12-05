// Заголовок, пункты и цитата без ИИ (SPEC: «Обработка текста», фаза 2). Работает мгновенно, офлайн.
// Тот же алгоритм на ноуте: server/pal_server/extract.py — меняешь здесь, поменяй и там.
import type { Quote, Segment } from '../data/types';

// ---------- стемминг (Snowball для русского) ----------

const byLen = (a: string[]) => [...a].sort((x, y) => y.length - x.length);
const PERF1 = byLen(['в', 'вши', 'вшись']);
const PERF2 = byLen(['ив', 'ивши', 'ившись', 'ыв', 'ывши', 'ывшись']);
const REFL = byLen(['ся', 'сь']);
const ADJ = byLen([
  'ее', 'ие', 'ые', 'ое', 'ими', 'ыми', 'ей', 'ий', 'ый', 'ой', 'ем', 'им', 'ым', 'ом',
  'его', 'ого', 'ему', 'ому', 'их', 'ых', 'ую', 'юю', 'ая', 'яя', 'ою', 'ею',
]);
const PART1 = byLen(['ем', 'нн', 'вш', 'ющ', 'щ']);
const PART2 = byLen(['ивш', 'ывш', 'ующ']);
const VERB1 = byLen(['ла', 'на', 'ете', 'йте', 'ли', 'й', 'л', 'ем', 'н', 'ло', 'но', 'ет', 'ют', 'ны', 'ть', 'ешь', 'нно']);
const VERB2 = byLen([
  'ила', 'ыла', 'ена', 'ейте', 'уйте', 'ите', 'или', 'ыли', 'ей', 'уй', 'ил', 'ыл', 'им', 'ым', 'ен',
  'ило', 'ыло', 'ено', 'ят', 'ует', 'уют', 'ит', 'ыт', 'ены', 'ить', 'ыть', 'ишь', 'ую', 'ю',
]);
const NOUN = byLen([
  'а', 'ев', 'ов', 'ие', 'ье', 'е', 'иями', 'ями', 'ами', 'еи', 'ии', 'и', 'ией', 'ей', 'ой', 'ий', 'й',
  'иям', 'ям', 'ием', 'ем', 'ам', 'ом', 'о', 'у', 'ах', 'иях', 'ях', 'ы', 'ь', 'ию', 'ью', 'ю', 'ия', 'ья', 'я',
]);
const DERIV = byLen(['ост', 'ость']);
const SUPER = byLen(['ейш', 'ейше']);
const VOWELS = 'аеиоуыэюя';

function cutAny(s: string, list: string[]): string | null {
  for (const suf of list) if (s.endsWith(suf)) return s.slice(0, s.length - suf.length);
  return null;
}

/** Окончания группы 1 снимаются, только если перед ними «а» или «я». */
function cutGrouped(s: string, g1: string[], g2: string[]): string | null {
  let best = '';
  let first = false;
  for (const suf of g1) if (s.endsWith(suf) && suf.length > best.length) [best, first] = [suf, true];
  for (const suf of g2) if (s.endsWith(suf) && suf.length > best.length) [best, first] = [suf, false];
  if (!best) return null;
  const rest = s.slice(0, s.length - best.length);
  if (first && !(rest.endsWith('а') || rest.endsWith('я'))) return null;
  return rest;
}

function regionStart(w: string, from: number): number {
  // R1/R2: позиция после первой согласной, идущей за гласной
  for (let i = from + 1; i < w.length; i++) {
    if (!VOWELS.includes(w[i]) && VOWELS.includes(w[i - 1])) return i + 1;
  }
  return w.length;
}

export function stem(word: string): string {
  const w = word.toLowerCase().replace(/ё/g, 'е');
  let rvStart = -1;
  for (let i = 0; i < w.length; i++) if (VOWELS.includes(w[i])) { rvStart = i + 1; break; }
  if (rvStart < 0) return w;
  const r2 = regionStart(w, regionStart(w, 0) - 1);
  const pre = w.slice(0, rvStart);
  let rv = w.slice(rvStart);

  const perf = cutGrouped(rv, PERF1, PERF2);
  if (perf !== null) rv = perf;
  else {
    rv = cutAny(rv, REFL) ?? rv;
    const adj = cutAny(rv, ADJ);
    if (adj !== null) rv = cutGrouped(adj, PART1, PART2) ?? adj;
    else rv = cutGrouped(rv, VERB1, VERB2) ?? cutAny(rv, NOUN) ?? rv;
  }
  if (rv.endsWith('и')) rv = rv.slice(0, -1);
  for (const suf of DERIV) {
    if (rv.endsWith(suf) && rvStart + rv.length - suf.length >= r2) { rv = rv.slice(0, -suf.length); break; }
  }
  if (rv.endsWith('нн')) rv = rv.slice(0, -1);
  else {
    const sup = cutAny(rv, SUPER);
    if (sup !== null) rv = sup.endsWith('нн') ? sup.slice(0, -1) : sup;
    else if (rv.endsWith('ь')) rv = rv.slice(0, -1);
  }
  return pre + rv;
}

// ---------- слова ----------

// служебные слова, местоимения, слова-паразиты, частые глаголы и наречия устной речи, мат
const STOP = new Set(
  `а без более бы был была были было быть в вам вас ведь весь во вот впрочем все всё всего всех всю вы где да даже для до
  его ее её ей ему если есть еще ещё же за здесь и из или им их к как какая какие какой когда кто ли либо между меня мне
  много может мой моя мы на над надо наш не него нее неё нет ни них но ну о об однако он она они оно от очень по под при
  про раз с сам себе себя со так также такой там те тем то того тоже той только том тот ту ты у уж уже хоть чего чем через
  что чтобы чуть эта эти это этого этой этом этот эту я тут тебе тебя теперь потом поэтому потому почему зачем вообще
  вроде типа короче значит например кстати просто прям прямо реально щас сейчас ладно окей вообщем впринципе принципе
  итак ага угу эм э ээ ммм хм блин блядь бля блять нахуй хуй хуйня хуйни хуйню хуево хуёво пиздец пизда ебать ебаный
  ебаная ебучий нахер херня херни фигня какойто какаято чтото ктото гдето когдато както всегда никогда иногда опять снова
  еще вот-вот как-то что-то кто-то где-то какой-то какая-то какие-то чем-то где нибудь будет будут буду было есть быть
  был стал стала стало сказать говорю говорит сказал сказала знаю знает знать думаю думать хочу хочет хотел хотела
  могу может можно нужно надо нельзя делать сделать делаю есть будто либо пока всё-таки всетаки хотя зато тоже также
  своей свой своя свои своих своим мою мои моих моим твой твоя тебе нам нас ним ней нему них ими ним этим этих эту
  такие такая такое такую таких тогда сюда туда оттуда отсюда здесь там тут вон ой ах ох ну-ка штука штуки вещь вещи
  хорошо нормально конечно наверное наверно возможно действительно точно совсем немного немножко немножечко чуть-чуть
  особо особенно скажем допустим получается получилось выглядит смысле плане целом общем вообще-то вроде-бы
  первый второй один два три раз разы ещё-то больше меньше лучше хуже самое самый самая самые`
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.replace(/ё/g, 'е')),
);

const WORD = /[а-яёa-z0-9]+(?:-[а-яёa-z0-9]+)*/gi;

type Token = { word: string; pos: number; stem: string; content: boolean };

function tokens(text: string, offset = 0): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(WORD)) {
    const word = m[0].toLowerCase().replace(/ё/g, 'е');
    const content = word.length >= 3 && !STOP.has(word) && !/^\d+$/.test(word);
    out.push({ word, pos: offset + (m.index ?? 0), stem: stem(word), content });
  }
  return out;
}

/** Насколько слово похоже на существительное (без морфологического словаря — по окончанию). */
function nounWeight(w: string): number {
  if (/(ость|ние|ание|ение|тие|ция|сия|изм|ист|ник|тель)$/.test(w)) return 1;
  if (/(ый|ий|ой|ая|яя|ое|ее|ые|ых|ого|его|ому|ему|ыми|ими|ую|юю|ним|шим|ким|ым)$/.test(w)) return 0.3;
  if (/(ться|тся|ть|ешь|ете|ают|яют|ают|ует|ает|яет|еет|ют|ят|ит|ите|ишь|ла|ли|ло|лся|лась|лись|ал|ял|ил|ел|ыл|ул)$/.test(w)) return 0.35;
  if (/(но|ко|шо|чно|ьно|стро|рого)$/.test(w)) return 0.4;
  return 1;
}

// ---------- предложения ----------

type Sentence = { text: string; start: number; end: number; toks: Token[] };

// где можно резать длинную фразу без знаков препинания
const BREAK = new Set([
  'ну', 'вот', 'так', 'а', 'но', 'поэтому', 'потому', 'кстати', 'короче', 'хотя', 'зато', 'однако',
  'я', 'мне', 'если', 'когда',
]);
const MAX_WORDS = 28;
const LONG = 35;

function sentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  for (const m of text.matchAll(/[^.!?…\n]+[.!?…]*/g)) {
    const start = m.index ?? 0;
    const raw = m[0];
    const toks = tokens(raw, start);
    if (!toks.length) continue;
    if (toks.length <= LONG) {
      out.push({ text: raw.trim(), start, end: start + raw.length, toks });
      continue;
    }
    // длинный кусок без точек (так бывает у распознавания) — режем на фразы по словам-связкам
    let from = 0;
    for (let i = 1; i <= toks.length; i++) {
      const len = i - from;
      const cut = i === toks.length || (len >= 12 && BREAK.has(toks[i].word)) || len >= MAX_WORDS;
      if (!cut) continue;
      const s = toks[from].pos;
      const e = i === toks.length ? start + raw.length : toks[i].pos;
      out.push({ text: text.slice(s, e).trim(), start: s, end: e, toks: toks.slice(from, i) });
      from = i;
    }
  }
  return out;
}

const LEAD = /^(?:(?:ну|вот|так|короче|значит|типа|это самое|а|и|но|в общем|кстати)[\s,]+)+/i;

/** Красивый вид фразы: без «ну, вот,» в начале, с заглавной буквы. */
function tidy(s: string, maxWords = 30): string {
  let t = s.replace(/\s+/g, ' ').trim().replace(LEAD, '').replace(/^[,;:—–-]\s*/, '');
  const words = t.split(' ');
  if (words.length > maxWords) t = words.slice(0, maxWords - 5).join(' ').replace(/[,;:—–-]+$/, '') + '…';
  return t ? t[0].toUpperCase() + t.slice(1) : t;
}

// ---------- TextRank ----------

function textRank(sents: Sentence[]): number[] {
  const n = sents.length;
  const sets = sents.map((s) => new Set(s.toks.filter((t) => t.content).map((t) => t.stem)));
  const w: number[][] = sets.map(() => Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      let common = 0;
      for (const x of sets[i]) if (sets[j].has(x)) common++;
      if (!common) continue;
      const v = common / (Math.log(sets[i].size + 1) + Math.log(sets[j].size + 1));
      w[i][j] = w[j][i] = v;
    }
  }
  const out = w.map((row) => row.reduce((a, b) => a + b, 0));
  let score = Array(n).fill(1);
  for (let it = 0; it < 40; it++) {
    score = score.map((_, i) => {
      let sum = 0;
      for (let j = 0; j < n; j++) if (w[j][i] && out[j]) sum += (w[j][i] / out[j]) * score[j];
      return 0.15 + 0.85 * sum;
    });
  }
  // чуть-чуть в пользу содержательных фраз: без этого короткие «ну да» могут всплыть
  return score.map((s, i) => s * Math.min(1, sets[i].size / 4));
}

// ---------- заголовок ----------

function makeTitle(sents: Sentence[], rank: number[]): string {
  type Stat = { count: number; first: number; forms: Map<string, number>; sents: Set<number> };
  const stat = new Map<string, Stat>();
  let order = 0;
  sents.forEach((s, i) => {
    for (const t of s.toks) {
      // только то, что похоже на существительное
      if (!t.content || t.word.length < 4 || nounWeight(t.word) < 1) continue;
      const st = stat.get(t.stem) ?? { count: 0, first: order++, forms: new Map(), sents: new Set() };
      st.count++;
      st.sents.add(i);
      st.forms.set(t.word, (st.forms.get(t.word) ?? 0) + 1);
      stat.set(t.stem, st);
    }
  });
  const ranked = [...stat.values()].sort((a, b) => b.count - a.count || a.first - b.first);
  const repeated = ranked.filter((s) => s.count >= 2);
  let pick: Stat[];
  if (repeated.length) pick = repeated.slice(0, 3);
  else {
    // ничего не повторяется — берём слова из главной (по TextRank) фразы
    const best = rank.indexOf(Math.max(...rank));
    pick = ranked.filter((s) => s.sents.has(best)).slice(0, 2);
  }
  if (!pick.length) return '';
  const words = pick
    .sort((a, b) => a.first - b.first)
    .map((s) => [...s.forms.entries()].sort((a, b) => a[0].length - b[0].length || b[1] - a[1])[0][0]);
  const joined = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} и ${words[words.length - 1]}`;
  return joined[0].toUpperCase() + joined.slice(1);
}

// ---------- цитата ----------

const L = '(?:^|[^а-яё])';
const R = '(?![а-яё])';
const MARKERS = new RegExp(
  L +
    '(я хочу|хочу|хотелось бы|я понял|я поняла|понял|поняла|мне кажется|надо|нужно|бесит|меня бесит|может,? сделаю|' +
    'я думаю|я считаю|считаю|я решил|я решила|решила|решил|мне нравится|нравится|мне не нравится|я боюсь|боюсь|' +
    'я рада|я рад|устала|устал|важно|главное|мечтаю|я поняла|я заметила|я заметил|я поняла что)' +
    R,
);
const FIRST_PERSON = new RegExp(L + '(я|мне|меня|мной|мой|моя|мое|мои|моих|моим)' + R);

function sentenceAt(sents: Sentence[], pos: number): number {
  for (let i = 0; i < sents.length; i++) if (pos < sents[i].end) return i;
  return sents.length - 1;
}

/** Позиция в тексте для секунды записи: по словам распознавания, иначе пропорционально. */
function posForTime(text: string, segments: Segment[], duration: number, sec: number): number {
  const lower = text.toLowerCase();
  const marks: { pos: number; start: number }[] = [];
  let cursor = 0;
  for (const seg of segments) {
    const t = seg.text.trim().toLowerCase();
    if (!t) continue;
    const at = lower.indexOf(t, cursor);
    if (at < 0) continue;
    marks.push({ pos: at, start: seg.start });
    cursor = at + t.length;
  }
  if (marks.length >= Math.max(3, segments.length / 2)) {
    let pos = 0;
    for (const m of marks) if (m.start <= sec) pos = m.pos;
    return pos;
  }
  return duration > 0 ? Math.floor((text.length * Math.min(sec, duration)) / duration) : 0;
}

// ---------- всё вместе ----------

export type Extras = { title: string; bullets: string[]; quotes: Quote[] };

export function extractExtras(input: { text: string; segments: Segment[]; moments: number[]; durationSec: number }): Extras {
  const text = input.text.trim();
  const sents = sentences(text);
  if (!sents.length) return { title: '', bullets: [], quotes: [] };
  const rank = textRank(sents);

  // цитата 1: фразы, где я нажала «момент» (нажимают чуть позже сказанного — отступаем на секунду)
  const used = new Set<number>();
  const quotes: Quote[] = [];
  for (const sec of input.moments) {
    const i = sentenceAt(sents, posForTime(text, input.segments, input.durationSec, Math.max(0, sec - 1)));
    if (used.has(i)) continue;
    used.add(i);
    quotes.push({ text: tidy(sents[i].text, 40), pinned: false, source: 'moment' });
  }
  // цитата 2: от первого лица с маркерами, 8–30 слов, с высоким TextRank
  if (!quotes.length) {
    let best = -1;
    let bestScore = 0;
    for (let i = 0; i < sents.length; i++) {
      const n = sents[i].toks.length;
      if (n < 8 || n > 30) continue;
      const low = sents[i].text.toLowerCase().replace(/ё/g, 'е');
      const marker = MARKERS.test(low);
      const me = FIRST_PERSON.test(low);
      if (!marker && !me) continue;
      const sc = rank[i] * (marker ? 2 : 1) * (me ? 1.3 : 1);
      if (sc > bestScore) [best, bestScore] = [i, sc];
    }
    if (best >= 0) {
      used.add(best);
      quotes.push({ text: tidy(sents[best].text, 40), pinned: false, source: 'textrank' });
    }
  }

  // пункты: топ 2–4 по TextRank, в исходном порядке, без цитаты
  let bullets: string[] = [];
  if (sents.length >= 3) {
    const k = Math.max(2, Math.min(4, Math.round(sents.length / 4)));
    bullets = sents
      .map((s, i) => ({ i, r: rank[i], n: s.toks.filter((t) => t.content).length }))
      .filter((x) => !used.has(x.i) && x.n >= 3)
      .sort((a, b) => b.r - a.r)
      .slice(0, k)
      .sort((a, b) => a.i - b.i)
      .map((x) => tidy(sents[x.i].text));
  }

  return { title: makeTitle(sents, rank), bullets, quotes };
}

"""Заголовок, пункты и цитата без ИИ (SPEC: «Обработка текста», фаза 2).

Копия алгоритма телефона: app/src/lib/extract.ts — меняешь здесь, поменяй и там.
"""
from __future__ import annotations

import json
import math
import re
from typing import Any

# ---------- стемминг (Snowball для русского) ----------


def _by_len(a: list[str]) -> list[str]:
    return sorted(a, key=len, reverse=True)


PERF1 = _by_len(["в", "вши", "вшись"])
PERF2 = _by_len(["ив", "ивши", "ившись", "ыв", "ывши", "ывшись"])
REFL = _by_len(["ся", "сь"])
ADJ = _by_len(
    "ее ие ые ое ими ыми ей ий ый ой ем им ым ом его ого ему ому их ых ую юю ая яя ою ею".split()
)
PART1 = _by_len(["ем", "нн", "вш", "ющ", "щ"])
PART2 = _by_len(["ивш", "ывш", "ующ"])
VERB1 = _by_len("ла на ете йте ли й л ем н ло но ет ют ны ть ешь нно".split())
VERB2 = _by_len(
    "ила ыла ена ейте уйте ите или ыли ей уй ил ыл им ым ен ило ыло ено ят ует уют ит ыт ены ить ыть ишь ую ю".split()
)
NOUN = _by_len(
    "а ев ов ие ье е иями ями ами еи ии и ией ей ой ий й иям ям ием ем ам ом о у ах иях ях ы ь ию ью ю ия ья я".split()
)
DERIV = _by_len(["ост", "ость"])
SUPER = _by_len(["ейш", "ейше"])
VOWELS = "аеиоуыэюя"


def _cut_any(s: str, lst: list[str]) -> str | None:
    for suf in lst:
        if s.endswith(suf):
            return s[: len(s) - len(suf)]
    return None


def _cut_grouped(s: str, g1: list[str], g2: list[str]) -> str | None:
    best, first = "", False
    for suf in g1:
        if s.endswith(suf) and len(suf) > len(best):
            best, first = suf, True
    for suf in g2:
        if s.endswith(suf) and len(suf) > len(best):
            best, first = suf, False
    if not best:
        return None
    rest = s[: len(s) - len(best)]
    if first and not (rest.endswith("а") or rest.endswith("я")):
        return None
    return rest


def _region_start(w: str, frm: int) -> int:
    for i in range(frm + 1, len(w)):
        if w[i] not in VOWELS and w[i - 1] in VOWELS:
            return i + 1
    return len(w)


def stem(word: str) -> str:
    w = word.lower().replace("ё", "е")
    rv_start = next((i + 1 for i, ch in enumerate(w) if ch in VOWELS), -1)
    if rv_start < 0:
        return w
    r2 = _region_start(w, _region_start(w, 0) - 1)
    pre, rv = w[:rv_start], w[rv_start:]

    perf = _cut_grouped(rv, PERF1, PERF2)
    if perf is not None:
        rv = perf
    else:
        r = _cut_any(rv, REFL)
        rv = rv if r is None else r
        adj = _cut_any(rv, ADJ)
        if adj is not None:
            p = _cut_grouped(adj, PART1, PART2)
            rv = adj if p is None else p
        else:
            v = _cut_grouped(rv, VERB1, VERB2)
            if v is not None:
                rv = v
            else:
                nn = _cut_any(rv, NOUN)
                rv = rv if nn is None else nn
    if rv.endswith("и"):
        rv = rv[:-1]
    for suf in DERIV:
        if rv.endswith(suf) and rv_start + len(rv) - len(suf) >= r2:
            rv = rv[: -len(suf)]
            break
    if rv.endswith("нн"):
        rv = rv[:-1]
    else:
        sup = _cut_any(rv, SUPER)
        if sup is not None:
            rv = sup[:-1] if sup.endswith("нн") else sup
        elif rv.endswith("ь"):
            rv = rv[:-1]
    return pre + rv


# ---------- слова ----------

STOP = {
    w.replace("ё", "е")
    for w in """
  а без более бы был была были было быть в вам вас ведь весь во вот впрочем все всё всего всех всю вы где да даже для до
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
  первый второй один два три раз разы ещё-то больше меньше лучше хуже самое самый самая самые""".split()
}

WORD = re.compile(r"[а-яёa-z0-9]+(?:-[а-яёa-z0-9]+)*", re.IGNORECASE)


class Token:
    __slots__ = ("word", "pos", "stem", "content")

    def __init__(self, word: str, pos: int):
        self.word = word
        self.pos = pos
        self.stem = stem(word)
        self.content = len(word) >= 3 and word not in STOP and not word.isdigit()


def tokens(text: str, offset: int = 0) -> list[Token]:
    return [Token(m.group(0).lower().replace("ё", "е"), offset + m.start()) for m in WORD.finditer(text)]


def noun_weight(w: str) -> float:
    if re.search(r"(ость|ние|ание|ение|тие|ция|сия|изм|ист|ник|тель)$", w):
        return 1
    if re.search(r"(ый|ий|ой|ая|яя|ое|ее|ые|ых|ого|его|ому|ему|ыми|ими|ую|юю|ним|шим|ким|ым)$", w):
        return 0.3
    if re.search(r"(ться|тся|ть|ешь|ете|ают|яют|ают|ует|ает|яет|еет|ют|ят|ит|ите|ишь|ла|ли|ло|лся|лась|лись|ал|ял|ил|ел|ыл|ул)$", w):
        return 0.35
    if re.search(r"(но|ко|шо|чно|ьно|стро|рого)$", w):
        return 0.4
    return 1


# ---------- предложения ----------

BREAK = {
    "ну", "вот", "так", "а", "но", "поэтому", "потому", "кстати", "короче", "хотя", "зато", "однако",
    "я", "мне", "если", "когда",
}
MAX_WORDS = 28
LONG = 35


class Sentence:
    __slots__ = ("text", "start", "end", "toks")

    def __init__(self, text: str, start: int, end: int, toks: list[Token]):
        self.text, self.start, self.end, self.toks = text, start, end, toks


def sentences(text: str) -> list[Sentence]:
    out: list[Sentence] = []
    for m in re.finditer(r"[^.!?…\n]+[.!?…]*", text):
        start, raw = m.start(), m.group(0)
        toks = tokens(raw, start)
        if not toks:
            continue
        if len(toks) <= LONG:
            out.append(Sentence(raw.strip(), start, start + len(raw), toks))
            continue
        frm = 0
        for i in range(1, len(toks) + 1):
            ln = i - frm
            cut = i == len(toks) or (ln >= 12 and toks[i].word in BREAK) or ln >= MAX_WORDS
            if not cut:
                continue
            s = toks[frm].pos
            e = start + len(raw) if i == len(toks) else toks[i].pos
            out.append(Sentence(text[s:e].strip(), s, e, toks[frm:i]))
            frm = i
    return out


LEAD = re.compile(r"^(?:(?:ну|вот|так|короче|значит|типа|это самое|а|и|но|в общем|кстати)[\s,]+)+", re.IGNORECASE)


def tidy(s: str, max_words: int = 30) -> str:
    t = LEAD.sub("", re.sub(r"\s+", " ", s).strip())
    t = re.sub(r"^[,;:—–-]\s*", "", t)
    words = t.split(" ")
    if len(words) > max_words:
        t = re.sub(r"[,;:—–-]+$", "", " ".join(words[: max_words - 5])) + "…"
    return t[0].upper() + t[1:] if t else t


# ---------- TextRank ----------


def text_rank(sents: list[Sentence]) -> list[float]:
    n = len(sents)
    sets = [{t.stem for t in s.toks if t.content} for s in sents]
    w = [[0.0] * n for _ in range(n)]
    for i in range(n):
        for j in range(i + 1, n):
            common = len(sets[i] & sets[j])
            if not common:
                continue
            v = common / (math.log(len(sets[i]) + 1) + math.log(len(sets[j]) + 1))
            w[i][j] = w[j][i] = v
    out = [sum(row) for row in w]
    score = [1.0] * n
    for _ in range(40):
        score = [
            0.15 + 0.85 * sum((w[j][i] / out[j]) * score[j] for j in range(n) if w[j][i] and out[j])
            for i in range(n)
        ]
    return [s * min(1, len(sets[i]) / 4) for i, s in enumerate(score)]


# ---------- заголовок ----------


def make_title(sents: list[Sentence], rank: list[float]) -> str:
    stat: dict[str, dict[str, Any]] = {}
    for i, s in enumerate(sents):
        for t in s.toks:
            # только то, что похоже на существительное
            if not t.content or len(t.word) < 4 or noun_weight(t.word) < 1:
                continue
            st = stat.get(t.stem)
            if st is None:
                st = stat[t.stem] = {"count": 0, "first": len(stat), "forms": {}, "sents": set()}
            st["count"] += 1
            st["sents"].add(i)
            st["forms"][t.word] = st["forms"].get(t.word, 0) + 1
    ranked = sorted(stat.values(), key=lambda a: (-a["count"], a["first"]))
    repeated = [s for s in ranked if s["count"] >= 2]
    if repeated:
        pick = repeated[:3]
    else:
        # ничего не повторяется — берём слова из главной (по TextRank) фразы
        best = rank.index(max(rank))
        pick = [s for s in ranked if best in s["sents"]][:2]
    if not pick:
        return ""
    pick.sort(key=lambda a: a["first"])
    words = [sorted(s["forms"].items(), key=lambda f: (len(f[0]), -f[1]))[0][0] for s in pick]
    joined = words[0] if len(words) == 1 else f"{', '.join(words[:-1])} и {words[-1]}"
    return joined[0].upper() + joined[1:]


# ---------- цитата ----------

_L, _R = r"(?:^|[^а-яё])", r"(?![а-яё])"
MARKERS = re.compile(
    _L
    + r"(я хочу|хочу|хотелось бы|я понял|я поняла|понял|поняла|мне кажется|надо|нужно|бесит|меня бесит|может,? сделаю|"
    r"я думаю|я считаю|считаю|я решил|я решила|решила|решил|мне нравится|нравится|мне не нравится|я боюсь|боюсь|"
    r"я рада|я рад|устала|устал|важно|главное|мечтаю|я поняла|я заметила|я заметил|я поняла что)"
    + _R
)
FIRST_PERSON = re.compile(_L + r"(я|мне|меня|мной|мой|моя|мое|мои|моих|моим)" + _R)


def sentence_at(sents: list[Sentence], pos: int) -> int:
    for i, s in enumerate(sents):
        if pos < s.end:
            return i
    return len(sents) - 1


def pos_for_time(text: str, segments: list[dict], duration: float, sec: float) -> int:
    lower = text.lower()
    marks: list[tuple[int, float]] = []
    cursor = 0
    for seg in segments:
        t = str(seg.get("text", "")).strip().lower()
        if not t:
            continue
        at = lower.find(t, cursor)
        if at < 0:
            continue
        marks.append((at, float(seg.get("start", 0))))
        cursor = at + len(t)
    if len(marks) >= max(3, len(segments) / 2):
        pos = 0
        for p, st in marks:
            if st <= sec:
                pos = p
        return pos
    return int(len(text) * min(sec, duration) / duration) if duration > 0 else 0


# ---------- всё вместе ----------


def extract_extras(text: str, segments: list[dict], moments: list[float], duration: float) -> dict:
    text = text.strip()
    sents = sentences(text)
    if not sents:
        return {"title": "", "bullets": [], "quotes": []}
    rank = text_rank(sents)

    used: set[int] = set()
    quotes: list[dict] = []
    for sec in moments:
        i = sentence_at(sents, pos_for_time(text, segments, duration, max(0.0, sec - 1)))
        if i in used:
            continue
        used.add(i)
        quotes.append({"text": tidy(sents[i].text, 40), "pinned": False, "source": "moment"})
    if not quotes:
        best, best_score = -1, 0.0
        for i, s in enumerate(sents):
            n = len(s.toks)
            if n < 8 or n > 30:
                continue
            low = s.text.lower().replace("ё", "е")
            marker = bool(MARKERS.search(low))
            me = bool(FIRST_PERSON.search(low))
            if not marker and not me:
                continue
            sc = rank[i] * (2 if marker else 1) * (1.3 if me else 1)
            if sc > best_score:
                best, best_score = i, sc
        if best >= 0:
            used.add(best)
            quotes.append({"text": tidy(sents[best].text, 40), "pinned": False, "source": "textrank"})

    bullets: list[str] = []
    if len(sents) >= 3:
        k = max(2, min(4, int(len(sents) / 4 + 0.5)))  # как Math.round на телефоне
        cand = [
            (i, rank[i]) for i, s in enumerate(sents) if i not in used and sum(t.content for t in s.toks) >= 3
        ]
        top = sorted(cand, key=lambda x: -x[1])[:k]
        bullets = [tidy(sents[i].text) for i, _ in sorted(top)]

    return {"title": make_title(sents, rank), "bullets": bullets, "quotes": quotes}


def refresh_extras(store, rid: str) -> None:
    """Пересчитать заголовок/пункты/цитату записи. Ручные поля и результат LLM не трогаем."""
    rec = store.get(rid)
    if not rec or rec.get("deleted"):
        return
    pb = rec.get("processedBy") or {}
    if pb.get("extras") in ("laptop_llm", "phone_llm"):
        return
    edited = rec.get("transcriptEdited")
    text = (edited if edited is not None else rec.get("transcriptRaw") or "").strip()
    if not text:
        return
    x = extract_extras(
        text, rec.get("segments") or [] if edited is None else [], rec.get("moments") or [], rec.get("durationSec") or 0
    )
    manual = set(rec.get("manualFields") or [])
    patch: dict[str, Any] = {}
    if "title" not in manual and x["title"] != rec.get("title"):
        patch["title"] = x["title"]
    if "bullets" not in manual and x["bullets"] != rec.get("bullets"):
        patch["bullets"] = x["bullets"]
    if "quotes" not in manual:
        pinned = [q for q in rec.get("quotes") or [] if q.get("pinned")]
        quotes = pinned + [q for q in x["quotes"] if all(p.get("text") != q["text"] for p in pinned)]
        if json.dumps(quotes, ensure_ascii=False) != json.dumps(rec.get("quotes") or [], ensure_ascii=False):
            patch["quotes"] = quotes
    if pb.get("extras") != "textrank":
        patch["processedBy"] = {**pb, "extras": "textrank"}
    if patch:
        store.update_auto(rid, **patch)


def backfill(store) -> int:
    """Записи с текстом, но без заголовка/пунктов/цитаты (например, старые)."""
    n = 0
    for rec in store.all_active():
        if (rec.get("transcriptRaw") or rec.get("transcriptEdited")) and "extras" not in (rec.get("processedBy") or {}):
            refresh_extras(store, rec["id"])
            n += 1
    return n

// ============================================================
// 네이버 모바일 줄바꿈
// ------------------------------------------------------------
// 2026-12-11 개편. 예전에는 26자를 채울 때까지 단어를 이어 붙이고 넘치면 끊었다.
// 그 결과 줄 길이가 22~26자로 균일해지고 "바로 / 이겁니다"처럼 말 중간에서 잘렸다.
// 내용을 읽기 전에 덩어리 모양만으로 기계가 쓴 글이라는 티가 났다.
//
// 사장님 원고(reference-*.md, 6,819줄) 실측:
//   - 줄 길이는 10~20자가 대부분, 25자 이상은 약 6%
//   - 줄 끝은 문장 끝(다./요.) 또는 절 경계(~지만, ~는데, ~하고, ~어서, ~으로)
// 앱 초안 실측: 20~29자가 약 70%, 글자 수 기준으로 잘림.
//
// 그래서 이제는 "채우기"를 하지 않는다.
//   1) 문장부호 뒤에서 문장을 나눈다.
//   2) 긴 문장만 쉼표·연결어미 경계 중 가운데에 가까운 곳에서 나눈다.
//   3) 경계가 없고 아주 긴 경우에만 가운데에 가까운 띄어쓰기에서 나눈다.
// 낱말은 절대 바꾸거나 지우지 않는다 (줄 위치만 바꾼다).
// ============================================================

/** 이보다 짧은 줄은 건드리지 않는다. */
const SOFT_MAX = 24;
/** 절 경계가 없을 때 띄어쓰기에서라도 나누는 길이. */
const HARD_MAX = 30;
/** 나눈 조각이 이보다 짧으면 그 경계는 쓰지 않는다. */
const MIN_PIECE = 5;

// 절이 끝나는 연결어미. 뒤에 띄어쓰기가 와야 경계로 본다.
// 강한 경계: 앞뒤가 각각 하나의 생각으로 읽힌다.
const STRONG_CLAUSE_END =
  /(?:지만|는데요|는데|인데|은데|니까|라서|어서|아서|해서|하고|이고|으며|면서|거나|든지|도록|려고|다면|라면|때문에|문에)[,]?$/u;
// 약한 경계: 사람도 여기서 끊지만, 강한 경계가 있으면 그쪽을 먼저 쓴다.
const WEAK_CLAUSE_END = /(?:으로|에서|는지|은지|으면|고|며|서|면)[,]?$/u;

function isProtected(left: string): boolean {
  // 괄호 안에서는 나누지 않는다. 따옴표·굵게 표시는 나눌 수 있지만 덜 선호한다.
  const open = (left.match(/[(\[]/g) ?? []).length;
  const close = (left.match(/[)\]]/g) ?? []).length;
  return open > close;
}

function insideQuote(left: string): boolean {
  const open = (left.match(/[“「『]/g) ?? []).length;
  const close = (left.match(/[”」』]/g) ?? []).length;
  const straight = (left.match(/"/g) ?? []).length;
  return open > close || straight % 2 === 1;
}

function insideBold(left: string): boolean {
  return ((left.match(/\*\*/g) ?? []).length) % 2 === 1;
}

type Boundary = { index: number; rank: number };

/** 띄어쓰기 위치마다 경계 등급을 매긴다. 0=문장 끝, 1=쉼표, 2=강한 연결어미, 3=약한 연결어미, 4=그냥 띄어쓰기 */
function findBoundaries(text: string): Boundary[] {
  const boundaries: Boundary[] = [];
  const re = /\s+/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    const index = match.index;
    const left = text.slice(0, index);
    if (left.length < MIN_PIECE || text.length - index - match[0].length < MIN_PIECE) continue;
    if (isProtected(left)) continue;
    const lastWord = left.slice(left.lastIndexOf(" ") + 1);
    const bare = lastWord.replace(/\*+$/u, "");
    let rank = 4;
    if (/[.!?~]["”’)]?$/u.test(bare)) rank = 0;
    else if (/[,，]$/u.test(bare)) rank = 1;
    else if (STRONG_CLAUSE_END.test(bare)) rank = 2;
    else if (WEAK_CLAUSE_END.test(bare)) rank = 3;
    // 따옴표·굵게 표시 안은 다른 경계가 없을 때만 쓴다.
    if (insideQuote(left)) rank += 2;
    if (insideBold(left)) rank += 2;
    boundaries.push({ index, rank });
  }
  return boundaries;
}

function splitAt(text: string, index: number): [string, string] {
  const left = text.slice(0, index).trimEnd();
  const right = text.slice(index).trimStart();
  // 굵게 표시 중간에서 끊으면 양쪽 줄에서 각각 닫고 연다. 낱말은 그대로다.
  if (insideBold(left)) return [`${left}**`, `**${right}`];
  return [left, right];
}

/** 한 문장(또는 문장 덩어리)을 사람처럼 끊는다. */
function breakSentence(text: string): string[] {
  if (text.length <= SOFT_MAX) return [text];
  const boundaries = findBoundaries(text);
  const middle = text.length / 2;
  // 가운데에 가까울수록, 경계가 강할수록 좋다. 등급 한 단계 = 5글자 거리.
  const pick = (maxRank: number) =>
    boundaries
      .filter((b) => b.rank <= maxRank)
      .map((b) => ({ ...b, score: Math.abs(b.index - middle) + b.rank * 5 }))
      .sort((a, b) => a.score - b.score)[0];

  const chosen = pick(3) ?? (text.length > HARD_MAX ? pick(Infinity) : undefined);
  if (!chosen) return [text];
  const [left, right] = splitAt(text, chosen.index);
  return [...breakSentence(left), ...breakSentence(right)];
}

/** 문장부호 뒤에서 문장을 나눈다. 굵게/괄호/따옴표 안은 그대로 둔다. */
function splitSentences(line: string): string[] {
  const sentences: string[] = [];
  const re = /[.!?~]+["”’)]?\s+/gu;
  let start = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(line))) {
    const end = match.index + match[0].length;
    if (isProtected(line.slice(0, end))) continue;
    if (line.slice(start, end).trim().length < MIN_PIECE) continue;
    sentences.push(line.slice(start, end).trim());
    start = end;
  }
  const rest = line.slice(start).trim();
  if (rest) sentences.push(rest);
  return sentences;
}

function breakLine(line: string): string[] {
  return splitSentences(line).flatMap(breakSentence);
}

export function wrapForNaverMobile(text: string): string {
  const lines = text.split("\n");
  const result: string[] = [];
  let inFence = false;

  for (const line of lines) {
    const trimmed = line.trimStart();

    // 코드 블록(``` / ~~~) 안은 한 글자도 건드리지 않는다.
    if (/^(```|~~~)/.test(trimmed)) {
      inFence = !inFence;
      result.push(line);
      continue;
    }
    if (inFence) {
      result.push(line);
      continue;
    }

    // 빈 줄 또는 구분선 → 그대로
    if (trimmed === "" || /^-{3,}$/.test(trimmed)) {
      result.push(line);
      continue;
    }

    // 마크다운 헤더(#), 표 행(|), URL 단독 라인, 마크다운 링크 단독 라인 → 그대로
    // 표 행을 접으면 마크다운 표가 깨진다. AI가 파싱할 구조를 만들어야 하므로 보존한다.
    if (
      trimmed.startsWith("#") ||
      trimmed.startsWith("|") ||
      trimmed.startsWith("<") ||
      /^https?:\/\/\S+$/i.test(trimmed) ||
      /^\[[^\]]+\]\([^)]+\)$/.test(trimmed)
    ) {
      result.push(line);
      continue;
    }

    // 줄 끝 공백 두 칸(마크다운 강제 줄바꿈)은 보존한다.
    const hardBreak = /\S {2,}$/.test(line) ? "  " : "";
    const body = line.trimEnd();

    if (body.length <= SOFT_MAX) {
      result.push(line);
      continue;
    }

    // 인용문: 이어지는 줄에도 '>'를 붙여야 인용 밖으로 빠지지 않는다.
    const quoteMatch = body.match(/^(\s*(?:>\s?)+)(.+)$/);
    if (quoteMatch) {
      const [, marker, content] = quoteMatch;
      const pieces = breakLine(content).map((piece) => `${marker}${piece}`);
      pieces[pieces.length - 1] += hardBreak;
      result.push(...pieces);
      continue;
    }

    const listMatch = body.match(/^(\s*(?:[-*+]|\d+[.)])\s+)(.+)$/);
    if (listMatch) {
      // 마커는 첫 줄에만 두고, 이어지는 줄은 마커 너비만큼 들여 쓴다.
      // 마커를 반복하면 항목이 쪼개지고, 들여쓰기가 없으면 목록 밖 문단이 된다.
      const [, marker, content] = listMatch;
      const hang = " ".repeat(marker.length);
      const pieces = breakLine(content).map((piece, i) => (i === 0 ? `${marker}${piece}` : `${hang}${piece}`));
      pieces[pieces.length - 1] += hardBreak;
      result.push(...pieces);
      continue;
    }

    const indent = body.match(/^\s*/)?.[0] ?? "";
    const pieces = breakLine(body.trim()).map((piece) => `${indent}${piece}`);
    pieces[pieces.length - 1] += hardBreak;
    result.push(...pieces);
  }

  return result.join("\n");
}

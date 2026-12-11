// ============================================================
// 사람이 쓴 글처럼 — 작성 규칙과 검수 (2026-12-11)
// ------------------------------------------------------------
// 왜 생겼나:
//   프롬프트 세 곳(OpenAI 시스템, OpenAI 전체 지시, 전략수립 contentDirection)이
//   "네이버 D.I.A.+가 AI로 분류한다"는 근거 없는 주장으로 아래 문구를 필수로 넣게 했다.
//     '직접 써봤더니', '가격이 XX,000원이었는데', 'N일 쓰고 느낀 건',
//     '처음엔 저도 몰랐는데', '실제로 해보니', '사실 이게 핵심인데요'
//   결과: 한 글에 "실제로 해보니"가 4번, 자리표시 "N일 쓰고 느낀 건"이 그대로 발행,
//   모든 글이 같은 로드맵 도입("오늘은 ~ 말씀드리겠습니다")으로 시작.
//   2026-08-24에 압축 프롬프트 한 곳만 고쳤고 나머지 경로는 그대로였다.
//
// 그래서 규칙을 여기 한 곳에 두고 모든 작성 경로가 이걸 가져다 쓴다.
// 검수 함수는 감지만 한다. 본문은 고치지 않는다 (LLM출력-기계적후처리-금지 원칙).
// ============================================================

/** 상투 문구. 우리 프롬프트가 강제하던 닫힌 집합이라 목록으로 잡는다. */
export const STOCK_BLOGGER_PHRASES = [
  "실제로 해보니",
  "직접 써봤더니",
  "직접 써보니",
  "처음엔 저도 몰랐는데",
  "처음엔 몰랐는데",
  "처음엔 저도 헷갈렸는데",
  "결론부터 말씀드리면",
  "사실 이게 핵심인데요",
  "이게 핵심인데요",
  "사실 여기서 많이들 실수하는데요",
  "여기서 많이들 실수하더라고요",
  "쓰고 느낀 건",
  "써보고 느낀 건",
] as const;

/** 모든 작성 경로(OpenAI 시스템/전체/압축, Anthropic, 보강)에 같은 문장으로 들어간다. */
export const HUMAN_VOICE_PROMPT_LINES: readonly string[] = [
  "- Human voice: Write the way this shop owner actually writes. The style fingerprint and real excerpts are the reference, not generic blog conventions or SEO folklore.",
  "- First-hand material only: use shop-counter observations, real customer questions, and confirmed specs you were given. Never invent a test, usage period, price, or result. Never output placeholders such as 'N일', 'X원', 'XX,000원', 'OO'.",
  `- No stock blogger phrases as filler: ${STOCK_BLOGGER_PHRASES.slice(0, 9).map((p) => `'${p}'`).join(", ")}. Each may appear at most once per article, and only when it introduces something specific.`,
  "- Do not open with a list-like roadmap of the sections the article will cover. A short greeting or one-line intro in the owner's own style is fine; then go straight to the first concrete situation or customer question.",
  "- Line rhythm (Naver mobile): put each sentence or clause on its own line, usually 10-20 Korean characters, breaking where a person pauses (~지만, ~는데, ~해서, ~하고). Let line lengths vary. Leave a blank line between groups of 2-5 lines.",
  "- Bold only short phrases (under about 15 characters), a few times per article. Never bold whole sentences.",
  "- Use headings only where the reader's question changes. Vary section length; not every section needs the same shape.",
];

export function formatHumanVoiceRules(): string {
  return HUMAN_VOICE_PROMPT_LINES.join("\n");
}

// 자리표시 누출: 모델이 지시문 예시를 그대로 베낀 흔적. 사실 오류라 발행을 막는다.
const PLACEHOLDER_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /(?:^|[\s(])N\s?(?:일|주|개월|번|회|시간)(?=[\s,.!?)을를은는이가에도만]|$)/mu, label: "N일/N번 같은 자리표시" },
  { re: /\b(?:X{1,3}|x{1,3})[,]?(?:000)?\s?원/u, label: "X원/XX,000원 같은 자리표시" },
  // VOOPOO 같은 브랜드명 안의 OO는 제외한다.
  { re: /(?<![A-Za-z])OO(?![A-Za-z])|○○|△△/u, label: "OO/○○ 같은 자리표시" },
];

export interface AiToneFindings {
  /** 발행을 막는 항목 (재작성 라운드를 연다) */
  blocking: string[];
  /** 검토 화면에만 남기는 항목 */
  warnings: string[];
}

function countOccurrences(text: string, phrase: string): number {
  let count = 0;
  let index = text.indexOf(phrase);
  while (index !== -1) {
    count += 1;
    index = text.indexOf(phrase, index + phrase.length);
  }
  return count;
}

/**
 * AI 티 감지. 본문을 고치지 않고 이유만 돌려준다.
 * - 자리표시 누출 → 차단
 * - 같은 상투 문구 2회 이상 또는 상투 문구 합계 4회 이상 → 차단
 * - 그보다 적은 상투 문구 → 경고
 */
export function findAiToneTells(content: string): AiToneFindings {
  const blocking: string[] = [];
  const warnings: string[] = [];

  for (const { re, label } of PLACEHOLDER_PATTERNS) {
    const match = content.match(re);
    if (match) blocking.push(`자리표시가 그대로 남아 있습니다(${label}): "${match[0].trim()}"`);
  }

  // 검사는 줄바꿈이 끝난 본문에서 돈다. "실제로\n해보니"처럼 문구가 두 줄로 나뉘면
  // 그대로는 못 센다. 공백을 한 칸으로 펴고 센다(본문 자체는 건드리지 않는다).
  const flat = content.replace(/\s+/g, " ");

  // 겹치는 문구(예: '처음엔 저도 몰랐는데'와 '처음엔 몰랐는데')는 긴 쪽만 센다.
  const counts = new Map<string, number>();
  let masked = flat;
  for (const phrase of [...STOCK_BLOGGER_PHRASES].sort((a, b) => b.length - a.length)) {
    const n = countOccurrences(masked, phrase);
    if (n > 0) {
      counts.set(phrase, n);
      masked = masked.split(phrase).join(" ");
    }
  }
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  const repeated = [...counts.entries()].filter(([, n]) => n >= 2);
  const listed = [...counts.entries()].map(([p, n]) => `'${p}' ${n}회`).join(", ");
  // 사람 글 188편 실측: 서로 다른 문구 3개를 한 번씩 쓴 글은 있었지만(오탐 위험),
  // 같은 문구 2회 이상이나 합계 4회 이상은 사람 글에 없었다.
  if (repeated.length > 0 || total >= 4) {
    blocking.push(`상투 문구가 반복됩니다(${listed}). 사람이 쓴 글로 읽히지 않습니다.`);
  } else if (total > 0) {
    warnings.push(`상투 문구 사용: ${listed}`);
  }

  // '오늘은 ~ 말씀드리겠습니다' 도입은 검사하지 않는다. 사장님 실제 글에도 자주 나오는
  // 본인 말투라서다(사람 글 188편 중 다수). 문제는 그 뒤에 목차를 나열하는 쪽이고,
  // 그건 프롬프트 규칙으로만 막는다.
  return { blocking, warnings };
}

/** 감지 결과를 재작성 지시문으로 바꾼다. "지우라"가 아니라 "다시 쓰라". */
export function buildAiToneRevisionInstructions(findings: AiToneFindings): string[] {
  const instructions: string[] = [];
  if (findings.blocking.some((b) => b.startsWith("자리표시"))) {
    instructions.push(
      "자리표시(N일, X원, OO 등)가 남은 문장은 확인된 사실로 다시 쓰세요. 확인된 값이 없으면 숫자를 지어내지 말고, 매장에서 실제로 보는 상황으로 문장을 다시 쓰세요."
    );
  }
  if (findings.blocking.some((b) => b.startsWith("상투 문구"))) {
    instructions.push(
      "'실제로 해보니', '직접 써봤더니', '처음엔 저도 몰랐는데' 같은 상투 문구로 문단을 시작하지 마세요. 그 자리에 무엇을 봤는지(어떤 손님, 어떤 기기, 어떤 증상)를 바로 쓰세요. 문구만 지우지 말고 문장을 다시 쓰세요."
    );
  }
  return instructions;
}

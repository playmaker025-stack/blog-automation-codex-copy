import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { wrapForNaverMobile } from "../../lib/agents/naver-mobile-wrap.ts";
import {
  findAiToneTells,
  buildAiToneRevisionInstructions,
  HUMAN_VOICE_PROMPT_LINES,
} from "../../lib/agents/human-voice.ts";

// 2026-12-11: 앱 글이 사람 글처럼 안 읽히던 원인 세 가지를 고정한다.
// 1) 26자 채우기 줄바꿈  2) 프롬프트가 상투 경험 문구를 강제  3) 자리표시(N일) 발행

describe("줄바꿈은 글자 수가 아니라 문장·절 경계에서 끊는다", () => {
  test("말 중간(바로 / 이겁니다)에서 끊지 않는다", () => {
    const out = wrapForNaverMobile("만수역 전자담배 매장에서 자주 받는 질문이 바로 이겁니다.");
    assert.ok(!out.split("\n").some((l) => l.trim() === "이겁니다."), out);
  });

  test("문장마다 줄을 나눈다", () => {
    const out = wrapForNaverMobile("옅게 맺히는 물기는 결로일 수 있습니다. 반대로 손에 액이 흐르면 비정상입니다.");
    assert.deepEqual(out.split("\n"), ["옅게 맺히는 물기는 결로일 수 있습니다.", "반대로 손에 액이 흐르면 비정상입니다."]);
  });

  test("긴 문장은 연결어미 경계에서 끊는다", () => {
    const out = wrapForNaverMobile("탄맛은 코일 수명이나 액상 점도가 겹친 경우가 많지만 전원 문제는 접점 오염이 더 많았습니다.");
    const lines = out.split("\n");
    assert.ok(lines.length >= 2, out);
    assert.ok(lines.some((l) => /지만$/u.test(l)), out);
  });

  test("낱말을 바꾸거나 지우지 않는다", () => {
    const src = "충전 시작 5분 안에 뜨겁다고 느껴지면, 바로 사용을 멈추고 매장에서 점검을 받아보시는 게 맞습니다.";
    assert.equal(wrapForNaverMobile(src).replace(/\n/g, " "), src);
  });

  test("굵게 표시 중간에서 끊으면 양쪽을 닫고 연다", () => {
    const out = wrapForNaverMobile("**전자담배 고장 유형은 스펙에 따라 자주 터지는 지점이 다르고 점검 방법도 다릅니다**");
    for (const line of out.split("\n")) {
      assert.equal((line.match(/\*\*/g) ?? []).length % 2, 0, line);
    }
  });

  test("목록 항목은 마커를 첫 줄에만 두고 이어지는 줄은 들여 쓴다 (Codex 리뷰)", () => {
    const lines = wrapForNaverMobile("- 전자담배 액상 추천은 인기 순위보다 쿨링감과 단맛 기준을 먼저 봐야 합니다.").split("\n");
    assert.ok(lines.length >= 2, lines.join("\n"));
    assert.match(lines[0], /^- /);
    for (const l of lines.slice(1)) assert.match(l, /^ {2}\S/u);
  });

  test("인용문은 이어지는 줄에도 '>'가 붙는다 (Codex 리뷰)", () => {
    const lines = wrapForNaverMobile("> 같은 증상인데 왜 어떤 기기는 팟만 바꾸면 되고, 어떤 기기는 수리를 봐야 하나요?").split("\n");
    assert.ok(lines.length >= 2, lines.join("\n"));
    for (const l of lines) assert.match(l, /^> /);
  });

  test("코드 블록과 HTML 줄은 건드리지 않는다 (Codex 리뷰)", () => {
    const src = "```\n아주 긴 코드 줄입니다. 문장처럼 보여도 절대로 나누면 안 되는 내용입니다.\n```\n<div>아주 긴 HTML 줄입니다. 문장처럼 보여도 나누면 안 됩니다.</div>";
    assert.equal(wrapForNaverMobile(src), src);
  });

  test("짧은 줄·제목·표는 그대로 둔다", () => {
    const src = "## 팟형은 간편하지만 누수와 인식 문제가 잦습니다 정말로요\n| 구분 | 내용이 아주 길어도 표는 접지 않습니다 절대로 |\n짧은 줄입니다.";
    assert.equal(wrapForNaverMobile(src), src);
  });

  test("앱 초안의 25자 이상 줄 비율이 사람 원고 수준으로 내려간다", () => {
    const para = [
      "만수역 전자담배 매장에서 자주 받는 질문이 바로 이겁니다.",
      "인천 계산동 쪽에서 오시는 분들도 당일로 확인 가능한지 많이 물어보시는데요.",
      "탄맛은 코일 수명이나 액상 점도, 연속 흡입이 겹친 경우가 많고 전원 문제는 케이블보다 접점 오염이나 체결 불량이 더 많았습니다.",
      "팟형은 입문자, 외출이 많은 분, 버튼 조작이 번거로운 분께 잘 맞습니다.",
    ].join(" ");
    const lines = wrapForNaverMobile(para).split("\n");
    const long = lines.filter((l) => l.length >= 25).length;
    assert.ok(long / lines.length <= 0.25, lines.join("\n"));
  });
});

describe("AI 티 감지 (감지만 하고 본문은 고치지 않는다)", () => {
  test("자리표시 누출은 차단한다", () => {
    const r = findAiToneTells("N일 쓰고 느낀 건 생각보다 편하다는 점입니다.");
    assert.equal(r.blocking.length, 1);
    assert.match(r.blocking[0], /자리표시/u);
  });

  test("가격 자리표시도 잡는다", () => {
    assert.equal(findAiToneTells("가격이 XX,000원이었는데 만족했습니다.").blocking.length, 1);
  });

  test("VOOPOO 같은 브랜드명은 자리표시가 아니다", () => {
    assert.equal(findAiToneTells("모드 영역에서 VOOPOO라는 브랜드는").blocking.length, 0);
  });

  test("같은 상투 문구 2회는 차단한다", () => {
    const r = findAiToneTells("실제로 해보니 좋았습니다.\n실제로 해보니 탄맛이 줄었습니다.");
    assert.ok(r.blocking.some((b) => b.startsWith("상투 문구")));
  });

  test("줄바꿈으로 나뉜 문구도 센다 (검사는 줄바꿈 뒤 본문에서 돈다)", () => {
    const r = findAiToneTells("실제로\n해보니 좋았고\n실제로 해보니 별로");
    assert.ok(r.blocking.some((b) => b.startsWith("상투 문구")), JSON.stringify(r));
  });

  test("상투 문구 한 번은 경고만 한다", () => {
    const r = findAiToneTells("결론부터 말씀드리면 코일 문제입니다.");
    assert.equal(r.blocking.length, 0);
    assert.equal(r.warnings.length, 1);
  });

  test("겹치는 문구는 긴 쪽만 센다", () => {
    const r = findAiToneTells("처음엔 저도 몰랐는데 그렇더라고요.");
    assert.match(r.warnings[0], /'처음엔 저도 몰랐는데' 1회/u);
    assert.doesNotMatch(r.warnings[0], /'처음엔 몰랐는데'/u);
  });

  test("재작성 지시는 '지우라'가 아니라 '다시 쓰라'다", () => {
    const r = findAiToneTells("N일 써보고 실제로 해보니, 실제로 해보니");
    const instructions = buildAiToneRevisionInstructions(r);
    assert.equal(instructions.length, 2);
    for (const i of instructions) assert.match(i, /다시 쓰세요/u);
  });
});

describe("프롬프트가 상투 경험 문구를 다시 강제하지 않는다", () => {
  const writer = readFileSync(new URL("../../lib/agents/master-writer.ts", import.meta.url), "utf8");
  const planner = readFileSync(new URL("../../lib/agents/strategy-planner.ts", import.meta.url), "utf8");

  test("'Required phrase patterns' 지시가 없다", () => {
    assert.doesNotMatch(writer, /Required phrase patterns/u);
    assert.doesNotMatch(writer, /Insert 1-2 first-person experience sentences per section/u);
  });

  test("전략수립이 'N일 사용 결과'를 요구하지 않는다", () => {
    assert.doesNotMatch(planner, /N일 사용 결과/u);
    assert.doesNotMatch(planner, /실제 가격 X원/u);
  });

  test("모든 작성 경로가 같은 규칙을 쓴다 (시스템/전체/압축/보강/Anthropic = 5곳)", () => {
    const uses = writer.match(/formatHumanVoiceRules\(\)/g) ?? [];
    assert.ok(uses.length >= 5, `formatHumanVoiceRules 사용 ${uses.length}곳`);
  });

  test("공통 규칙은 지어낸 경험과 자리표시를 금지한다", () => {
    const text = HUMAN_VOICE_PROMPT_LINES.join("\n");
    assert.match(text, /Never invent a test, usage period, price, or result/u);
    assert.match(text, /placeholders/u);
  });
});

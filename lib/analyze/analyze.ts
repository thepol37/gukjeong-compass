// Design Ref: §2.2 ③ AI 분석 — 원문에서 읽은 기사 본문을 OpenAI 에 보내
//   (1) 후보 국정과제와의 관련성(번호), (2) 긍정/부정/중립, (3) 이유, (4) 요약, (5) 부정 보도의 대응 방향
// 을 받아 정리한다.
// Plan SC: SC-2 연결 정확도 95% — 후보 과제 안에서만 고르게 하고, 애매하면 "중립"으로 두게 한다.
//
// 이 파일이 하는 일은 "AI 호출과 답변 정리"까지다. 요약 속 숫자·단어가 기사에 있는지 같은
// 깊은 검사는 작업 6(규칙 검사)에서 한다. 여기서 받은 quotes(근거 문장)가 그 검사에 쓰인다.
//
// 지키는 약속(DESIGN.md §2.2, §7):
//   - AI 에는 원문 본문과 후보 국정과제 공개본만 넣는다. 검색 서비스가 준 제목·요약은 넣지 않는다.
//   - 본문이 없으면 AI 를 부르지 않는다.
//   - API 키는 서버에서만, 환경 변수로만 읽는다. 오류 문구에 키를 넣지 않는다.

import OpenAI from "openai";
import { taskByNo as defaultTaskByNo } from "../tasks";
import type { ArticleAnalysis, NationalTask, Stance } from "../types";
import { ANALYSIS_SCHEMA, buildUserPrompt, SYSTEM_PROMPT } from "./prompt";

/**
 * .env 에 OPENAI_MODEL 이 없을 때 쓰는 모델.
 * 처음엔 gpt-5-mini 였으나 2026-12-12 무렵 OpenAI 가 지원을 끝내 모든 분석이 실패했다. 그래서 gpt-5.4-mini 로 바꿨다.
 */
export const DEFAULT_MODEL = "gpt-5.4-mini";

/**
 * 쓰려던 모델이 지원 종료·삭제돼 "모델을 찾을 수 없음"이 나오면 차례로 바꿔 쓰는 예비 모델.
 * (모델이 또 종료돼도 새벽 실행이 멈추지 않게 하기 위한 장치. 바꿔 쓴 사실은 서버 기록과 결과의 model 칸에 남는다)
 * OPENAI_FALLBACK_MODELS(쉼표로 구분)로 바꿀 수 있다.
 */
export const DEFAULT_FALLBACK_MODELS = ["gpt-5.4-mini", "gpt-5.5", "gpt-5.4"];

/** 이번 서버 실행 동안 "없음"으로 확인된 모델. 다음 기사부터는 바로 건너뛴다. */
const unavailableModels = new Set<string>();

export function fallbackModelsFromEnv(env: Record<string, string | undefined> = process.env): string[] {
  const list = env.OPENAI_FALLBACK_MODELS?.split(",").map((m) => m.trim()).filter(Boolean);
  return list?.length ? list : DEFAULT_FALLBACK_MODELS;
}

/** 본문이 이보다 짧으면 분석하지 않는다 */
export const MIN_BODY_FOR_ANALYSIS = 100;
const MAX_ATTEMPTS = 2;
const RETRY_WAIT_MS = 1000;
const STANCES: readonly Stance[] = ["긍정", "부정", "중립", "관련 없음"];

/** AI 에 보내는 요청과 돌려받는 답 (시험할 때 가짜 AI 로 바꿔 끼울 수 있게 분리) */
export interface CompleteRequest {
  model: string;
  system: string;
  user: string;
  schema: Record<string, unknown>;
}
export interface CompleteResponse {
  text: string;
  /** 실제로 답한 모델 (예비 모델로 바꿔 쓴 경우 그 이름) */
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
}
export type CompleteFn = (req: CompleteRequest) => Promise<CompleteResponse>;

/** 다시 시도해도 소용없는 오류 (키가 틀림, 모델 이름이 없음 등) */
export class FatalAiError extends Error {}
/** 모델이 없거나 지원 종료됐다는 오류 (예비 모델로 바꿔 다시 부른다) */
class ModelGoneError extends FatalAiError {}

export function openAiKeyFromEnv(env: Record<string, string | undefined> = process.env): string | null {
  return env.OPENAI_API_KEY?.trim() || null;
}

export function modelFromEnv(env: Record<string, string | undefined> = process.env): string {
  return env.OPENAI_MODEL?.trim() || DEFAULT_MODEL;
}

/**
 * OpenAI 로 실제 호출하는 함수를 만든다.
 * 요청한 모델이 없으면(지원 종료 등) 예비 모델로 차례로 바꿔 다시 부른다.
 */
export function createOpenAiComplete(apiKey: string, fallbacks: string[] = fallbackModelsFromEnv()): CompleteFn {
  const once = createSingleModelComplete(apiKey);
  return async (req) => {
    const models = Array.from(new Set([req.model, ...fallbacks])).filter((m) => !unavailableModels.has(m));
    let last: unknown = new FatalAiError(`쓸 수 있는 모델이 없음: ${[req.model, ...fallbacks].join(", ")}`);
    for (const model of models) {
      try {
        const res = await once({ ...req, model });
        if (model !== req.model) console.warn(`[AI] 모델 ${req.model} 을(를) 쓸 수 없어 ${model} 로 분석함`);
        return { ...res, model };
      } catch (e) {
        if (!(e instanceof ModelGoneError)) throw e;
        unavailableModels.add(model);
        console.error(`[AI] ${e.message} → 예비 모델로 바꿈`);
        last = e;
      }
    }
    throw last;
  };
}

/** 모델 하나로만 OpenAI 를 부른다. */
function createSingleModelComplete(apiKey: string): CompleteFn {
  const client = new OpenAI({ apiKey, timeout: 90_000, maxRetries: 0 }); // 재시도는 아래 analyzeArticle 에서 직접 한다
  return async (req) => {
    // gpt-5·o 계열은 '생각하는 모델'이라 생각 분량(reasoning_effort)을 정할 수 있고, temperature 는 못 쓴다.
    const thinking = /^(gpt-5|o\d)/.test(req.model);
    try {
      const res = await client.chat.completions.create({
        model: req.model,
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.user },
        ],
        response_format: {
          type: "json_schema",
          json_schema: { name: "article_analysis", strict: true, schema: req.schema },
        },
        ...(thinking
          ? { reasoning_effort: "low" as const, max_completion_tokens: 8000 }
          : { temperature: 0, max_completion_tokens: 2000 }),
      });
      const message = res.choices[0]?.message;
      if (message?.refusal) throw new Error("AI가 응답을 거절함");
      return {
        text: message?.content ?? "",
        inputTokens: res.usage?.prompt_tokens,
        outputTokens: res.usage?.completion_tokens,
      };
    } catch (e) {
      if (e instanceof OpenAI.APIError) {
        const status = e.status;
        // 키·권한·요청 모양 문제는 다시 해 봐야 같다. (오류 문구에 키 값은 넣지 않는다)
        if (status === 401) throw new FatalAiError("OPENAI_API_KEY 가 올바르지 않음(401)");
        if (status === 403) throw new FatalAiError("OpenAI 사용 권한 없음(403)");
        if (status === 404 || e.code === "model_not_found") throw new ModelGoneError(`모델을 찾을 수 없음(지원 종료 가능): ${req.model}`);
        if (status === 400) throw new FatalAiError(`AI 요청 형식 오류(400): ${e.message.slice(0, 120)}`);
        throw new Error(`AI 호출 오류(${status ?? "연결 실패"})`);
      }
      throw e;
    }
  };
}

export interface AnalyzeInput {
  /** 원문 페이지에서 읽은 기사 제목 (검색 서비스가 준 제목이 아니다) */
  articleTitle: string;
  /** 원문 페이지에서 읽은 본문 */
  body: string;
  /** 이 기사가 걸린 후보 국정과제 번호 (수집 단계의 taskNos) */
  candidateTaskNos: number[];
}

export interface AnalyzeOptions {
  /** 국정과제 표. 생략하면 data/national-tasks.json 전체 */
  taskByNo?: ReadonlyMap<number, NationalTask>;
  /** AI 호출 함수. 생략하면 OPENAI_API_KEY 로 OpenAI 를 부른다 */
  complete?: CompleteFn;
  /** 모델 이름. 생략하면 OPENAI_MODEL 또는 DEFAULT_MODEL */
  model?: string;
  /** 재시도 사이에 쉬는 시간(밀리초) */
  retryWaitMs?: number;
}

export type AnalyzeOutcome = { ok: true; result: ArticleAnalysis } | { ok: false; reason: string };

type Cleaned = Omit<ArticleAnalysis, "model" | "usage">;

const asString = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/**
 * AI 의 답(JSON)을 믿을 수 있는 모양으로 정리한다.
 *   - 후보에 없는 번호는 버린다. 번호가 하나도 없으면 "관련 없음"이다.
 *   - "관련 없음"이면 나머지 칸을 모두 비운다.
 *   - 대응 방향은 "부정"일 때만 남기고, "제안:"으로 시작하게 한다.
 */
export function cleanAnalysis(raw: unknown, candidateTaskNos: number[]): { ok: true; value: Cleaned } | { ok: false; reason: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ok: false, reason: "AI 응답 모양이 이상함" };
  const r = raw as Record<string, unknown>;
  const warnings: string[] = [];

  const allowed = new Set(candidateTaskNos);
  const rawNos = Array.isArray(r.taskNos) ? r.taskNos : [];
  const taskNos = Array.from(new Set(rawNos.filter((n): n is number => Number.isInteger(n))))
    .filter((n) => allowed.has(n))
    .sort((a, b) => a - b);
  if (rawNos.length > taskNos.length) warnings.push("후보에 없는 국정과제 번호를 버렸습니다.");

  const stance: Stance = STANCES.includes(r.stance as Stance) ? (r.stance as Stance) : "중립";
  if (!STANCES.includes(r.stance as Stance)) warnings.push("AI가 알 수 없는 판정을 줘서 '중립'으로 바꿨습니다.");

  // 번호가 없거나 AI 가 스스로 "관련 없음"이라 했으면, 관련 없음으로 정리한다.
  if (taskNos.length === 0 || stance === "관련 없음") {
    return { ok: true, value: { taskNos: [], stance: "관련 없음", summary: "", reason: "", response: "", quotes: [], warnings } };
  }

  const summary = asString(r.summary);
  const reason = asString(r.reason);
  const quotes = (Array.isArray(r.quotes) ? r.quotes : []).map(asString).filter(Boolean).slice(0, 3);
  let response = stance === "부정" ? asString(r.response) : "";

  if (!summary) warnings.push("요약이 비어 있습니다.");
  if (!reason) warnings.push("판단 이유가 비어 있습니다.");
  if (stance === "부정") {
    if (!response) warnings.push("부정 보도인데 대응 방향이 비어 있습니다.");
    // 대응 방향은 제안일 뿐임을 밝힌다 (PRD 5번). "제안:" 은 맨 앞에 한 번만 두고, 중간에 반복된 것은 걷어 낸다.
    else response = `제안: ${response.replace(/제안\s*:\s*/g, "").trim()}`;
  }
  return { ok: true, value: { taskNos, stance, summary, reason, response, quotes, warnings } };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 기사 한 건을 AI 로 분석한다. 실패해도 오류를 던지지 않고 이유를 돌려준다.
 * 일시적인 오류(연결 실패·서버 오류·이상한 답)는 한 번 더 시도한다.
 */
export async function analyzeArticle(input: AnalyzeInput, opt: AnalyzeOptions = {}): Promise<AnalyzeOutcome> {
  const table = opt.taskByNo ?? defaultTaskByNo;
  const model = opt.model ?? modelFromEnv();

  // 본문이 없으면 AI 를 부르지 않는다. (DESIGN.md §2.2 ③)
  if (input.body.trim().length < MIN_BODY_FOR_ANALYSIS) return { ok: false, reason: "본문이 없어 분석하지 않음" };
  const candidateTaskNos = Array.from(new Set(input.candidateTaskNos));
  if (candidateTaskNos.length === 0) return { ok: false, reason: "후보 국정과제가 없음" };
  const candidates: NationalTask[] = [];
  for (const no of candidateTaskNos) {
    const t = table.get(no);
    if (!t) return { ok: false, reason: `국정과제 ${no}번을 찾을 수 없음` };
    candidates.push(t);
  }

  let complete = opt.complete;
  if (!complete) {
    const key = openAiKeyFromEnv();
    if (!key) return { ok: false, reason: "OPENAI_API_KEY 가 설정되지 않음" };
    complete = createOpenAiComplete(key);
  }

  const request: CompleteRequest = {
    model,
    system: SYSTEM_PROMPT,
    user: buildUserPrompt(candidates, input.articleTitle, input.body),
    schema: ANALYSIS_SCHEMA as unknown as Record<string, unknown>,
  };

  let inputTokens = 0;
  let outputTokens = 0;
  let lastReason = "알 수 없는 오류";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await complete(request);
      inputTokens += res.inputTokens ?? 0;
      outputTokens += res.outputTokens ?? 0;

      let parsed: unknown;
      try {
        parsed = JSON.parse(res.text);
      } catch {
        lastReason = "AI 응답을 해석하지 못함";
        throw new Error(lastReason);
      }
      const cleaned = cleanAnalysis(parsed, candidateTaskNos);
      if (!cleaned.ok) {
        lastReason = cleaned.reason;
        throw new Error(lastReason);
      }
      return {
        ok: true,
        result: { ...cleaned.value, model: res.model ?? model, usage: { inputTokens, outputTokens } },
      };
    } catch (e) {
      if (e instanceof FatalAiError) return { ok: false, reason: e.message };
      lastReason = e instanceof Error ? e.message : lastReason;
      if (attempt < MAX_ATTEMPTS) await sleep(opt.retryWaitMs ?? RETRY_WAIT_MS);
    }
  }
  return { ok: false, reason: `${lastReason} (${MAX_ATTEMPTS}번 시도)` };
}

// Design Ref: §6 — 모든 API가 같은 모양으로 오류를 돌려주도록 만든 공통 코드.
// 응답 모양: { "error": { "code": "...", "message": "...", "details": {...} } }

/** 오류 종류별 코드·기본 문구·HTTP 상태 (DESIGN.md §6.1 표와 같다) */
export const API_ERRORS = {
  INVALID_DATE: { status: 400, message: "날짜 형식이 올바르지 않습니다." },
  INVALID_REQUEST: { status: 400, message: "요청 형식이 올바르지 않습니다." },
  UNAUTHORIZED: { status: 401, message: "권한이 없습니다." },
  REPORT_NOT_FOUND: { status: 404, message: "아직 이 날짜의 보고서가 없습니다." },
  UPSTREAM_FAILED: { status: 502, message: "기사 검색 또는 AI 호출에 실패했습니다." },
  INTERNAL: { status: 500, message: "서버에서 문제가 생겼습니다." },
} as const;

export type ApiErrorCode = keyof typeof API_ERRORS;

/** API 오류 응답의 JSON 모양 */
export interface ApiErrorBody {
  error: {
    code: ApiErrorCode;
    message: string;
    details?: Record<string, unknown>;
  };
}

/**
 * 오류 응답을 만든다.
 * message 를 생략하면 위 표의 기본 문구를 쓴다.
 * 안내 문구에는 비밀 값(API 키 등)을 넣지 않는다.
 */
export function apiError(
  code: ApiErrorCode,
  message?: string,
  details?: Record<string, unknown>,
): Response {
  const base = API_ERRORS[code];
  const body: ApiErrorBody = {
    error: { code, message: message ?? base.message, ...(details ? { details } : {}) },
  };
  return Response.json(body, { status: base.status });
}

/** YYYY-MM-DD 모양이고 실제로 있는 날짜인지 확인한다. */
export function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

// Design Ref: §3.1 — 서비스 전체가 공통으로 쓰는 데이터 모양(타입)을 한곳에 모은다.
// 수집·분석·저장·화면이 모두 이 파일의 타입만 보고 같은 모양으로 주고받는다.

/** 기사에 대한 판정 결과 */
export type Stance = "긍정" | "부정" | "판단 보류" | "관련 없음";

/**
 * 기사 판정에 쓴 근거 (DESIGN.md §2.2, §7)
 *   - "본문": 원문 본문을 읽고 AI 가 분석함
 *   - "본문 확인 안 됨": 본문을 못 읽어 AI 판정 없이 "판단 보류"로 둠
 *   - "분석 실패": 본문은 읽었지만 AI 분석이 실패해 "판단 보류"로 둠
 * 뒤의 둘은 국정과제 연결이 확인되지 않은 기사라서 "관련 보도" 숫자에는 넣지 않고 따로 센다.
 */
export type ArticleBasis = "본문" | "본문 확인 안 됨" | "분석 실패";

/** 국정과제 한 건 (data/national-tasks.json, 123개) */
export interface NationalTask {
  /** 국정과제 번호 (1~123) */
  no: number;
  /** 과제 제목 */
  title: string;
  /** 주관부처 (공동 주관이면 '·'로 이어 씀) */
  dept: string;
  /** 국정목표 번호 (1~5) */
  goalNo: number;
  /** 국정목표 이름 */
  goal: string;
  /** 추진전략 이름 */
  strategy: string;
  /** 과제목표 */
  objectives: string;
  /** 주요내용 */
  contents: string;
  /** 기대효과 */
  effects: string;
}

/** 기사 링크의 종류: 언론사 원문 주소인지, 구글 뉴스 중간 링크인지 */
export type UrlKind = "original" | "google";

/**
 * 수집 단계의 결과물인 "기사 후보" 한 건 (DESIGN.md §2.2 ① 수집의 출력).
 * 아직 본문을 읽거나 분석하기 전이라 판정·요약은 없다.
 */
export interface ArticleCandidate {
  /** 링크로 만든 고정 번호 (같은 기사는 항상 같은 값) */
  id: string;
  title: string;
  /** 기사 링크 (필수) */
  url: string;
  /** original 이면 본문 읽기(작업 4)에 바로 쓸 수 있고, google 이면 원문 주소 변환이 필요하다 */
  urlKind: UrlKind;
  /** 언론사 */
  source: string;
  /** 게시 시각 (ISO 문자열) */
  publishedAt: string;
  /** 이 기사가 검색에 걸린 국정과제 번호들 (후보 과제) */
  taskNos: number[];
  /** 검색 서비스가 준 짧은 설명. 없을 수 있다 */
  description: string;
}

/**
 * AI 분석(작업 5)이 기사 한 건에 대해 돌려주는 결과.
 * 이 단계의 결과는 아직 규칙 검사(작업 6)를 거치기 전이다.
 */
export interface ArticleAnalysis {
  /** 연결된 국정과제 번호. 후보 과제 안에서만 고른다. 비면 "관련 없음" */
  taskNos: number[];
  stance: Stance;
  /** 기사 안의 단어만 사용한 3문장 이내 요약 ("관련 없음"이면 빈 글) */
  summary: string;
  /** 판정 이유 (2문장 이내) */
  reason: string;
  /** 부정 보도일 때만. "제안:"으로 시작한다 */
  response: string;
  /** 판정·요약의 근거가 되는, 기사 본문에서 글자 그대로 가져온 문장 (규칙 검사에서 실제 본문에 있는지 확인한다) */
  quotes: string[];
  /** 결과를 정리하면서 알게 된 문제 (예: 부정인데 대응 방향이 비어 있음) */
  warnings: string[];
  /** 분석에 쓴 AI 모델 이름 */
  model: string;
  /** AI 사용량 (비용 계산용) */
  usage?: { inputTokens: number; outputTokens: number };
}

/** 분석이 끝난 기사 한 건 */
export interface Article {
  id: string;
  title: string;
  /** 원문 링크 (필수. 없으면 목록에서 제외한다) */
  url: string;
  /** 언론사 */
  source: string;
  /** 게시 시각 (ISO 문자열) */
  publishedAt: string;
  /** 연결된 국정과제 번호. 비어 있으면 "관련 없음" */
  taskNos: number[];
  stance: Stance;
  /** 기사 안의 단어만 사용한 3문장 이내 요약 */
  summary: string;
  /** 판정 이유 (2문장 이내) */
  reason: string;
  /** 부정 보도일 때만. 제안임을 밝히고 국정과제 내용에 근거해 쓴다 */
  response: string;
  basis: ArticleBasis;
  /** 규칙 검사에서 걸린 내용 */
  warnings: string[];
}

/** 하루치 보고서 상태 */
export type ReportStatus = "진행 중" | "완료" | "일부 실패";

/** 하루치 보도 현황 보고서 (저장소에 날짜별 파일로 저장) */
export interface DailyReport {
  /** 기준일 (YYYY-MM-DD) */
  date: string;
  status: ReportStatus;
  startedAt: string;
  /** 완료 시각. "오전 8시 전 완료" 여부를 확인하는 데 쓴다 */
  completedAt?: string;
  counts: {
    /** 관련 보도: 국정과제와 연결이 확인된 기사 (판정이 긍정·부정·판단 보류인 기사) */
    related: number;
    positive: number;
    negative: number;
    /** 판단 보류 (연결은 확인됐지만 논조가 분명하지 않은 기사) */
    hold: number;
    /** 확인 안 된 기사: 본문을 못 읽었거나 AI 분석이 실패해 연결을 확인하지 못한 기사 (related·hold 에 넣지 않음) */
    unverified: number;
  };
  articles: Article[];
  failures: { taskNo: number; reason: string }[];
}

/** 하루치 새벽 실행의 진행 상태. 한 번에 다 못 끝낼 때 어디까지 했는지 저장해 이어서 하는 데 쓴다 (DESIGN.md §3.3, §4.3) */
export interface RunProgress {
  /** 기준일 (YYYY-MM-DD) */
  date: string;
  stage: "수집" | "분석" | "완료";
  startedAt: string;
  updatedAt: string;
  /** 수집이 끝난 기사 후보 (분석 단계에서 하나씩 처리한다) */
  candidates: ArticleCandidate[];
  /** 후보 중 다음에 처리할 순서 (0부터) */
  nextIndex: number;
  /** 지금까지 처리해 완성한 기사 */
  articles: Article[];
  failures: { taskNo: number; reason: string }[];
}

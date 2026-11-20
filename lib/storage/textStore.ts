// Design Ref: §3.3 저장 위치 / §2.1 구성도 — 보관함에 "글(JSON)"을 넣고 꺼내는 가장 바닥의 부품.
//   - 내 컴퓨터에서 개발할 때: 폴더(.local-storage/)에 파일로 저장한다.
//   - Vercel 에 배포했을 때   : Vercel Blob(인터넷 보관함)에 저장한다.
// 위쪽 코드(reports.ts)는 둘의 차이를 모르고 같은 방식으로 쓴다.
//
// 지키는 약속
//   - 경로는 영문·숫자·_ . - 와 / 만 허용하고 '..' 는 막는다. (보관함 밖의 파일을 건드리지 못하게)
//   - 파일은 "임시 파일에 쓴 뒤 이름 바꾸기"로 저장한다. 도중에 멈춰도 반쯤 쓴 파일이 남지 않는다.
//   - 오류 문구에 접속 키(token)를 넣지 않는다.

import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type * as VercelBlob from "@vercel/blob";

/** 저장소 때문에 생긴 문제 (경로 오류, 보관함 접속 실패 등) */
export class StorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageError";
  }
}

/** 보관함의 최소 기능: 읽기·쓰기·지우기·목록 */
export interface TextStore {
  /** 없으면 null */
  read(path: string): Promise<string | null>;
  /** 이미 있으면 덮어쓴다 */
  write(path: string, text: string): Promise<void>;
  /** 없어도 오류가 아니다 */
  remove(path: string): Promise<void>;
  /** prefix 로 시작하는 경로 목록 (정렬되지 않음) */
  list(prefix: string): Promise<string[]>;
  /** 어느 보관함인지 알려 주는 짧은 이름 (기록용. 키 같은 비밀은 넣지 않는다) */
  readonly kind: "로컬 폴더" | "Vercel Blob";
}

const SAFE_PATH = /^[a-z0-9][a-z0-9_.-]*(\/[a-z0-9][a-z0-9_.-]*)*$/i;

/** 안전한 경로인지 확인한다. 아니면 StorageError. (예: reports/2026-11-20.json) */
export function assertSafePath(p: string): void {
  if (typeof p !== "string" || p.length === 0 || p.length > 200 || !SAFE_PATH.test(p) || p.includes("..")) {
    throw new StorageError(`저장 경로가 안전하지 않습니다: ${String(p).slice(0, 60)}`);
  }
}

/** 목록용 접두어 검사. 끝에 /가 있어도 된다. (예: reports/) */
function assertSafePrefix(prefix: string): void {
  assertSafePath(prefix.replace(/\/$/, "") || "x");
}

// ===================================================================
// 로컬 폴더 보관함
// ===================================================================
export class FileStore implements TextStore {
  readonly kind = "로컬 폴더" as const;
  private readonly root: string;

  constructor(rootDir: string) {
    this.root = path.resolve(rootDir);
  }

  /** 보관함 폴더 안의 실제 파일 경로를 구한다. 폴더 밖으로 나가면 StorageError. */
  private resolve(p: string): string {
    assertSafePath(p);
    const full = path.resolve(this.root, p);
    if (!full.startsWith(this.root + path.sep)) throw new StorageError("보관함 밖의 경로입니다.");
    return full;
  }

  async read(p: string): Promise<string | null> {
    try {
      return await readFile(this.resolve(p), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      if (e instanceof StorageError) throw e;
      throw new StorageError(`파일을 읽지 못했습니다: ${p}`);
    }
  }

  async write(p: string, text: string): Promise<void> {
    const full = this.resolve(p);
    const tmp = `${full}.tmp-${process.pid}-${randomUUID().slice(0, 8)}`;
    try {
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(tmp, text, "utf8");
      await rename(tmp, full); // 같은 폴더 안 이름 바꾸기는 한 번에 일어난다
    } catch (e) {
      await rm(tmp, { force: true }).catch(() => undefined);
      if (e instanceof StorageError) throw e;
      throw new StorageError(`파일을 저장하지 못했습니다: ${p}`);
    }
  }

  async remove(p: string): Promise<void> {
    try {
      await rm(this.resolve(p), { force: true });
    } catch (e) {
      if (e instanceof StorageError) throw e;
      throw new StorageError(`파일을 지우지 못했습니다: ${p}`);
    }
  }

  async list(prefix: string): Promise<string[]> {
    assertSafePrefix(prefix);
    const out: string[] = [];
    const walk = async (dirRel: string) => {
      let entries;
      try {
        entries = await readdir(path.resolve(this.root, dirRel), { withFileTypes: true });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
        throw new StorageError("보관함 목록을 읽지 못했습니다.");
      }
      for (const entry of entries) {
        const rel = dirRel ? `${dirRel}/${entry.name}` : entry.name;
        if (entry.isDirectory()) await walk(rel);
        else if (!entry.name.includes(".tmp-")) out.push(rel); // 저장 도중의 임시 파일은 목록에서 뺀다
      }
    };
    const dir = prefix.includes("/") ? prefix.slice(0, prefix.lastIndexOf("/")) : "";
    await walk(dir);
    return out.filter((rel) => rel.startsWith(prefix));
  }
}

// ===================================================================
// Vercel Blob 보관함
// ===================================================================
/** Vercel Blob 도구 중 쓰는 것만 (시험할 때 가짜로 바꿔 끼울 수 있게 분리) */
export type BlobSdk = Pick<typeof VercelBlob, "put" | "get" | "list" | "del">;

export interface VercelBlobOptions {
  /** BLOB_READ_WRITE_TOKEN 값 */
  token: string;
  /**
   * 보관함이 비공개(private)인지 공개(public)인지. 기본 private.
   * Vercel 에서 보관함을 만들 때 고른 방식과 같아야 한다. (보고서는 비공개를 권장)
   */
  access?: "private" | "public";
  /** 쓸 Blob 도구. 생략하면 실제 @vercel/blob */
  sdk?: BlobSdk;
}

export class VercelBlobStore implements TextStore {
  readonly kind = "Vercel Blob" as const;
  private readonly token: string;
  private readonly access: "private" | "public";
  private sdk: BlobSdk | undefined;

  constructor(opt: VercelBlobOptions) {
    this.token = opt.token;
    this.access = opt.access ?? "private";
    this.sdk = opt.sdk;
  }

  /** 실제 @vercel/blob 은 필요할 때 불러온다. (로컬 개발에서 쓰지 않을 때 부담이 없게) */
  private async api(): Promise<BlobSdk> {
    this.sdk ??= await import("@vercel/blob");
    return this.sdk;
  }

  /** 오류를 정리해 던진다. 키가 문구에 섞여 있으면 가린다. */
  private fail(action: string, e: unknown): never {
    const raw = e instanceof Error ? `${e.name}: ${e.message}` : "알 수 없는 오류";
    throw new StorageError(`Blob ${action} 실패 (${raw.split(this.token).join("***").slice(0, 160)})`);
  }

  async read(p: string): Promise<string | null> {
    assertSafePath(p);
    try {
      const { get } = await this.api();
      const res = await get(p, { access: this.access, useCache: false, token: this.token });
      if (!res || res.statusCode !== 200 || !res.stream) return null;
      return await new Response(res.stream).text();
    } catch (e) {
      if (e instanceof Error && e.name === "BlobNotFoundError") return null;
      this.fail("읽기", e);
    }
  }

  async write(p: string, text: string): Promise<void> {
    assertSafePath(p);
    try {
      const { put } = await this.api();
      await put(p, text, {
        access: this.access,
        token: this.token,
        allowOverwrite: true, // 같은 날 보고서를 다시 만들면 덮어쓴다
        addRandomSuffix: false, // 주소(경로)가 늘 같아야 날짜로 찾을 수 있다
        contentType: "application/json; charset=utf-8",
      });
    } catch (e) {
      this.fail("저장", e);
    }
  }

  async remove(p: string): Promise<void> {
    assertSafePath(p);
    try {
      const { del } = await this.api();
      await del(p, { token: this.token });
    } catch (e) {
      if (e instanceof Error && e.name === "BlobNotFoundError") return;
      this.fail("삭제", e);
    }
  }

  async list(prefix: string): Promise<string[]> {
    assertSafePrefix(prefix);
    try {
      const { list } = await this.api();
      const out: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await list({ prefix, cursor, limit: 1000, token: this.token });
        out.push(...page.blobs.map((b) => b.pathname));
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      return out;
    } catch (e) {
      this.fail("목록", e);
    }
  }
}

// ===================================================================
// 환경에 맞는 보관함 고르기
// ===================================================================
/** 로컬 개발용 보관함 폴더 이름. .gitignore 에 등록돼 있어 커밋되지 않는다. */
export const DEFAULT_LOCAL_DIR = ".local-storage";

/**
 * 환경 변수를 보고 보관함을 고른다.
 *   - BLOB_READ_WRITE_TOKEN 이 있으면 Vercel Blob (BLOB_ACCESS=public 으로 공개 보관함도 쓸 수 있음)
 *   - 없으면 로컬 폴더 (REPORT_DATA_DIR 로 위치를 바꿀 수 있음)
 *   - Vercel 에서 실행 중인데 키가 없으면, 파일이 사라지는 환경이므로 로컬 폴더를 쓰지 않고 오류를 낸다.
 */
export function createStore(env: Record<string, string | undefined> = process.env, cwd: string = process.cwd()): TextStore {
  const token = env.BLOB_READ_WRITE_TOKEN?.trim();
  if (token) {
    const access = env.BLOB_ACCESS?.trim() === "public" ? "public" : "private";
    return new VercelBlobStore({ token, access });
  }
  if (env.VERCEL) {
    throw new StorageError("Vercel 에서 실행 중인데 BLOB_READ_WRITE_TOKEN 이 없어 보관함을 쓸 수 없습니다. 환경 변수를 등록해 주세요.");
  }
  return new FileStore(path.resolve(cwd, env.REPORT_DATA_DIR?.trim() || DEFAULT_LOCAL_DIR));
}

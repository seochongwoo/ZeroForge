import type { EntryRef } from './api';

// 지난 기록에서 "이어 쓰기"를 누르면 그 기록 하나만 쓰는 화면으로 들고 간다.
// 주소에 싣지 않는다: 기록 내용이 브라우저 방문 기록에 남지 않게 (P8)

let carried: EntryRef | null = null;

export function carryToWrite(ref: EntryRef): void {
  carried = { id: ref.id, content: ref.content, color: ref.color, written_at: ref.written_at };
}

/** 한 번 꺼내면 비워진다 */
export function takeCarried(): EntryRef | null {
  const ref = carried;
  carried = null;
  return ref;
}

// 평가 결과의 모양과, 거기서 만드는 비교표. 파일 읽기·쓰기는 run.ts가 한다.
import type { Usage } from './meter.ts';

export interface Result {
  model: string; caseId: number; round: number;
  status: 'pass' | 'fail' | 'error';   // error: 호출이 안 돼서 채점하지 못함. 이어 돌리면 다시 푼다
  problem: string | null;              // 틀린 이유
  turns: { user: string; text: string; cards: string[] }[];
  usage: Usage;
  at: string;
}
export interface Run {
  id: string; agent?: string; startedAt: string; commit: string;
  models: string[]; caseIds: number[]; repeat: number;
  results: Result[];
  note?: string;   // 비교표에 같이 적을 말 (다시 채점했을 때 등)
}
export interface Task { model: string; caseId: number; round: number }

const same = (a: Task, b: Task) => a.model === b.model && a.caseId === b.caseId && a.round === b.round;

/** 아직 채점하지 못한 문제. 호출 오류로 끝난 것도 다시 푼다 */
export function remaining(run: Run): Task[] {
  const tasks = run.models.flatMap(model =>
    Array.from({ length: run.repeat }, (_, i) => i + 1).flatMap(round => run.caseIds.map(caseId => ({ model, caseId, round }))));
  return tasks.filter(t => !run.results.some(r => same(r, t) && r.status !== 'error'));
}

/** 같은 문제의 지난 결과가 있으면 바꿔 넣는다 */
export function addResult(run: Run, r: Result): void {
  run.results = [...run.results.filter(x => !same(x, r)), r];
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length === 0 ? 0 : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function summarize(run: Run) {
  return run.models.map(model => {
    const mine = run.results.filter(r => r.model === model);
    const graded = mine.filter(r => r.status !== 'error');
    const sum = (k: 'inputTokens' | 'outputTokens') => graded.reduce((n, r) => n + r.usage[k], 0);
    return {
      model, total: run.caseIds.length * run.repeat, done: graded.length,
      pass: graded.filter(r => r.status === 'pass').length, errors: mine.length - graded.length,
      medianSec: median(graded.map(r => r.usage.ms)) / 1000, inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'),
    };
  });
}

const cell = (s: string) => s.replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
const num = (n: number) => n.toLocaleString('ko-KR');

export function toMarkdown(run: Run, questionOf: (id: number) => string): string {
  const rows = summarize(run);
  const total = rows.reduce((n, r) => n + r.total, 0), done = rows.reduce((n, r) => n + r.done, 0);
  const mark = (model: string, id: number) => {
    const rs = run.results.filter(r => r.model === model && r.caseId === id);
    const graded = rs.filter(r => r.status !== 'error');
    if (graded.length === 0) return rs.length ? '오류' : '-';
    const pass = graded.filter(r => r.status === 'pass').length;
    return run.repeat === 1 ? (pass ? '통과' : '**실패**') : pass === graded.length ? `${pass}/${graded.length}` : `**${pass}/${graded.length}**`;
  };
  const bad = run.results.filter(r => r.status !== 'pass')
    .sort((a, b) => run.models.indexOf(a.model) - run.models.indexOf(b.model) || run.caseIds.indexOf(a.caseId) - run.caseIds.indexOf(b.caseId) || a.round - b.round);
  return [
    `# ${run.agent ?? '견적 에이전트'} 평가 ${run.id}`, '',
    `- 진행: **${total}개 중 ${done}개 완료**${done < total ? ' (이어서 돌리기: `--resume`)' : ''}`,
    `- 문제 ${run.caseIds.length}개 × ${run.repeat}번 × 모델 ${run.models.length}개, 코드 버전 ${run.commit}`,
    ...(run.note ? [`- ${run.note}`] : []), '',
    '## 모델 비교', '',
    '| 모델 | 완료 | 통과 | 통과율 | 호출 오류 | 한 문제 시간(중앙값) | 넣은 토큰 | 나온 토큰 |', '|---|---|---|---|---|---|---|---|',
    ...rows.map(r => `| ${r.model} | ${r.done}/${r.total} | ${r.pass} | ${r.done ? Math.round(r.pass / r.done * 100) + '%' : '-'} | ${r.errors} | ${r.done ? r.medianSec.toFixed(1) + '초' : '-'} | ${num(r.inputTokens)} | ${num(r.outputTokens)} |`), '',
    '통과율은 채점한 문제만 세요. 호출 오류(한도, 연결)는 모델이 틀린 것이 아니라서 뺐어요. 시간에는 한도 때문에 기다린 시간이 들어 있지 않아요.', '',
    '## 문제별 결과', '',
    `| 번호 | 손님 말 | ${run.models.join(' | ')} |`, `|---|---|${run.models.map(() => '---').join('|')}|`,
    ...run.caseIds.map(id => `| ${id} | ${cell(questionOf(id))} | ${run.models.map(m => mark(m, id)).join(' | ')} |`), '',
    '## 실패와 오류', '',
    ...(bad.length ? bad.map(r => `- **${r.model} · ${r.caseId}번${run.repeat > 1 ? ` (${r.round}번째)` : ''}**: ${cell(r.problem ?? '')}${r.status === 'fail' && r.turns.length ? `\n  - 마지막 답: ${cell(r.turns[r.turns.length - 1].text).slice(0, 200)}` : ''}`) : ['없어요.']), '',
  ].join('\n');
}

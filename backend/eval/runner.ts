// 평가를 돌리는 공통 부분: 모델 고르기, 한 문제마다 저장, 이어 돌리기, 비교표. 에이전트마다 다른 것(문제와 푸는 법)은 부르는 쪽이 준다.
// 사용(에이전트 공통):
//   (없음)                 기본 모델로 전체        6 10                  그 번호만
//   --compare              models.ts의 모델 비교   --models 이름,이름     고른 모델만
//   --repeat 3             문제마다 3번씩          --resume              마지막 기록을 이어서 (--models를 같이 주면 그 모델을 더한다)
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { geminiModels } from '../src/agent/client.ts';
import { createMeter } from './meter.ts';
import { COMPARE_MODELS, keyNameOf } from './models.ts';
import { addResult, remaining, summarize, toMarkdown, type Result, type Run, type Task } from './record.ts';

const STOP_AFTER = 3;   // 한 모델이 연달아 이만큼 호출 오류를 내면(하루 한도 등) 그 모델은 멈춘다. --resume으로 잇는다
const quit = (msg: string): never => { console.error(msg); process.exit(1); };

export async function runEval(a: {
  agent: string;                          // 비교표 제목에 쓰는 이름
  dir: string;                            // eval/results/ 아래 저장할 폴더 ('' 이면 바로 아래)
  sources: string[];                      // 커밋 안 한 수정이 있는지 볼 파일 (backend 기준)
  ids: number[];
  questionOf(id: number): string;
  /** 한 문제를 푼다. 틀렸으면 problem에 이유. fetch는 시간과 토큰을 재는 것이라 꼭 이것으로 부른다 */
  solve(id: number, model: string, fetch: typeof globalThis.fetch): Promise<{ problem: string | null; turns: Result['turns'] }>;
}): Promise<never> {
  const DIR = new URL('./results/' + (a.dir ? a.dir + '/' : ''), import.meta.url);
  const { values: opt, positionals } = parseArgs({
    allowPositionals: true,
    options: { compare: { type: 'boolean' }, models: { type: 'string' }, repeat: { type: 'string' }, resume: { type: 'boolean' } },
  });

  function gitVersion(): string {
    try {
      const git = (...args: string[]) => execFileSync('git', args, { cwd: new URL('..', import.meta.url), encoding: 'utf8' }).trim();
      return git('rev-parse', '--short', 'HEAD') + (git('status', '--porcelain', '--', ...a.sources) ? ' (커밋 안 한 수정 있음)' : '');
    } catch { return '알 수 없음'; }
  }

  function pickModels(): string[] {
    const named = opt.models?.split(',').map(s => s.trim()).filter(Boolean) ?? [];
    if (named.length) {
      for (const m of named) if (!process.env[keyNameOf(m)]) quit(`${m}: ${keyNameOf(m)}가 없어요. backend/.env에 넣어 주세요.`);
      return [...new Set(named)];
    }
    if (!opt.compare) return [geminiModels(process.env)[0]];
    const ready = COMPARE_MODELS.filter(m => process.env[keyNameOf(m)]);
    for (const m of COMPARE_MODELS) if (!ready.includes(m)) console.log(`빼고 돌려요: ${m} (${keyNameOf(m)} 없음)`);
    return ready;
  }

  function newRun(): Run {
    const wanted = positionals.map(Number);
    const unknown = wanted.filter(n => !a.ids.includes(n));
    if (unknown.length) quit(`없는 번호예요: ${unknown.join(', ')} (있는 번호: ${a.ids.join(', ')})`);
    const repeat = Number(opt.repeat ?? 1);
    if (!Number.isInteger(repeat) || repeat < 1 || repeat > 10) quit('--repeat는 1~10이에요.');
    const now = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    const id = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
    return {
      id, agent: a.agent, startedAt: now.toISOString(), commit: gitVersion(), models: pickModels(),
      caseIds: a.ids.filter(id => !wanted.length || wanted.includes(id)), repeat, results: [],
    };
  }

  function lastRun(): Run {
    const file = readdirSync(DIR).filter(f => f.endsWith('.json')).sort().at(-1);
    if (!file) return quit('이어서 돌릴 기록이 없어요.');
    const run: Run = JSON.parse(readFileSync(new URL(file, DIR), 'utf8'));
    if (positionals.length || opt.repeat) quit('--resume은 문제 번호나 --repeat와 같이 쓸 수 없어요. 처음 정한 대로 이어서 풀어요.');
    if (opt.models || opt.compare) run.models = [...new Set([...run.models, ...pickModels()])];
    if (run.commit !== gitVersion()) console.log(`주의: 처음 돌린 코드(${run.commit})와 지금 코드(${gitVersion()})가 달라요. 결과가 섞여요.`);
    return run;
  }

  // 쓰다가 꺼져도 기록이 깨지지 않게 옆에 쓰고 바꿔 넣는다
  function write(name: string, text: string) {
    const tmp = new URL(name + '.tmp', DIR);
    writeFileSync(tmp, text);
    renameSync(tmp, new URL(name, DIR));
  }
  function save(run: Run) {
    write(`${run.id}.json`, JSON.stringify(run, null, 2) + '\n');
    write(`${run.id}.md`, toMarkdown(run, a.questionOf));
  }

  async function solveOne(task: Task): Promise<Result> {
    const meter = createMeter();
    let problem: string | null, turns: Result['turns'] = [];
    try {
      ({ problem, turns } = await a.solve(task.caseId, task.model, meter.fetch));
    } catch (e) {
      problem = '실행 중 오류: ' + (e instanceof Error ? e.message : String(e));
    }
    const { usage, failure } = meter.take();
    return {
      ...task, status: failure ? 'error' : problem ? 'fail' : 'pass', problem: failure ? `호출 오류: ${failure}` : problem,
      turns, usage, at: new Date().toISOString(),
    };
  }

  const run = opt.resume ? lastRun() : newRun();
  for (const m of run.models) if (!process.env[keyNameOf(m)]) quit(`${m}: ${keyNameOf(m)}가 없어요. backend/.env에 넣어 주세요.`);
  const todo = remaining(run);
  const total = run.models.length * run.caseIds.length * run.repeat;
  let done = total - todo.length;
  console.log(`${total}개 중 ${done}개 완료, ${todo.length}개 남음 · 모델: ${run.models.join(', ')}\n`);
  mkdirSync(DIR, { recursive: true });
  save(run);

  // 모델마다 한 줄로, 모델끼리는 나란히 푼다
  await Promise.all(run.models.map(async model => {
    let errorsInRow = 0;
    for (const task of todo.filter(t => t.model === model)) {
      const r = await solveOne(task);
      addResult(run, r);
      save(run);
      if (r.status !== 'error') done++;
      const word = { pass: '통과', fail: '실패', error: '오류' }[r.status];
      console.log(`[${done}/${total}] ${word} - ${model} ${r.caseId}번 (${(r.usage.ms / 1000).toFixed(1)}초)${r.problem ? ` ${r.problem}` : ''}`);
      errorsInRow = r.status === 'error' ? errorsInRow + 1 : 0;
      if (errorsInRow >= STOP_AFTER) { console.log(`멈춤 - ${model}: 호출 오류가 ${STOP_AFTER}번 이어졌어요. 나중에 --resume으로 이어 주세요.`); break; }
    }
  }));

  console.log('');
  const sums = summarize(run);
  for (const s of sums) console.log(`${s.model}: ${s.total}개 중 ${s.done}개 완료, ${s.pass}개 통과${s.errors ? `, 호출 오류 ${s.errors}개` : ''}`);
  console.log(`\n비교표: ${fileURLToPath(new URL(run.id + '.md', DIR))}`);
  process.exit(sums.every(s => s.pass === s.total) ? 0 : 1);
}

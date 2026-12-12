// 제미나이로 묻기 (Gemini Developer API, REST). 무료 등급으로 쓸 수 있는 글 모델을 쓴다.
// 열쇠는 주소(URL)가 아니라 x-goog-api-key 머리글로 보내서, 오류 기록에 열쇠가 찍히지 않게 한다.
export const GEMINI_DEFAULT_MODEL = 'gemini-3.8-flash';
export const GEMINI_BACKUP_MODEL = 'gemini-3.6-flash'; // 기본 모델이 바쁠 때 바꿔 타는 무료 모델
const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const REFUSED = new Set(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'LANGUAGE']);
const RETRY_STATUS = new Set([429, 500, 503]);

export class GeminiError extends Error {
  constructor({ httpStatus, apiStatus, message, model }) {
    super(message);
    this.name = 'GeminiError';
    Object.assign(this, { httpStatus, apiStatus, model });
  }
}

/** 오류 응답의 '몇 초 뒤에 다시' 값 (없으면 null). 최대 60초. */
function retryDelayOf(error) {
  const info = (error?.details ?? []).find((d) => String(d['@type'] ?? '').endsWith('RetryInfo'));
  const sec = parseFloat(info?.retryDelay ?? '');
  return Number.isFinite(sec) ? Math.min(sec, 60) * 1000 : null;
}

/**
 * '하루 양 끝'인지 (1분 양 끝과 다르다: 기다려도 소용없다). 오류의 QuotaFailure 에 PerDay 가 들어 있으면 하루 양.
 * 2026-12-11 시험 실행: 하루 양이 끝났는데 칸마다 기다렸다 다시 물어 몇 분씩 버렸다.
 */
export function isDailyQuota(error) {
  const ids = (error?.details ?? []).flatMap((d) => (d.violations ?? []).map((v) => `${v.quotaId ?? ''} ${v.quotaMetric ?? ''}`)).join(' ');
  return /PerDay|per_day|requests_per_day/i.test(ids);
}

const userTurn = (system, prompt, images = []) => ({
  systemInstruction: { parts: [{ text: system }] },
  contents: [{ role: 'user', parts: [...images.map((im) => ({ inlineData: { mimeType: im.mimeType, data: im.data } })), { text: prompt }] }],
});

/** 돌려주는 것은 ai.mjs 의 '묻기 도구' 모양 { name, model, json, search } */
export function makeGemini({
  key,
  model = GEMINI_DEFAULT_MODEL,
  searchModel = model,
  backupModel = GEMINI_BACKUP_MODEL,
  fetchFn = fetch,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  retryDelays = [10_000, 30_000],
  log = () => {},
  // 생각 줄이기: 무료 모델은 오래 생각하면 배너 7칸 같은 긴 요청이 5분을 넘겨 끊긴다
  // (2026-12-11 시험: 짧은 질문도 42초 → low 로 8초). null 이면 모델 기본값
  thinking = 'low',
  timeoutMs = 240_000, // 한 번 묻는 데 이만큼 넘으면 끊고 예비 모델로 (fetch 의 5분 한도보다 먼저, 까닭이 보이게)
} = {}) {
  if (!key) throw new Error('.env 에 GEMINI_API_KEY 가 없어요.');
  const scrub = (s) => String(s).split(key).join('***');
  let active = model; // 바빠서 예비 모델로 바꾸면, 그 뒤로는 계속 예비 모델을 쓴다
  const dead = new Set(); // 오늘 양이 끝난 모델: 이번 실행에서는 다시 부르지 않는다
  const dailyError = (m) => Object.assign(new GeminiError({ httpStatus: 429, apiStatus: 'RESOURCE_EXHAUSTED', message: `${m} 오늘 무료 양을 다 썼어요`, model: m }), { daily: true });

  /** retry: 바쁨(429·500·503)이면 기다렸다 다시. 검색은 무료 등급에서 늘 429라 다시 묻지 않는다. */
  // markDead: 하루 양 끝이면 이 모델을 이번 실행에서 다시 안 부른다. 웹 검색은 따로 세는 양이 있어(무료는 자주 막힘)
  // 검색이 막혔다고 글 쓰기까지 막으면 안 된다 (2026-12-11 점검: 검색 실패 한 번에 기본 모델이 꺼졌음)
  async function call(m, body, { retry = true, markDead = true } = {}) {
    for (let i = 0; ; i++) {
      let res;
      try {
        res = await fetchFn(`${BASE}/models/${encodeURIComponent(m)}:generateContent`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) { // 끊김·시간 초과: 바쁨처럼 다룬다(예비 모델로 한 번)
        const slow = err?.name === 'TimeoutError' || err?.name === 'AbortError';
        throw Object.assign(new GeminiError({ httpStatus: 0, apiStatus: slow ? 'TIMEOUT' : 'NETWORK', message: slow ? `${Math.round(timeoutMs / 1000)}초 안에 답이 없어요` : `연결이 끊겼어요 (${err?.cause?.code ?? err?.message ?? err})`, model: m }), { network: true });
      }
      const raw = await res.text();
      let data = {};
      try { data = JSON.parse(raw); } catch { /* 아래에서 원문 일부를 오류로 보여 준다 */ }
      if (res.ok) return data;
      const daily = res.status === 429 && isDailyQuota(data.error);
      if (daily && markDead) dead.add(m);
      if (retry && !daily && RETRY_STATUS.has(res.status) && i < retryDelays.length) {
        await sleep(retryDelayOf(data.error) ?? retryDelays[i]);
        continue;
      }
      throw Object.assign(new GeminiError({ httpStatus: res.status, apiStatus: data.error?.status, message: scrub(data.error?.message ?? raw.slice(0, 300)), model: m }), { daily });
    }
  }

  /** 답 글만 꺼낸다(생각 조각은 뺀다). 거절·잘림은 오류로. */
  function read(data) {
    const blocked = data.promptFeedback?.blockReason;
    if (blocked) throw new Error(`제미나이가 이 요청을 거절했어요 (${blocked}). 문구나 주제를 바꿔 다시 해 주세요.`);
    const cand = data.candidates?.[0];
    if (!cand) throw new Error('제미나이 답이 비어 있어요.');
    if (REFUSED.has(cand.finishReason)) throw new Error(`제미나이가 이 요청을 거절했어요 (${cand.finishReason}). 문구나 주제를 바꿔 다시 해 주세요.`);
    if (cand.finishReason === 'MAX_TOKENS') throw new Error('제미나이 답이 너무 길어 중간에 잘렸어요.');
    const text = (cand.content?.parts ?? []).filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('');
    return { text, cand };
  }

  return {
    name: 'gemini',
    get model() { return active; },
    searchModel,
    async json({ system, prompt, schema, images = [] }) {
      const body = { ...userTurn(system, prompt, images), generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema, ...(thinking ? { thinkingConfig: { thinkingLevel: thinking } } : {}) } };
      let data;
      if (dead.has(active) && backupModel && !dead.has(backupModel) && active !== backupModel) active = backupModel;
      if (dead.has(active)) throw dailyError(active); // 두 모델 모두 오늘 양 끝: 묻지 않고 바로 차선책으로
      try {
        data = await call(active, body);
      } catch (err) {
        // 모델을 찾을 수 없음(404): 구글이 모델을 내렸거나 이름이 틀림 → 예비 모델로 (2026-12-12: 모델 이름이 코드에 고정돼 있어서)
        const gone = err instanceof GeminiError && err.httpStatus === 404;
        const busy = err instanceof GeminiError && (err.network || err.httpStatus === 429 || err.httpStatus >= 500);
        if ((!busy && !gone) || !backupModel || active === backupModel || dead.has(backupModel)) throw err;
        if (gone) dead.add(active);
        log(`${active} 이 ${gone ? '없는 모델이라(이름 확인 필요)' : err.daily ? '오늘 무료 양을 다 써서' : err.network ? `답이 없어서(${err.message})` : '바빠서'} ${backupModel} 로 바꿔요`);
        active = backupModel;
        data = await call(active, body);
      }
      return read(data).text;
    },
    /** 구글 검색을 켜고 묻는다. 출처는 groundingMetadata 에서 모은다. */
    async search({ system, prompt }) {
      const body = { ...userTurn(system, prompt), tools: [{ googleSearch: {} }] };
      let data;
      try {
        data = await call(searchModel, body, { retry: false, markDead: false });
      } catch (err) { // 검색 모델이 없어졌으면 예비 모델로 한 번 (그래도 안 되면 뉴스로 넘어감)
        if (!(err instanceof GeminiError && err.httpStatus === 404) || !backupModel || searchModel === backupModel) throw err;
        log(`검색 모델 ${searchModel} 이 없는 모델이라 ${backupModel} 로 검색해요`);
        data = await call(backupModel, body, { retry: false, markDead: false });
      }
      const { text, cand } = read(data);
      const sources = new Map();
      for (const chunk of cand.groundingMetadata?.groundingChunks ?? []) {
        const url = chunk.web?.uri;
        if (url && !sources.has(url)) sources.set(url, { title: chunk.web.title ?? '', url });
      }
      return { text, sources: [...sources.values()] };
    },
  };
}

/** 제미나이 오류를 알아듣기 쉬운 말로 */
export function explainGeminiError(err) {
  const msg = err.message ?? '';
  if (/API key not valid|API_KEY_INVALID/i.test(msg)) return '제미나이 열쇠(GEMINI_API_KEY)가 맞지 않아요. .env 를 확인해 주세요.';
  if (err.httpStatus === 404) return `제미나이 모델 이름(${err.model})을 찾을 수 없어요. .env 의 GEMINI_MODEL 을 확인해 주세요.`;
  if (err.httpStatus === 403) return `이 제미나이 열쇠로는 쓸 수 없는 기능이에요(무료로는 안 되는 기능일 수 있어요).\n${msg}`;
  if (err.network) return `제미나이와 연결이 안 됐어요: ${err.message}. 조금 뒤에 다시 해 주세요.`;
  if (err.daily) return '제미나이 오늘 무료 양을 다 썼어요. 내일(한국 시간 오후 4~5시쯤 다시 채워짐) 다시 돼요.';
  if (err.httpStatus === 429) return '제미나이 무료 사용량을 다 썼거나 너무 빨리 불렀어요. 잠시 뒤(또는 내일) 다시 해 주세요.';
  if (err.httpStatus >= 500) return '제미나이 서버가 바빠요. 조금 뒤에 다시 해 주세요.';
  return `제미나이 오류 (${err.httpStatus} ${err.apiStatus ?? ''}): ${msg}`;
}

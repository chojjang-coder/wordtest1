// 서버 자동 백업: Upstash Redis(REST)에 단어장 전체를 복사해 둔다.
// 사진은 다루지 않는다. 저장되는 것은 단어·뜻·폴더 이름·학습 기록뿐이다.
//
// 저장 키
//   latest   : 가장 최근 백업 {rev, updatedAt, data}
//   meta     : 가볍게 확인용 {rev, updatedAt, words, folders}
//   snap:날짜 : 그날이 끝났을 때의 상태(30일 보관). 실수로 덮어써도 되돌릴 수 있게 한다.
//   snapindex: 사본 목록 [{date, words, folders}]

const K = {
  latest: 'wordsnap:v1:latest',
  meta: 'wordsnap:v1:meta',
  idx: 'wordsnap:v1:snapindex',
  snap: (d) => `wordsnap:v1:snap:${d}`,
};
const SNAP_TTL_SEC = 30 * 24 * 3600;
const SNAP_KEEP_DAYS = 30;
export const MAX_BACKUP_BYTES = 800 * 1024;
const DATE_RE = /^\d{4}-\d\d-\d\d$/;

const kstDate = (ms) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10);

// 사용자에게 그대로 보여 줄 수 있는 오류(상태 코드 포함)
export class BackupError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; this.userFacing = true; }
}

export function createBackup({ url, token, fetchImpl = fetch, now = () => Date.now() }) {
  const base = String(url || '').trim().replace(/\/+$/, '');
  const tok = String(token || '').trim();
  const enabled = !!(base && tok);

  async function call(path, body) {
    let res;
    try {
      res = await fetchImpl(base + path, {
        method: 'POST',
        headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      });
    } catch (e) {
      console.error('backup: 저장소에 연결하지 못함:', e?.name || '', e?.message || '');
      throw new BackupError('백업 저장소에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
    }
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error('backup: 저장소 오류', res.status, String(j.error || '').slice(0, 120));
      throw new BackupError(res.status === 401 || res.status === 403
        ? '백업 저장소의 접속 정보가 올바르지 않아요. (보호자에게 알려 주세요)'
        : '백업 저장소에서 오류가 났어요. 잠시 후 다시 시도해 주세요.');
    }
    return j;
  }
  const cmd = async (args) => {
    const j = await call('', args);
    if (j.error) throw new BackupError('백업 저장소에서 오류가 났어요. 잠시 후 다시 시도해 주세요.');
    return j.result;
  };
  const pipe = async (cmds) => {
    const arr = await call('/pipeline', cmds);
    if (!Array.isArray(arr) || arr.some((x) => x?.error)) throw new BackupError('백업 저장소에서 오류가 났어요. 잠시 후 다시 시도해 주세요.');
    return arr.map((x) => x.result);
  };
  const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

  function validate(data) {
    if (!data || typeof data !== 'object' || !Array.isArray(data.words) || !Array.isArray(data.folders)) {
      throw new BackupError('백업할 데이터 형식이 올바르지 않아요.', 400);
    }
    if (data.words.length === 0 && data.folders.length === 0) {
      throw new BackupError('빈 단어장은 백업하지 않아요. (서버의 백업을 지우지 않기 위해서예요)', 400);
    }
    if (data.words.length > 5000 || data.folders.length > 1000) throw new BackupError('단어가 너무 많아 백업할 수 없어요.', 413);
    const text = JSON.stringify(data);
    if (Buffer.byteLength(text) > MAX_BACKUP_BYTES) throw new BackupError('백업 용량이 너무 커요.', 413);
    return text;
  }

  async function status() {
    if (!enabled) return { enabled: false };
    const [meta, idx] = await pipe([['GET', K.meta], ['GET', K.idx]]);
    return { enabled: true, meta: parse(meta), snaps: parse(idx) || [] };
  }

  // snapDate가 있으면 그 날짜의 사본, 없으면 최신 백업
  async function get(snapDate) {
    if (snapDate !== undefined && snapDate !== null && !DATE_RE.test(snapDate)) throw new BackupError('날짜 형식이 올바르지 않아요.', 400);
    const raw = await cmd(['GET', snapDate ? K.snap(snapDate) : K.latest]);
    const rec = parse(raw);
    return rec && rec.data ? rec : null;
  }

  // baseRev: 이 기기가 마지막으로 확인한 서버 백업 번호(처음이면 0).
  // 서버의 번호와 다르면 다른 기기가 먼저 바꾼 것이므로 덮어쓰지 않고 충돌로 돌려준다.
  async function put(data, baseRev) {
    const text = validate(data);
    const meta = parse(await cmd(['GET', K.meta]));
    const cur = meta?.rev || 0;
    if (cur !== (Number(baseRev) || 0)) return { conflict: true, meta };

    const t = now();
    // 날짜가 바뀌어 처음 쓰는 경우, 이전 상태를 그 날짜 사본으로 남긴다
    if (meta && kstDate(Date.parse(meta.updatedAt)) !== kstDate(t)) {
      const old = await cmd(['GET', K.latest]);
      if (old) {
        const d = kstDate(Date.parse(meta.updatedAt));
        await cmd(['SET', K.snap(d), old, 'NX', 'EX', SNAP_TTL_SEC]);
        const idx = (parse(await cmd(['GET', K.idx])) || []).filter((x) => x.date !== d);
        idx.push({ date: d, words: meta.words, folders: meta.folders });
        const oldest = kstDate(t - SNAP_KEEP_DAYS * 24 * 3600e3);
        const kept = idx.filter((x) => x.date >= oldest).sort((a, b) => b.date.localeCompare(a.date)).slice(0, SNAP_KEEP_DAYS);
        await cmd(['SET', K.idx, JSON.stringify(kept)]);
      }
    }
    const rev = cur + 1;
    const updatedAt = new Date(t).toISOString();
    const next = { rev, updatedAt, words: data.words.length, folders: data.folders.length };
    await pipe([
      ['SET', K.latest, JSON.stringify({ rev, updatedAt, data: JSON.parse(text) })],
      ['SET', K.meta, JSON.stringify(next)],
    ]);
    return { conflict: false, meta: next };
  }

  // '전체 삭제'를 눌렀을 때: 최신 백업만 지운다(날짜별 사본은 30일 뒤 저절로 사라진다)
  async function del() {
    await pipe([['DEL', K.latest], ['DEL', K.meta]]);
  }

  return { enabled, status, get, put, del };
}

// 导游端 API 客户端：与 admin 端同一套 {code,message,data} 约定。
const TOKEN_KEY = 'guideHubGuideToken';

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

export class ApiError extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) {
    setToken(null);
    if (!location.pathname.endsWith('/login')) location.href = '/login';
    throw new ApiError(401, '未登录或登录已过期');
  }
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    throw new ApiError(-1, `HTTP ${res.status}`);
  }
  if (data && typeof data.code === 'number' && data.code !== 0) {
    throw new ApiError(data.code, data.message || '请求失败');
  }
  return (data?.data ?? null) as T;
}

export function fen2yuan(fen?: number | null): string {
  return ((fen ?? 0) / 100).toFixed(2);
}

export function ts2str(ts?: number | null): string {
  if (!ts) return '-';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

export function ts2date(ts?: number | null): string {
  if (!ts) return '-';
  return new Date(ts).toLocaleDateString('zh-CN');
}

export const ORDER_TYPE_TEXT: Record<string, string> = {
  base: '单景区导览',
  membership: '全国会员',
  theme: '主题讲解',
};

export const COMMISSION_STATUS: Record<string, { text: string; tone?: string }> = {
  pending_settle: { text: '待结算', tone: 'warning' },
  settled: { text: '可提现', tone: 'success' },
  frozen: { text: '冻结', tone: 'danger' },
  revoked: { text: '已撤销' },
  pending_deduct: { text: '待抵扣' },
};

export const WITHDRAWAL_STATUS: Record<string, string> = {
  reviewing: '审核中',
  transferring: '转账处理中',
  paid: '打款成功',
  failed: '明确失败或驳回',
  unknown: '结果不明（处理中）',
  on_hold: '暂停待复核',
};

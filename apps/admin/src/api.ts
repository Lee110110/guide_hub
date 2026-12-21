// 统一 API 客户端：{code,message,data} 包装、token 管理、401 跳登录。
const TOKEN_KEY = 'guideHubAdminToken';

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

/** 金额：分 → 元字符串 */
export function fen2yuan(fen?: number | null): string {
  return ((fen ?? 0) / 100).toFixed(2);
}

export function ts2str(ts?: number | null): string {
  if (!ts) return '-';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

export const ORDER_TYPE_TEXT: Record<string, string> = {
  base: '单景区导览',
  membership: '全国会员',
  theme: '主题讲解',
};

export const COMMISSION_STATUS: Record<string, { text: string; color: string }> = {
  pending_settle: { text: '待结算', color: 'orange' },
  sharing: { text: '分账中', color: 'blue' },
  shared: { text: '已分账', color: 'green' },
  share_failed: { text: '分账失败', color: 'red' },
  frozen: { text: '冻结', color: 'red' },
  revoked: { text: '已撤销', color: 'default' },
  pending_deduct: { text: '待抵扣', color: 'purple' },
};

export const COOPERATION_STATUS: Record<string, { text: string; color: string }> = {
  active: { text: '合作中', color: 'green' },
  paused: { text: '暂停推广', color: 'orange' },
  terminated: { text: '已终止', color: 'default' },
};

export const COMMISSION_EVENT_TYPE: Record<string, string> = {
  created: '生成待结算',
  share_requested: '发起分账',
  share_succeeded: '分账成功',
  share_failed: '分账失败',
  share_retry: '分账重试',
  frozen: '冻结',
  unfrozen: '解冻',
  revoked: '撤销',
  return_requested: '发起回退',
  return_succeeded: '回退成功',
  return_failed: '回退失败/追缴',
  deducted: '追缴抵扣',
};

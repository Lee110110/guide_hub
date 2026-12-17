// 锁客期判定（从订单域拆出，供绑定链与规则共用）
export interface ChainBinding {
  bound_at: number;
  [key: string]: unknown;
}

/** 判定订单支付时间是否在购买者绑定的锁客期内（attribute_days 为空 = 永久） */
export function withinAttributeWindow(
  binding: ChainBinding | null,
  attributeDays: number | null | undefined,
  paidAt: number
): boolean {
  if (!binding) return false;
  if (attributeDays == null) return true;
  return paidAt <= binding.bound_at + attributeDays * 86_400_000;
}

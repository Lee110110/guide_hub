import { useEffect, useState } from 'react';
import { Toast, Dialog, TextArea, Button, ProgressBar } from 'antd-mobile';
import { api, ts2str } from '../api';

// 分佣身份：身份展示 / 一级申请 / 二级升级进度 / 申请记录
export default function DistributorPage() {
  const [d, setD] = useState<any>(null);
  const [apps, setApps] = useState<any[]>([]);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);

  const load = async () => {
    try {
      const [dist, list] = await Promise.all([
        api('GET', '/api/guide/me/distributor'),
        api('GET', '/api/guide/me/applications'),
      ]);
      setD(dist);
      setApps(list ?? []);
    } catch (e: any) {
      Toast.show(e.message);
    }
  };
  useEffect(() => {
    load();
  }, []);

  if (!d) return null;

  const apply = (type: 'new' | 'upgrade') => {
    const isUpgrade = type === 'upgrade';
    Dialog.confirm({
      title: isUpgrade ? '申请升级为一级分佣用户？' : '申请成为一级分佣用户？',
      content: (
        <div style={{ fontSize: 13, color: '#666', lineHeight: 1.7 }}>
          {isUpgrade
            ? `当前累计有效订单 ${d.totalOrders} 单（阈值 ${d.upgradeThreshold} 单）。提交后等待平台审批。`
            : '提交后等待平台审批，通过后您将获得一级分佣身份并可发展二级下线。'}
        </div>
      ),
      onConfirm: async () => {
        setLoading(true);
        try {
          await api('POST', `/api/guide/me/${isUpgrade ? 'apply-upgrade' : 'apply-l1'}`, { reason });
          Toast.show('申请已提交，请等待平台审批');
          setReason('');
          load();
        } catch (e: any) {
          Toast.show(e.message);
        } finally {
          setLoading(false);
        }
      },
    });
  };

  const TIER_INFO: Record<string, { text: string; color: string; bg: string; desc: string }> = {
    l1: { text: '一级分佣用户', color: '#b06a1d', bg: 'linear-gradient(135deg,#ffe3c2,#fff6ed)', desc: '可发展二级下线；下线产生购买时您获得二级比例佣金，自己锁客的订单获得一级比例佣金。' },
    l2: { text: '二级分佣用户', color: '#0e7490', bg: 'linear-gradient(135deg,#c8f1f7,#f0fcfd)', desc: '扫一级邀请码加入。锁客订单按角色比例计佣；累计有效订单达标后可申请升级为一级。' },
  };
  const info = d.tier ? TIER_INFO[d.tier] : null;
  const pendingApp = d.pendingApplication;
  const progressPct = Math.min(100, Math.round(((d.totalOrders ?? 0) / (d.upgradeThreshold || 1)) * 100));

  return (
    <div style={{ padding: 16 }}>
      {/* 身份卡 */}
      <div
        style={{
          background: info?.bg ?? 'linear-gradient(135deg,#e5e7eb,#f9fafb)',
          borderRadius: 16,
          padding: 20,
          color: info?.color ?? '#4b5563',
        }}
      >
        <div style={{ fontSize: 12, opacity: 0.8 }}>当前分佣身份</div>
        <div style={{ fontSize: 24, fontWeight: 800, marginTop: 4 }}>{info?.text ?? '普通用户'}</div>
        {d.roleName && (
          <div style={{ fontSize: 13, marginTop: 4 }}>
            计佣角色：{d.roleName}
            {d.roleStatus === 'inactive' && <span style={{ color: '#ef4444' }}>（已停用）</span>}
          </div>
        )}
        {(d.level1Bps != null || d.level2Bps != null) && (
          <div style={{ fontSize: 13, marginTop: 4 }}>
            一级比例 {(d.level1Bps / 100).toFixed(0)}% · 二级比例 {(d.level2Bps / 100).toFixed(0)}%
          </div>
        )}
        <div style={{ fontSize: 12, marginTop: 8, lineHeight: 1.7, opacity: 0.85 }}>
          {info?.desc ?? '扫码购买不产生佣金。申请成为分佣用户后，您的物料码扫码订单才参与计佣。'}
        </div>
      </div>

      {/* 未申请 / 申请被拒 → 申请入口 */}
      {!d.tier && !pendingApp && (
        <div style={{ background: '#fff', borderRadius: 16, padding: 16, marginTop: 12 }}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>申请成为一级分佣用户</div>
          <div style={{ fontSize: 12, color: '#999', marginBottom: 8, lineHeight: 1.7 }}>
            填写申请理由（如导游资质、推广渠道等），平台审批通过后即可获得专属物料码与一级身份。
          </div>
          <TextArea
            placeholder="申请理由（选填，便于平台审核）"
            value={reason}
            onChange={setReason}
            rows={3}
            maxLength={200}
            showCount
          />
          <Button color="primary" block size="large" style={{ marginTop: 12 }} loading={loading} onClick={() => apply('new')}>
            提交申请
          </Button>
        </div>
      )}

      {/* 待审核提示 */}
      {pendingApp && (
        <div style={{ background: '#fff7e6', borderRadius: 16, padding: 16, marginTop: 12, fontSize: 13, color: '#874d00', lineHeight: 1.8 }}>
          <div style={{ fontWeight: 700 }}>申请审核中</div>
          类型：{pendingApp.type === 'upgrade' ? '二级升级一级' : '直接申请一级'}
          <br />
          提交时间：{ts2str(pendingApp.created_at)}
          <br />
          审批通过后身份自动生效，无需重复提交。
        </div>
      )}

      {/* 二级升级进度 */}
      {d.tier === 'l2' && !pendingApp && (
        <div style={{ background: '#fff', borderRadius: 16, padding: 16, marginTop: 12 }}>
          <div style={{ fontWeight: 700, marginBottom: 10 }}>升级进度（二级 → 一级）</div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#666', marginBottom: 6 }}>
            <span>累计有效订单 {d.totalOrders} 单</span>
            <span>阈值 {d.upgradeThreshold} 单</span>
          </div>
          <ProgressBar
            percent={progressPct}
            style={{ ['--adm-color-primary' as any]: '#ff7a2f' }}
          />
          {d.totalOrders >= d.upgradeThreshold ? (
            <>
              <div style={{ fontSize: 12, color: '#16a34a', margin: '10px 0' }}>✓ 已达升级阈值，可提交升级申请</div>
              <TextArea
                placeholder="升级申请理由（选填）"
                value={reason}
                onChange={setReason}
                rows={3}
                maxLength={200}
                showCount
              />
              <Button color="primary" block size="large" style={{ marginTop: 12 }} loading={loading} onClick={() => apply('upgrade')}>
                申请升级为一级
              </Button>
            </>
          ) : (
            <div style={{ fontSize: 12, color: '#999', marginTop: 10, lineHeight: 1.7 }}>
              还差 {d.upgradeThreshold - d.totalOrders} 单即可申请升级。
            </div>
          )}
        </div>
      )}

      {/* 上级信息 */}
      {d.tier === 'l2' && (
        <UplineCard />
      )}

      {/* 申请记录 */}
      {apps.length > 0 && (
        <div style={{ background: '#fff', borderRadius: 16, padding: 16, marginTop: 12 }}>
          <div style={{ fontWeight: 700, marginBottom: 10 }}>申请记录</div>
          {apps.map((a: any) => (
            <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid #f2f3f5', fontSize: 13 }}>
              <div>
                <div>{a.type === 'upgrade' ? '二级升级' : '直接申请'}</div>
                <div style={{ fontSize: 11, color: '#999' }}>{ts2str(a.created_at)}</div>
              </div>
              <div>
                {a.status === 'pending' ? (
                  <span style={{ color: '#fa8c16' }}>审核中</span>
                ) : a.status === 'approved' ? (
                  <span style={{ color: '#16a34a' }}>已通过</span>
                ) : (
                  <span style={{ color: '#ef4444' }}>已拒绝{a.note ? `（${a.note}）` : ''}</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <div style={{ fontSize: 12, color: '#999', marginTop: 12, lineHeight: 1.7 }}>
        如对身份或比例有疑问，请在「反馈」页提交，或通过小程序「联系客服」处理。
      </div>
    </div>
  );
}

function UplineCard() {
  const [upline, setUpline] = useState<any>(null);
  useEffect(() => {
    api('GET', '/api/guide/me/upline').then((r) => setUpline(r?.upline)).catch(() => {});
  }, []);
  if (upline === null) return null;
  return (
    <div style={{ background: '#fff', borderRadius: 16, padding: 16, marginTop: 12, fontSize: 13 }}>
      <div style={{ fontWeight: 700, marginBottom: 6 }}>我的分佣上级</div>
      {upline ? (
        <div style={{ color: '#666' }}>
          {upline.name || upline.userId}
          {upline.roleName ? `（${upline.roleName}）` : ''}
          <span style={{ color: '#999', fontSize: 12 }}> · 永久绑定，变更请联系平台客服</span>
        </div>
      ) : (
        <div style={{ color: '#999' }}>—（无上级）</div>
      )}
    </div>
  );
}

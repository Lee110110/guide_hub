// 收款微信授权适配器：mock / wechat 双模式。
// mock：生成稳定的模拟 openId（演示与验收用，正式接入后切换）。
// wechat：公众号网页授权 code 换 openId（需要已认证服务号 + 网页授权域名；
//         对接时在 exchangeOpenId 实现 oauth2/access_token 调用）。
import { randCode } from '../config.js';

export interface WechatIdentity {
  openid: string;
  mode: 'mock' | 'wechat';
}

export function resolveWechatOpenId(mode: 'mock' | 'wechat', input: { code?: string }): WechatIdentity {
  if (mode === 'wechat') {
    if (!input.code) throw new Error('缺少微信授权 code');
    return exchangeOpenId(input.code);
  }
  return { openid: `oMock${randCode(22)}`, mode: 'mock' };
}

/** 正式模式：code 换 openid（微信通道开通时实现并替换此函数体） */
function exchangeOpenId(code: string): WechatIdentity {
  // TODO(对接时实现)：GET https://api.weixin.qq.com/sns/oauth2/access_token
  //   ?appid=服务号AppID&secret=AppSecret&code=...&grant_type=authorization_code
  // 取 openid 返回；同时可校验 scope 是否包含 snsapi_base/snsapi_userinfo
  throw new Error(`wechat 模式未实现：请先在 wechatAuthAdapter 实现代码换 openId（code=${code}）`);
}

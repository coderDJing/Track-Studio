export const neteaseLoginMethods = ['app', 'wechat', 'qq', 'weibo', 'sms', 'email'] as const
export type NeteaseLoginMethod = (typeof neteaseLoginMethods)[number]
export type NeteaseSocialMethod = Extract<NeteaseLoginMethod, 'wechat' | 'qq' | 'weibo'>

export function isNeteaseSocialMethod(method: string): method is NeteaseSocialMethod {
  return method === 'wechat' || method === 'qq' || method === 'weibo'
}

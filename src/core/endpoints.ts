/**
 * 接続先の URL。環境変数で差し替えられる。未設定か空なら公開サービスの URL。
 * .env の読み込み（dotenv）より先に評価されないよう、使うたびに読む。
 */
export interface Endpoint {
  key: string;
  defaultUrl: string;
}

export const ENDPOINTS = {
  /** 投稿するときだけ叩く。 */
  live: { key: "BSKY_SERVICE_URL", defaultUrl: "https://bsky.social" },
  /** 読み取り専用。認証不要で getFollowers / getAuthorFeed を叩ける。 */
  public: {
    key: "BSKY_APPVIEW_URL",
    defaultUrl: "https://public.api.bsky.app",
  },
  plc: { key: "PLC_DIRECTORY_URL", defaultUrl: "https://plc.directory" },
} satisfies Record<string, Endpoint>;

/** 末尾のスラッシュは落とす。http / https の URL でなければ投げる。 */
export function readEndpoint(
  endpoint: Endpoint,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const value = env[endpoint.key] || endpoint.defaultUrl;
  // 値は出さない（URL に認証情報が入っていることがある）。
  if (!URL.canParse(value) || !/^https?:$/.test(new URL(value).protocol)) {
    throw new Error(`invalid ${endpoint.key} (http or https URL)`);
  }
  return value.replace(/\/+$/, "");
}

export const liveService = () => readEndpoint(ENDPOINTS.live);
export const publicService = () => readEndpoint(ENDPOINTS.public);
export const plcDirectory = () => readEndpoint(ENDPOINTS.plc);

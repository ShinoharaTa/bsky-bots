import { AtpAgent, type ComAtprotoServerCreateSession } from "@atproto/api";
import type { BotCredentials } from "./config.js";
import { liveService, publicService } from "./endpoints.js";

/** 投稿用。--live のときだけ BSKY_SERVICE_URL（既定 bsky.social）に繋いで login する。 */
export function createAgent(live: boolean): AtpAgent {
  return new AtpAgent({ service: live ? liveService() : publicService() });
}

/**
 * 読み取り用（フォロワー取得）。--live でも dry-run でも公開エンドポイントに揃え、
 * 取得結果が実行モードで変わらないようにする。login しない。
 */
export function createReadAgent(): AtpAgent {
  return new AtpAgent({ service: publicService() });
}

/** login は --live のときだけ呼ぶ。失敗したら null。 */
export async function login(
  agent: AtpAgent,
  credentials: BotCredentials,
): Promise<ComAtprotoServerCreateSession.OutputSchema | null> {
  try {
    const { success, data } = await agent.login({
      identifier: credentials.identifier,
      password: credentials.password,
    });
    return success ? data : null;
  } catch {
    return null;
  }
}

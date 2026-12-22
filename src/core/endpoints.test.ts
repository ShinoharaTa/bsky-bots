import { describe, expect, it } from "vitest";
import { ENDPOINTS, readEndpoint } from "./endpoints.js";

describe("readEndpoint", () => {
  it("未設定・空文字なら既定の URL", () => {
    expect(readEndpoint(ENDPOINTS.live, {})).toBe("https://bsky.social");
    expect(readEndpoint(ENDPOINTS.plc, { PLC_DIRECTORY_URL: "" })).toBe(
      "https://plc.directory",
    );
  });

  it("環境変数で差し替え、末尾のスラッシュを落とす", () => {
    expect(
      readEndpoint(ENDPOINTS.public, {
        BSKY_APPVIEW_URL: "http://10.0.0.5:3000/",
      }),
    ).toBe("http://10.0.0.5:3000");
  });

  it("http / https の URL でなければ、値を出さずに投げる", () => {
    for (const value of ["bsky.social", "ftp://secret.example"]) {
      expect(() =>
        readEndpoint(ENDPOINTS.live, { BSKY_SERVICE_URL: value }),
      ).toThrow(/^invalid BSKY_SERVICE_URL \(http or https URL\)$/);
    }
  });
});

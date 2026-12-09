// @ts-check
import { defineConfig } from "astro/config";
import { loadEnv } from "vite";

// 개발용 모의 서버 연결(F6). MOCK_PROXY_TARGET이 있을 때만 켠다.
// 모의 서버(npm run mock)는 CORS를 주지 않으므로 /v1, /__mock 요청을 같은 출처로 받아 넘긴다.
// 모의 서버가 요구하는 x-mock-requester가 없으면 MOCK_REQUESTER(기본 synthetic-requester-01)를 붙인다.
// 실제 서버 연결(F7)에는 쓰지 않는다. 값은 환경 변수나 .env에서 MOCK_ 접두어로 읽는다.
// .env는 실행 위치가 아니라 이 파일이 있는 폴더에서 읽는다.
const env = loadEnv("development", decodeURIComponent(new URL(".", import.meta.url).pathname), ["MOCK_"]);
const mockTarget = env["MOCK_PROXY_TARGET"];
const mockRequester = env["MOCK_REQUESTER"] ?? "synthetic-requester-01";

/** @param {string} target @returns {import('vite').ProxyOptions} */
const toMock = (target) => ({
  target,
  changeOrigin: true,
  // 넘기기 전에 요청 머리글을 채운다. 아무것도 돌려주지 않으면 그대로 모의 서버로 넘어간다.
  bypass(req) {
    if (!req.headers["x-mock-requester"]) req.headers["x-mock-requester"] = mockRequester;
  },
});

export default defineConfig({
  vite: mockTarget ? { server: { proxy: { "/v1": toMock(mockTarget), "/__mock": toMock(mockTarget) } } } : {},
});

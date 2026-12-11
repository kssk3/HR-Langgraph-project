// @ts-check
import { readFileSync } from "node:fs";
import { defineConfig } from "astro/config";
import { loadEnv } from "vite";

// 개발용 모의 서버 연결(F6). MOCK_PROXY_TARGET이 있을 때만 켠다.
// 모의 서버(npm run mock)는 CORS를 주지 않으므로 /v1, /__mock 요청을 같은 출처로 받아 넘긴다.
// 모의 서버가 요구하는 x-mock-requester가 없으면 MOCK_REQUESTER(기본 synthetic-requester-01)를 붙인다.
// .env는 실행 위치가 아니라 이 파일이 있는 폴더에서 읽는다.
const env = loadEnv("development", decodeURIComponent(new URL(".", import.meta.url).pathname), ["MOCK_", "SYNTHETIC_PROXY_TARGET", "PUBLIC_API_BASE_URL"]);
const mockTarget = env["MOCK_PROXY_TARGET"];
const syntheticTarget = env["SYNTHETIC_PROXY_TARGET"];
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

// F7: 브라우저는 같은 출처에 요청하고, 로컬 개발 서버가 Fastify 합성 인증을 붙인다.
/** @param {string} target @param {string} token @returns {import('vite').ProxyOptions} */
function toSynthetic(target, token) {
  const targetPort = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/?$/.exec(target)?.[1];
  if (!targetPort || Number(targetPort) > 65535 || !/^[a-fA-F0-9]{32,}$/.test(token)) {
    throw new Error("Set SYNTHETIC_PROXY_TARGET to http://127.0.0.1:<port> and put at least 32 hex digits in .env.fastify-token.");
  }
  return {
    target,
    changeOrigin: true,
    bypass(req) {
      const { host, origin } = req.headers;
      const fetchSite = req.headers["sec-fetch-site"];
      const url = req.url ?? "";
      if (req.socket.remoteAddress !== "127.0.0.1" || !host || !/^127\.0\.0\.1(?::[0-9]+)?$/.test(host)) return false;
      const sameOrigin = `http://${host}`;
      if ((origin && origin !== sameOrigin) || (fetchSite && fetchSite !== "same-origin")) return false;

      const submit = req.method === "POST" && url === "/v1/candidate/screen" && origin === sameOrigin
        && /^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? "");
      const lookup = req.method === "GET" && /^\/v1\/candidate\/[a-zA-Z0-9_-]+\/dossier$/.test(url);
      if (!submit && !lookup) return false;

      req.headers.authorization = `Bearer ${token}`;
      delete req.headers.cookie;
      return undefined;
    },
  };
}

if (syntheticTarget && (mockTarget || env["PUBLIC_API_BASE_URL"])) {
  throw new Error("Unset MOCK_PROXY_TARGET and PUBLIC_API_BASE_URL when SYNTHETIC_PROXY_TARGET is set.");
}

// Astro는 디버그 모드에서 셸과 .env의 값을 출력할 수 있다. 이 파일은 두 로딩 대상에서 제외된다.
function readSyntheticToken() {
  try {
    return readFileSync(new URL(".env.fastify-token", import.meta.url), "utf8").trim();
  } catch {
    throw new Error("Put the Fastify synthetic token in frontend/.env.fastify-token.");
  }
}

const proxy = syntheticTarget
  ? { "^/v1/candidate(?:/|$)": toSynthetic(syntheticTarget, readSyntheticToken()) }
  : mockTarget
    ? { "/v1": toMock(mockTarget), "/__mock": toMock(mockTarget) }
    : {};

export default defineConfig({
  ...(syntheticTarget ? { server: { host: "127.0.0.1" } } : {}),
  vite: {
    server: { proxy, ...(syntheticTarget ? { cors: false } : {}) },
    ...(syntheticTarget ? { preview: { proxy: {} } } : {}),
  },
});

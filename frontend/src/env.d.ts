interface ImportMetaEnv {
  readonly PUBLIC_API_BASE_URL: string;
  // 자동 조회 간격(ms). 없으면 2000. E2E에서만 짧게 준다.
  readonly PUBLIC_POLL_MS?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}

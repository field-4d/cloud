/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_FIELD4D_API_BASE?: string;
  readonly VITE_FIELD4D_ALERT_AI_BASE?: string;
  readonly VITE_FIELD4D_ALERT_SERVICE_BASE?: string;
  readonly VITE_FIELD4D_OWNER?: string;
  readonly VITE_FIELD4D_MAC_ADDRESS?: string;
  readonly VITE_FIELD4D_PI?: string;
  readonly VITE_FIELD4D_PI_NAME?: string;
  readonly VITE_FIELD4D_PI_LABEL?: string;
  readonly VITE_FIELD4D_USER_EMAIL?: string;
  readonly VITE_FIELD4D_EMAIL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

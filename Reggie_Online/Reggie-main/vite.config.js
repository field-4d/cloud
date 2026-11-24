import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig(function (_a) {
    var mode = _a.mode;
    var env = loadEnv(mode, ".", "");
    var aiTarget = env.VITE_FIELD4D_ALERT_AI_PROXY_TARGET || "http://127.0.0.1:".concat(env.ALERT_AI_PORT || "8787");
    return {
        plugins: [react()],
        server: {
            port: 5173,
            strictPort: true,
            proxy: {
                "/field4d": {
                    target: "http://localhost:5174",
                    changeOrigin: true,
                    ws: true,
                },
                "/api/ai": {
                    target: aiTarget,
                    changeOrigin: true,
                },
                "/api/alerts": {
                    target: aiTarget,
                    changeOrigin: true,
                },
                "/api": {
                    target: "http://localhost:5174",
                    changeOrigin: true,
                },
            },
        },
    };
});

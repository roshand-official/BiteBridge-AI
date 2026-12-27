import { loadEnv } from "./config/env.js";
import { createMcpHttpApp } from "./server.js";

const env = loadEnv();
const app = createMcpHttpApp(env);

export default app;

// Saves the backend OpenAPI spec to ui/openapi.json; tests compare UI
// defaults against it. Uses the same backend URL as openapi-ts.config.ts.
import { writeFileSync } from "node:fs";
import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd());
const backendUrl = (
    process.env.BACKEND_URL ||
    process.env.NEXT_PUBLIC_BACKEND_URL ||
    "http://127.0.0.1:8000"
).replace(/\/+$/, "");

const response = await fetch(`${backendUrl}/api/v1/openapi.json`);
if (!response.ok) throw new Error(`OpenAPI fetch failed: ${response.status}`);
const spec = await response.json();
writeFileSync("openapi.json", JSON.stringify(spec, null, 2) + "\n");
console.log("Saved openapi.json");

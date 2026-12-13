import { LangfuseClient } from "@langfuse/client";
import { getGlobalLogger, LogLevel } from "@langfuse/core";
import { pinPrompts, type Role } from "./pins.js";
import type { PromptSource } from "./source.js";

const PROMPT_NAMES: Record<Role, string> = { tech: "screen-tech", hr: "screen-hr" };

let client: LangfuseClient | undefined;

async function getTextPrompt(role: Role, selector: { label: string } | { version: number }) {
    if (!client) {
        // Keep SDK configuration and fetch errors out of the process logs.
        getGlobalLogger().setLevel(LogLevel.NONE);
        client = new LangfuseClient({ timeout: 5 });
    }
    const prompt = await client.prompt.get(PROMPT_NAMES[role], {
        ...selector,
        cacheTtlSeconds: 0,
    });
    if (prompt.type !== "text" || !Number.isSafeInteger(prompt.version) || prompt.version < 1) {
        throw new Error("Langfuse returned an invalid text prompt");
    }
    if ("version" in selector && prompt.version !== selector.version) {
        throw new Error("Langfuse returned a different prompt version");
    }
    return prompt;
}

export function langfusePromptSource(label = "production"): PromptSource {
    return {
        pin: () => pinPrompts(async (role) => {
            const prompt = await getTextPrompt(role, { label });
            return prompt.version;
        }),
        render: async (role, pins, vars) => {
            const prompt = await getTextPrompt(role, { version: pins[role] });
            return prompt.compile(vars);
        },
    };
}

import { hrPrompt } from "./hr.js";
import type { Pins, Role } from "./pins.js";
import { techPrompt } from "./tech.js";

export type PromptVars = { facts: string; band: string };

export interface PromptSource {
    pin(): Promise<Pins>;
    render(role: Role, pins: Pins, vars: PromptVars): Promise<string>;
}

const CODE_PROMPT_VERSION = 1;

export const codePromptSource: PromptSource = {
    pin: async () => ({ tech: CODE_PROMPT_VERSION, hr: CODE_PROMPT_VERSION }),
    render: async (role, pins, { facts, band }) => {
        if (pins[role] !== CODE_PROMPT_VERSION) {
            throw new Error("pinned code prompt version is unavailable");
        }
        const prompt = role === "tech" ? techPrompt : hrPrompt;
        return prompt(facts, band);
    },
};

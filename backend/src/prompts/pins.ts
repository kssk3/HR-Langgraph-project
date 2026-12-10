import type { Pins, Role } from "../graph/types.js";

export type { Pins, Role };

export async function pinPrompts(
    lookup: (role: Role) => Promise<number>,
): Promise<Pins> {
    const [tech, hr] = await Promise.all([lookup("tech"), lookup("hr")]);

    return { tech, hr };
}

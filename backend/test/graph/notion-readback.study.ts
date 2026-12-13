import { expect } from "vitest";
import type { CardPublisher, CardRef } from "../../src/adapters/card-publisher";

export async function expectSameFinalCard(
    publisher: CardPublisher,
    key: string,
    first: CardRef,
): Promise<void> {
    const confirmed = await publisher.find("final", key);
    expect(confirmed).toEqual({ pageId: first.pageId, url: first.url });
}

export type CardKind = 'approval' | 'final';

export interface CardRef {
  pageId: string;
  url: string;
}

export interface ScreeningCard {
  kind: CardKind;
  key: string;
  title: string;
  sections: readonly string[];
}

export interface CardPublisher {
  find(kind: CardKind, key: string): Promise<CardRef | null>;
  // Validate and prepare the request without writing remotely. The returned operation performs the write.
  prepareCreate?(card: ScreeningCard): () => Promise<CardRef>;
  create(card: ScreeningCard): Promise<CardRef>;
}

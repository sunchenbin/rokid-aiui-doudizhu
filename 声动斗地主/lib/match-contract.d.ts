export type Card = { id: string; rank: number; suit: 'spade' | 'heart' | 'club' | 'diamond' | 'joker' };
export type Action = { type: 'bid'; score: 0 | 1 | 2 | 3 } | { type: 'play'; cardIds: string[] } | { type: 'pass' };
export type PublicEvent = { player: number; text: string; type: string };
export interface MatchSnapshot {
  matchId: string;
  mode: 'local' | 'online';
  revision: number;
  phase: 'bidding' | 'playing' | 'finished';
  current: number;
  landlord: number | null;
  highBid: number;
  bids: (number | null)[];
  multiplier: number;
  winner: number | null;
  hand: Card[];
  bottom: Card[];
  lastPlay: { player: number; cards: Card[]; combo: { type: string; main: number; size: number; length: number; label: string } } | null;
  players: { id: number; name: string; count: number; role: string; lastAction: string }[];
  lastEvent: PublicEvent | null;
  history: PublicEvent[];
  result: Record<string, unknown> | null;
}
export interface MatchTransport {
  getSnapshot(): MatchSnapshot;
  subscribe(listener: (snapshot: MatchSnapshot) => void): () => void;
  send(action: Action, expectedRevision: number): Promise<MatchSnapshot>;
  suggest(): Promise<string[]>;
  pause(): void;
  resume(): void;
  close(): void;
}
export type ClientMessage =
  | { type: 'match.join'; protocol: 1; queue: 'landlord'; partyId?: string }
  | { type: 'match.action'; protocol: 1; matchId: string; requestId: string; expectedRevision: number; action: Action }
  | { type: 'match.resume'; protocol: 1; matchId: string; lastRevision: number }
  | { type: 'match.leave'; protocol: 1; matchId: string };
export type ServerMessage =
  | { type: 'queue.updated'; members: number; capacity: 3 }
  | { type: 'match.snapshot'; requestId?: string; snapshot: MatchSnapshot }
  | { type: 'match.error'; requestId?: string; code: 'STALE_REVISION' | 'INVALID_ACTION' | 'UNAUTHORIZED'; message: string };

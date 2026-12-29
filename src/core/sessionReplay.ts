/** The chat as it was before message `count`: later choices belong to later messages. */
export function sessionUpTo<T extends {
  messages: ReadonlyArray<{ id?: string }>;
  worldManualEvents?: ReadonlyArray<{ atMessageId: string | null }>;
  backdropEvents?: ReadonlyArray<{ atMessageId: string | null }>;
}>(session: T, count: number): T {
  const later = new Set(session.messages.slice(count).map((m) => m.id));
  const kept = <E extends { atMessageId: string | null }>(events: ReadonlyArray<E> | undefined) =>
    events?.filter((e) => e.atMessageId === null || !later.has(e.atMessageId));
  return {
    ...session,
    messages: session.messages.slice(0, count),
    ...(session.worldManualEvents ? { worldManualEvents: kept(session.worldManualEvents) } : {}),
    ...(session.backdropEvents ? { backdropEvents: kept(session.backdropEvents) } : {}),
  };
}

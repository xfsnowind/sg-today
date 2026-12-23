/** What a mocked `.upsert()` returns: awaitable as it is, and after `.select("id")`. */
export const upsertReply = () =>
  Object.assign(Promise.resolve({ error: null }), {
    select: async () => ({ data: [], error: null }),
  });

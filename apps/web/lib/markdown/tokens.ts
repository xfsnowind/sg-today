// Rough token estimate for the `x-markdown-tokens` response header.
// We use OpenAI's ~4-chars-per-token rule of thumb — accurate to within a few
// percent across English prose / markdown without dragging in a 1MB BPE
// tokenizer. Codepoint length (via spread) avoids double-counting emoji that
// JavaScript stores as UTF-16 surrogate pairs.
export function estimateTokens(text: string): number {
  if (text.length === 0) return 0;
  const codepoints = [...text].length;
  return Math.ceil(codepoints / 4);
}

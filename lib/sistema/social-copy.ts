const HASHTAG = /#[\p{L}\p{N}_]+/gu

export function splitSocialCopy(copy?: string | null) {
  const full = copy || ""
  return {
    hashtags: full.match(HASHTAG) || [],
    // Conserva los párrafos: solo limpia los huecos que dejan los hashtags.
    text: full.replace(HASHTAG, "").replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim(),
  }
}

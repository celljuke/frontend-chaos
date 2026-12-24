// Heading anchors as GitHub writes them, so the same links work there and in the built guide.
export function slugger() {
  const seen = new Map();
  return (label) => {
    const slug = label
      .replace(/&[a-z0-9#]+;/gi, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
      .trim()
      .replace(/\s/g, "-");
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    return count ? slug + "-" + count : slug;
  };
}

const stopWords = new Set(
  'a an the is are was were be been being do does did can could would should will shall may might i me my we our you your it its they their this that these those what which who how when where why please tell about to of for in on at by with from and or as have has had any many much کی کے کا کیا ہے ہیں میں کو سے پر اور ایک کون کب مجھے'.split(
    ' ',
  ),
);
export function queryTerms(query: string): string[] {
  const words =
    query
      .normalize('NFC')
      .toLocaleLowerCase('en')
      .match(/[\p{L}\p{N}]+(?:[-_.@][\p{L}\p{N}]+)*/gu) ?? [];
  return [...new Set(words.filter((word) => !stopWords.has(word)))].slice(0, 24);
}
export function lexicalQuery(terms: string[]): string {
  return terms.map((term) => '"' + term + '"').join(' OR ');
}

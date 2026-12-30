/** Position of a size label from smallest to largest. Mirrors `SizeOrder.cs` on the API. */
export function sizeRank(label: string | null | undefined): number {
  const text = (label ?? "").trim().toUpperCase();
  const letter = /^(?:([1-9])X|(X{0,9}))([SL]|(?<!X)M)(\s*[/-].+)?$/.exec(text);
  if (letter) {
    const x = letter[1] ? Number(letter[1]) : letter[2].length;
    const base = letter[3] === "S" ? 100 - x : letter[3] === "M" ? 200 : 300 + x;
    return base + (letter[4] ? 0.5 : 0);
  }
  const number = /\d{1,6}(\.\d{1,3})?/.exec(text);
  return number ? 1000 + Number(number[0]) : Number.MAX_VALUE;
}

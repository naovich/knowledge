/** E16-US12: server disclosures name internal services ("S3 mock — pas une IA", "Plan proposé par IA (S3)").
 * Shown to the learner, each known value becomes a plain French phrase; the server values stay untouched. */
const disclosures:Record<string,string>={
  'S3 mock — pas une IA':'Mode démonstration, sans IA',
  'S3 mock — not AI':'Mode démonstration, sans IA',
  'S3 model — read-only preview':'Proposé par l’IA, aperçu à relire',
  'Plan proposé par IA (S3)':'Plan proposé par l’IA',
};
export function plainDisclosure(text:string){
  const known=disclosures[text.trim()];
  if(known)return known;
  if(/\bmock\b/iu.test(text))return 'Mode démonstration, sans IA';
  if(/\bmodel\b/iu.test(text))return 'Proposé par l’IA';
  return withoutServiceNames(text);
}
/** Removes internal service names (S1…S4) from a server message. */
export function withoutServiceNames(text:string){
  return text.replace(/\s*\((?:S1|S2|S3|S4)\)/gu,'').replace(/\b(?:S1|S2|S3|S4)\b ?/gu,'').trim();
}

/** E16-US12: S1 numbers prepared passages b0001, b0002… in document order. The learner sees « passage 7 », the same
 * number as in the source reader, instead of the raw identifier. Unknown identifiers fall back to the given position. */
export function passageNumber(blockId:string,fallback?:number){
  const match=/^b0*(\d+)$/u.exec(blockId);
  return match?Number(match[1]):fallback;
}
export function passageLabel(blockId:string,fallback?:number,capital=true){
  const number=passageNumber(blockId,fallback);
  return (capital?'Passage':'passage')+(number!==undefined?' '+number:' cité');
}

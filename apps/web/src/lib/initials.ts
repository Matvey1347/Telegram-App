/** Up to two letters for an avatar without a picture: "Дом и уют" is "ДИ", "@drug_demo" is "DD". */
export function initials(name: string) {
  return name.replace(/[^\p{L}\p{N}\s_·]/gu, "").split(/[\s_·]+/).filter(Boolean).slice(0, 2)
    .map((word) => [...word][0]).join("").toUpperCase() || "?";
}

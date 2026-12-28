import type { Character } from "../../domain/types"

/** 空值表示不限；“全部”等自由输入的词也可作为真实筛选条件。 */
export function filterCharacters(characters: Character[], status: string, query: string, role: string) {
  const needle = query.trim().toLowerCase()
  return characters.filter((character) => {
    if (status && character.status.trim() !== status) return false
    if (role && character.role.trim() !== role) return false
    if (!needle) return true
    const text = `${character.name} ${character.aliases.join(" ")}`.toLowerCase()
    return text.includes(needle)
  })
}

export function filterChoices(label: string, values: string[], selected: string) {
  // 侧栏编辑或删除最后一个匹配项时，仍能看到并清除当前条件。
  const unique = new Set([...values, selected].map(value => value.trim()).filter(Boolean))
  return [{ value: "", label }, ...Array.from(unique, value => ({ value, label: value }))]
}
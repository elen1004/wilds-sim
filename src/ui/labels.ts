import { WEAPON_KIND_KO } from "../data/schema.ts";
import type { OwnedTalisman } from "../data/talismans.ts";
import type { GameIndex } from "../core/build.ts";

export const WEAPON_KIND_LABEL = WEAPON_KIND_KO;

export const SPECIAL_LABEL: Record<string, string> = {
  fire: "불", water: "물", ice: "얼음", thunder: "번개", dragon: "용",
  poison: "독", paralysis: "마비", sleep: "수면", blastblight: "폭파",
};

const CIRCLED = ["", "①", "②", "③"];
export const slotMark = (size: number) => CIRCLED[size] ?? String(size);
export const slotsText = (slots: number[]) => (slots.length ? slots.map(slotMark).join("") : "—");

export function talismanLabel(t: OwnedTalisman, ix: GameIndex): string {
  const skills = t.skills.map((s) => `${ix.skill.get(s.skillId)?.name.ko ?? "?"} Lv${s.level}`).join(" / ");
  const slots = t.slots.map((s) => (s.kind === "weapon" ? "무" : "방") + slotMark(s.size)).join(" ");
  return `[R${t.rarity}] ${skills}${slots ? "  · " + slots : ""}`;
}

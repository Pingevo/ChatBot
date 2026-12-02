export interface PersonaStyle {
  persona_text: string;
  friendliness: number;
  length: "short" | "medium" | "long";
  detail_level: number;
  voice: "male" | "female";
}

export const DEFAULT_PERSONA_STYLE: PersonaStyle = {
  persona_text: "",
  friendliness: 50,
  length: "medium",
  detail_level: 50,
  voice: "male",
};

export const ITIME_TEAM_DEPARTMENTS = [
  "Customer Service",
  "Technical Service",
  "Sale Support",
] as const;

export type ItimeTeamDepartment = typeof ITIME_TEAM_DEPARTMENTS[number];

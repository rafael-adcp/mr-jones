import { listFrom } from "../environment.js";
import { gitHubApi } from "../github.js";
import { Refusal } from "../refusal.js";

// https://docs.github.com/en/rest/teams/members
async function isActiveMember(team, login) {
  const [organization, slug] = team.split("/");
  const api = gitHubApi(process.env.MRJONES_APPROVER_TEAM_TOKEN);
  // Any failure counts as "no": the gate fails closed.
  const { state } = await api.get(`/orgs/${organization}/teams/${slug}/memberships/${login}`).catch(() => ({}));
  return state === "active";
}

export async function assertApprover(login) {
  if (!listFrom("MRJONES_APPROVERS").includes(login)) throw new Refusal(`@${login} is not an approver`);
  const team = process.env.MRJONES_APPROVER_TEAM;
  if (team && !(await isActiveMember(team, login))) {
    throw new Refusal(`@${login} is not an active member of ${team}, or that could not be checked`);
  }
}

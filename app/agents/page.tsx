import { AgentTokenManager } from "./agent-token-manager";
import { OwnerPage } from "@/components/home/owner-page";

export const metadata = {
  title: "Agent Tokens · Laniameda",
};

export default function AgentsPage() {
  return <OwnerPage><AgentTokenManager /></OwnerPage>;
}

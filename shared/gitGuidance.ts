export interface GitGuidance {
  title: string;
  explanation: string;
  steps: string[];
  action?: "pull" | "conflicts" | "connect";
}

// Classify the full Git output before the API truncates technical details.
export function gitGuidance(output: string): GitGuidance | undefined {
  if (/TF402455|protected branch|branch polic|pull request.*required|pushes.*not permitted|pre-receive hook declined/i.test(output)) {
    return {
      title: "Azure DevOps blocked this push",
      explanation: "The remote requires branch rules or checks to be satisfied before accepting these commits.",
      steps: ["Read the technical details below for the rule that blocked the push.", "Push your work to a feature branch and create a pull request if direct pushes are restricted.", "Complete the required reviews and checks, or ask your repository administrator about the rule."],
    };
  }
  if (/non-fast-forward|\(fetch first\)|remote contains work|tip of your current branch is behind|updates were rejected.*behind/is.test(output)) {
    return {
      title: "Push rejected: the remote has new commits",
      explanation: "Azure DevOps has commits that your local branch does not include. Git stopped this push to protect those changes. This does not necessarily mean there is a file conflict.",
      steps: ["Commit or stash any unfinished local edits.", "Choose Pull to download and merge the remote changes.", "If Pull reports file conflicts, resolve them in the conflict resolver and finish the merge commit.", "Push again when the merge is complete."],
      action: "pull",
    };
  }
  if (/unmerged files|unresolved conflict|fix conflicts|conclude.*merge|MERGE_HEAD exists/i.test(output)) {
    return {
      title: "Finish resolving the merge first",
      explanation: "Your local repository has an unfinished merge or unresolved file conflicts.",
      steps: ["Open the conflict resolver and review each conflicting file.", "Stage the resolved files and finish the merge commit.", "Retry the operation."],
      action: "conflicts",
    };
  }
  if (/local changes.*overwritten|commit your changes or stash|would be overwritten by merge/is.test(output)) {
    return {
      title: "Save your local edits before pulling",
      explanation: "Git stopped because the incoming changes would overwrite unfinished work in your files.",
      steps: ["Review and commit your local edits, or use Stash to save them temporarily.", "Pull again.", "If you used Stash, restore it and resolve any conflicts."],
    };
  }
  if (/authentication failed|TF401019|TF401027|permission denied|access denied|returned error:\s*(401|403)\b|\b401 Unauthorized\b|\b403 Forbidden\b|not_connected|could not read Username/i.test(output)) {
    return {
      title: "Check your Azure DevOps access",
      explanation: "The remote could not authenticate you, or your account does not have permission for this operation.",
      steps: ["Connect to the correct Azure DevOps organization and project.", "Check that your PAT is valid and has Code read and write access for pushing.", "Ask the repository administrator to check your branch permissions if the problem continues."],
      action: "connect",
    };
  }
  if (/could not resolve host|failed to connect|connection.*timed out|network is unreachable|unable to access|ECONN|ENOTFOUND/i.test(output)) {
    return {
      title: "Could not reach the remote repository",
      explanation: "Git could not contact the server. The remote information shown in the app may be out of date.",
      steps: ["Check your internet connection and any required VPN.", "Check the repository remote URL and server availability.", "Retry Fetch, then retry your operation."],
    };
  }
  if (/no tracking information|no upstream|no such ref was fetched|upstream branch.*does not exist/i.test(output)) {
    return {
      title: "Check the branch's remote tracking",
      explanation: "This branch has no usable upstream, or its branch was deleted on the remote.",
      steps: ["Fetch to refresh the remote branch list.", "Check which remote branch this local branch should track.", "If this is a new branch, use Push to publish it; if the remote branch was intentionally deleted, work on a new branch."],
    };
  }
  return undefined;
}
